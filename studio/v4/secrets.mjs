import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {assertLocalPath,check,homes,transaction} from './db.mjs';

const channels=['primary','privateBackup'];
function validateChannel(channel) {
  check(channels.includes(channel),'INVALID_CHANNEL');
}
function validateKey(key) {
  check(typeof key==='string'&&key.trim().length>0&&key.trim().length<=512&&!/[\x00-\x1f\x7f-\x9f]/.test(key),'INVALID_API_KEY');
  return key.trim();
}
function dpapi(op,data) {
  if(process.platform!=='win32') {
    check(process.env.STUDIO_V4_TEST_KEY==='1','DPAPI_UNAVAILABLE');
    // Synthetic test fixtures stay encrypted on disk, with a test-only key.
    const key=createHash('sha256').update('studio-v4-secrets-test-only').digest();
    if(op==='protect') {
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
      const encrypted=Buffer.concat([cipher.update(data),cipher.final()]);
      return Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
    }
    try {
      const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
      decipher.setAuthTag(data.subarray(12,28));
      return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]);
    } catch {check(false,'DPAPI_FAILED');}
  }
  try {
    const script=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security;
$data=[Convert]::FromBase64String($env:STUDIO_DPAPI_DATA);
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser;
if ($env:STUDIO_DPAPI_OP -eq 'protect') { $result=[Security.Cryptography.ProtectedData]::Protect($data,$null,$scope) }
else { $result=[Security.Cryptography.ProtectedData]::Unprotect($data,$null,$scope) };
[Convert]::ToBase64String($result)`;
    return Buffer.from(execFileSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',script],{env:{SystemRoot:process.env.SystemRoot,STUDIO_DPAPI_OP:op,STUDIO_DPAPI_DATA:data.toString('base64')},
        windowsHide:true,timeout:15000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim(),'base64');
  } catch {check(false,'DPAPI_FAILED');}
}
function vaultPath(db) {
  const file=assertLocalPath(path.join(homes.get(db),'secrets.dpapi'),{missing:true});
  const st=fs.lstatSync(file,{throwIfNoEntry:false});
  if(st) check(st.isFile()&&st.nlink===1&&st.size<=16384,'UNSAFE_PATH');
  return file;
}
function readSecrets(db) {
  const file=vaultPath(db);
  if(!fs.existsSync(file)) return {};
  const data=dpapi('unprotect',fs.readFileSync(file));
  let secrets;
  try {secrets=JSON.parse(data.toString('utf8'));} catch {check(false,'INVALID_VAULT');}
  check(secrets&&typeof secrets==='object'&&!Array.isArray(secrets),'INVALID_VAULT');
  for(const [channel,key] of Object.entries(secrets)) {validateChannel(channel);validateKey(key);}
  return secrets;
}
function writeSecrets(db,secrets) {
  const file=vaultPath(db),data=dpapi('protect',Buffer.from(JSON.stringify(secrets),'utf8'));
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,file);
  } finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
}
export function maskApiKey(key) {
  return !key?null:key.length>=10?key.slice(0,4)+'••••'+key.slice(-4):'••••';
}
function secretStatus(key) {return {hasKey:!!key,masked:maskApiKey(key)};}
export function getSecretStatus(db) {
  const secrets=readSecrets(db);
  return Object.fromEntries(channels.map(channel=>[channel,secretStatus(secrets[channel])]));
}
export function getApiKey(db,channel) {
  validateChannel(channel);
  return readSecrets(db)[channel]??null;
}
export function setApiKey(db,channel,apiKey) {
  validateChannel(channel);
  const key=validateKey(apiKey);
  return transaction(db,()=>{
    const secrets=readSecrets(db);
    if(secrets[channel]!==key) writeSecrets(db,{...secrets,[channel]:key});
    return secretStatus(key);
  });
}
export function clearApiKey(db,channel) {
  validateChannel(channel);
  return transaction(db,()=>{
    const secrets=readSecrets(db);
    if(Object.hasOwn(secrets,channel)) {delete secrets[channel];writeSecrets(db,secrets);}
    return secretStatus(null);
  });
}

export function validateApiEndpoint(endpoint,{allowEmpty=false,errorCode='INVALID_ENDPOINT'}={}) {
  check(typeof endpoint==='string',errorCode);
  const base=endpoint.trim().replace(/\/+$/,'');
  if(allowEmpty&&!endpoint.trim()) return '';
  let url;
  try {url=new URL(base);} catch {check(false,errorCode);}
  check(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!/[?#]/.test(base),errorCode);
  const operation=/\/(?:chat\/completions|completions|messages|models)$/i;
  return operation.test(url.pathname.replace(/\/+$/,''))?base.replace(operation,'').replace(/\/+$/,''):base;
}
async function readErrorDetail(res,apiKey) {
  let detail='';
  try {
    const reader=res.body?.getReader();
    if(!reader) return '';
    const bytes=new Uint8Array(512);
    let size=0;
    try {
      while(size<bytes.length) {
        const {done,value}=await reader.read();
        if(done) break;
        const chunk=value.subarray(0,bytes.length-size);
        bytes.set(chunk,size);size+=chunk.length;
      }
    } finally {void reader.cancel().catch(()=>{});reader.releaseLock();}
    detail=new TextDecoder().decode(bytes.subarray(0,size));
    try {
      const body=JSON.parse(detail);
      detail=body?.error?.message??body?.message??'';
    } catch { /* Plain text or a truncated body. */ }
    if(typeof detail!=='string') return '';
    if(apiKey) detail=detail.split(apiKey).join('[REDACTED]');
    return detail.replace(/Bearer\s+[^\s,;"']+|sk-[a-z0-9_-]*/gi,'[REDACTED]')
      .replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim().slice(0,100);
  } catch {return '';}
}
export async function testApiEndpoint({provider='',endpoint,model='',apiKey=null},{fetchFn=globalThis.fetch,timeoutMs=10000}={}) {
  const base=validateApiEndpoint(endpoint);
  const anthropic=provider.toLowerCase().includes('anthropic')||base.toLowerCase().includes('anthropic.com');
  const headers={'content-type':'application/json'};
  if(anthropic) {
    headers['anthropic-version']='2023-06-01';
    if(apiKey) headers['x-api-key']=apiKey;
  } else if(apiKey) headers.authorization='Bearer '+apiKey;
  const start=Date.now();
  const result=(ok,statusCode,message,matchedModel=null,availableModels=[])=>({ok,statusCode,latencyMs:Date.now()-start,message,matchedModel,availableModels});
  try {
    const signal=AbortSignal.timeout(timeoutMs);
    const request={headers,signal,redirect:'error'};
    let res=await fetchFn(base+'/models',{...request,method:'GET'});
    if(res.status===404&&!base.toLowerCase().endsWith('/v1')&&!anthropic) {
      void res.body?.cancel().catch(()=>{});
      res=await fetchFn(base+'/v1/models',{...request,method:'GET'});
    }
    if(res.ok) {
      let data=[];
      try {const body=await res.json();if(Array.isArray(body?.data)) data=body.data;} catch { /* A successful non-JSON response is still reachable. */ }
      const availableModels=[...new Set(data.map(item=>typeof item?.id==='string'?item.id.trim():'').filter(Boolean))].slice(0,100);
      const matchedModel=availableModels.includes(model)?model:availableModels[0]??(model||null);
      const message=availableModels.length===0?'已连通（端点响应正常）':model&&availableModels.includes(model)
        ?`已连通 · 模型 ${model} 可用（共 ${availableModels.length} 个模型）`:`已连通 · 拉取到 ${availableModels.length} 个可用模型`;
      return result(true,res.status,message,matchedModel,availableModels);
    }
    if([401,403].includes(res.status)) {
      const detail=await readErrorDetail(res,apiKey);
      return result(false,res.status,'认证失败（HTTP '+res.status+(detail?'：'+detail:'，请检查 API Key')+'）');
    }
    if([404,405].includes(res.status)) {
      void res.body?.cancel().catch(()=>{});
      const body={model:model||(anthropic?'claude-3-5-haiku-latest':'deepseek-flash'),max_tokens:1,messages:[{role:'user',content:'ping'}]};
      res=await fetchFn(base+(anthropic?'/messages':'/chat/completions'),{...request,method:'POST',body:JSON.stringify(body)});
      if(res.ok) {
        void res.body?.cancel().catch(()=>{});
        return result(true,res.status,'已连通 · 模型 '+(model||'默认')+' 响应正常',model||null,model?[model]:[]);
      }
    }
    const detail=await readErrorDetail(res,apiKey);
    return result(false,res.status,'请求失败（HTTP '+res.status+(detail?'：'+detail:'')+'）');
  } catch(err) {
    const code=err?.cause?.code;
    const message=['TimeoutError','AbortError'].includes(err?.name)?'连接超时（请检查网络或代理设置）':
      code==='ENOTFOUND'?'域名无法解析':code==='ECONNREFUSED'?'连接被拒绝':
      /^(CERT_|ERR_TLS_)/.test(code??'')?'TLS 证书校验失败':'无法访问端点';
    return result(false,null,message);
  }
}

const VALID_DIMS=new Set(['ui','code','fix','arch','agent','cn','speed']);

function extractJsonBlock(text) {
  if(typeof text!=='string') return null;
  const trimmed=text.trim();
  try {return JSON.parse(trimmed);} catch {}
  const fenced=trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if(fenced) {try {return JSON.parse(fenced[1].trim());} catch {}}
  const start=trimmed.indexOf('{'),end=trimmed.lastIndexOf('}');
  if(start>=0&&end>start) {try {return JSON.parse(trimmed.slice(start,end+1));} catch {}}
  return null;
}

// Explicit user-triggered live extractor transport for coldstart Layer 2.
// Receives ONLY locally redacted snippets; falls back cleanly to arbiter failover/queue on error.
export function createLiveExtractorTransport(db,{fetchFn=globalThis.fetch,timeoutMs=45000}={}) {
  return async (channel,endpointMeta,payload)=>{
    const secretChannel=channel==='private_backup'?'privateBackup':'primary';
    const apiKey=getApiKey(db,secretChannel);
    const base=validateApiEndpoint(endpointMeta?.endpoint??'',{allowEmpty:false});
    const provider=endpointMeta?.provider??'';
    const anthropic=provider.toLowerCase().includes('anthropic')||base.toLowerCase().includes('anthropic.com');
    const model=endpointMeta?.model||(anthropic?'claude-3-5-haiku-latest':'deepseek-flash');
    const snippets=Array.isArray(payload?.snippets)?payload.snippets.slice(0,36):[];
    if(!snippets.length) return {ok:true,data:{preferences:[],ratings:[]}};

    const prompt=[
      '你正在帮一位开发者建立个人长期偏好档案与模型使用档案。',
      '输入是来自多个真实历史对话的已脱敏用户反馈（已标注当时使用的平台与模型）。',
      '',
      '一、提取 preferences（个人偏好，4–8 条，跨项目复用）：',
      '- 必须写得像「给新合作搭档的个人说明书」，具体到能直接照做，拒绝空泛大道理。',
      '- 按 4 个角度挖掘：',
      '  1) 审美风格（配色倾向、信息密度、组件克制、反感的布局或样式）',
      '  2) 交互直觉（功能收纳原则、减少打扰、不暴露底层术语、默认行为预期）',
      '  3) 协作节奏（先方案或原型再动工、返工容忍度、一次到位与验收习惯）',
      '  4) 沟通习惯（回复篇幅、直接给结论、证据透明度）',
      '- 写法要求：每条 15–50 字，直接写具体偏好或雷区，严禁写“注重用户体验”“保持良好架构”等空话，严禁出现具体项目名、目录路径或文件名。',
      '',
      '二、提取 ratings（历史模型表现评分，仅针对片段中明确标注了模型且有用户正向或负向反馈的记录，最多 8 条）：',
      '- 根据用户的真实反馈（称赞/一次满意给 85–95；小修可接受给 75–84；明确吐槽/反复返工/跑不通给 50–72）给出客观分值；',
      '- 必须绑定到片段中实际出现的 modelId 与最匹配的维度 dimId（ui|code|fix|arch|agent|cn|speed），并在 reason 中写明是哪类表现得分或扣分。',
      '',
      '严格输出纯 JSON（不要额外解释）：{"preferences":[{"category":"审美风格|交互直觉|协作节奏|沟通习惯","text":"...","rationale":"来自片段的共性依据"}],"ratings":[{"modelId":"...","dimId":"ui|code|fix|arch|agent|cn|speed","score":85,"reason":"..."}]}',
      '',
      '历史片段：',
      ...snippets.map((s,i)=>`[${i+1}] ${String(s).slice(0,400)}`)
    ].join('\n');

    const headers={'content-type':'application/json'};
    if(anthropic) {
      headers['anthropic-version']='2023-06-01';
      if(apiKey) headers['x-api-key']=apiKey;
    } else if(apiKey) headers.authorization='Bearer '+apiKey;

    try {
      const signal=AbortSignal.timeout(timeoutMs);
      const body=anthropic
        ? {model,max_tokens:1800,messages:[{role:'user',content:prompt}]}
        : {model,temperature:0.2,max_tokens:1800,messages:[{role:'system',content:'你是精准的结构化信息提炼助手，仅输出合法 JSON 对象。'},{role:'user',content:prompt}]};
      const res=await fetchFn(base+(anthropic?'/messages':'/chat/completions'),{
        method:'POST',headers,signal,redirect:'error',body:JSON.stringify(body)
      });
      if(!res.ok) {
        void res.body?.cancel().catch(()=>{});
        return {ok:false,errorCode:'HTTP_'+res.status};
      }
      const json=await res.json();
      const rawText=anthropic
        ? (json?.content?.find(c=>c?.type==='text')?.text??'')
        : (json?.choices?.[0]?.message?.content??'');
      const parsed=extractJsonBlock(rawText);
      if(!parsed||typeof parsed!=='object') return {ok:false,errorCode:'INVALID_EXTRACTOR_JSON'};
      const preferences=Array.isArray(parsed.preferences)?parsed.preferences
        .filter(p=>p&&typeof p.text==='string'&&p.text.trim().length>1)
        .slice(0,10)
        .map(p=>({category:typeof p.category==='string'&&p.category.trim()?p.category.trim().slice(0,32):'工程规范',text:p.text.trim().slice(0,240),rationale:typeof p.rationale==='string'?p.rationale.trim().slice(0,200):null}))
        :[];
      const ratings=Array.isArray(parsed.ratings)?parsed.ratings
        .filter(r=>r&&typeof r.modelId==='string'&&r.modelId.trim()&&VALID_DIMS.has(r.dimId)&&Number.isFinite(Number(r.score)))
        .slice(0,10)
        .map(r=>({modelId:r.modelId.trim().slice(0,80),dimId:r.dimId,score:Math.max(0,Math.min(100,Math.round(Number(r.score)))),reason:typeof r.reason==='string'?r.reason.trim().slice(0,200):null}))
        :[];
      return {ok:true,data:{preferences,ratings}};
    } catch {
      return {ok:false,errorCode:'TRANSPORT_FAILED'};
    }
  };
}
