import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertLocalPath,check,homes,now,safeText,sha,transaction,within} from './db.mjs';
import {collectorPolicy,submitOrEnqueue,revokeBatchQueue} from './arbiter.mjs';
import {recordRatingEvent,ratingVerdicts,inferExtractorVerdict} from './scoring.mjs';

const validHost=host=>check(['antigravity','codex','claude'].includes(host),'UNSUPPORTED_HOST');
const confirmation=confirm=>check(confirm===true,'CONFIRMATION_REQUIRED');
const maxFiles=200,maxFileBytes=2*1024*1024;
const maxConversationBytes=16*1024*1024;
const delegatedBrief=/^\s*(?:#\s*(?:Phase|UX\s+Polish|Step\s+\d|v4\.\d|[^\r\n]*(?:Brief|Phase\s+\d|Audit|Implementation))|##\s*Hard Boundaries|Working directory:|Role:|You are the independent read-only|You are a\s+\w+\s+(?:sub)?agent)/i;
const systemNoise=/^\s*(?:# AGENTS\.md instructions|<CONTEXT_SUMMARY>|<SYSTEM_MESSAGE>|<environment_context>|<send_user_message_question_reply>|<system(?:[_-]|>)|<developer(?:[_-]|>)|<local-command-|<command-name>|<tool_result|\/compact\b|Reply with exactly:|OK_PROBE\b)/i;
const feedbackCue=/(?:偏好|喜欢|希望|建议|应该|不要|别再|不行|不对|错误|问题|改成|修改|返工|满意|好看|难看|太[多少长短慢复杂]|更[好快简清]|简洁|直接|\b(?:prefer|like|dislike|want|should|avoid|instead|wrong|fix|better|worse|good|great|perfect|too|please|always|never|thanks)\b)/i;
const validTokens=value=>Number.isSafeInteger(value)&&value>=0;
const implicitPositiveCue=/(?:继续|下一步|提交|推送|开始施工|没问题|可以|行|好的|ok|proceed|looks good|lgtm|done|commit)/i;

export function redactText(text) {
  check(typeof text==='string','INVALID_INPUT');
  text=text.replace(/[\x00-\x08]/g,'');
  const redactions=[];
  const patterns=[
    ['private_key',/-----BEGIN [^-]*PRIVATE KEY(?:-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$))?/gi],
    ['credential',/(?<![A-Za-z0-9_])(?:password|api[_-]?key|(?:access[_-]?)?token|(?:client[_-]?)?secret|authorization)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer\s+)?[^\s,;，。、；：)\]}'"<>]*)?/gi],
    ['bearer',/(?<![A-Za-z0-9_])Bearer\s+[^\s,;"'，。、；：)\]}]+/gi],
    ['api_key',/(?<![A-Za-z0-9_])sk-[a-zA-Z0-9_-]{8,}/gi],
    ['github_token',/(?<![A-Za-z0-9_])gh[pousr]_[a-zA-Z0-9_]{8,}/gi],
    ['aws_key',/AKIA[A-Z0-9]{16}/gi],
    ['email',/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi],
    ['user_path',/(["'])[A-Z]:\\Users\\[^\r\n"']+\1/gi],
    ['user_path',/\b[A-Z]:\\Users\\(?:[^\\\r\n"'<>|;,]+\\)*[^\s\\"'<>|;,]+/gi],
    ['user_path',/(?:file:\/\/\/)?[A-Z]:\/Users\/[^\s"'<>|;,)\]]+/gi],
    ['jwt',/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
    ['db_uri',/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^\s"'<>]+/gi],
    ['ip_addr',/(?<![vV\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?(?![\d.])/g],
    ['phone',/(?<!\d)1[3-9]\d{9}(?!\d)/g],
    ['local_path',/(?<![A-Za-z0-9_])(?:file:\/\/\/)?[A-Z]:(?:\\|\/)(?!Users(?:\\|\/))(?:[^\\\r\n"'<>|;,\s]+(?:\\|\/))+[^\s\\"'<>|;,)\]]+/gi],
    // safeText also detects credentials embedded in ASCII identifiers.
    ['credential',/(?:password|api[_-]?key|authorization|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer\s+)?[^\s,;，。、；：)\]}'"<>]*)?/gi],
    ['bearer',/Bearer\s+\S+/gi]
  ];
  for(const [type,pattern] of patterns) text=text.replace(pattern,()=>{
    redactions.push(type);return `[REDACTED:${type}]`;
  });
  return {text:text.slice(0,30000),redactions};
}
export function normalizeModelRef(raw) {
  let modelId=typeof raw==='string'?raw.replace(/[\x00-\x1f\x7f-\x9f]/g,'').trim():'';
  const suffix=modelId.match(/-(xhigh|high|medium|low)$/i)?.[1].toLowerCase();
  const effort=({xhigh:'High',high:'High',medium:'Medium',low:'Low'})[suffix]??'unknown';
  let previous;
  do {
    previous=modelId;
    modelId=modelId.replace(/-(?:xhigh|high|medium|low)$/i,'').replace(/-tiered(?=-|$)/gi,'');
  } while(modelId!==previous);
  return {modelId:redactText(modelId).text.slice(0,80).trim(),effort};
}
function records(value) {
  if(Array.isArray(value)) return value;
  if(!value||typeof value!=='object') return [];
  for(const key of ['records','entries','sessions','usage_entries','usage','items']) if(Array.isArray(value[key])) return value[key];
  return [value];
}
function usageRecord(record,host,relPath,index,sessionModel) {
  if(!record||typeof record!=='object') return null;
  const codexCount=host==='codex'&&record.type==='event_msg'&&record.payload?.type==='token_count';
  const planner=host==='antigravity'&&record.type==='PLANNER_RESPONSE';
  const usage=planner?record:codexCount?(record.payload.info?.last_token_usage??record.payload.info?.total_token_usage):
    (record.usage??record.metadata?.usage??record.metadata??record);
  if(!usage||typeof usage!=='object') return null;
  const tokens=planner?(validTokens(record.input_tokens)?record.input_tokens:0)+(validTokens(record.output_tokens)?record.output_tokens:0):
    (usage.tokens??usage.total_tokens??(validTokens(usage.input_tokens)&&validTokens(usage.output_tokens)?usage.input_tokens+usage.output_tokens:null));
  const timestamp=planner?record.created_at:(record.timestamp??record.observed_at??record.created_at??record.metadata?.timestamp??usage.timestamp??usage.observed_at??usage.created_at);
  const date=new Date(timestamp??NaN);
  if(!validTokens(tokens)||(planner&&tokens===0)||!Number.isFinite(date.getTime())) return null;
  const observedAt=date.toISOString(),rawLabel=codexCount?'Codex 会话 '+path.basename(relPath,'.jsonl').slice(0,28):
    (record.label??record.session_id??record.model??usage.label??usage.session_id??usage.model??host);
  const cleanLabel=value=>redactText(typeof value==='string'?value.slice(0,256):host).text.replace(/[\x00-\x1f]/g,' ');
  const rawModel=record.model??usage.model??sessionModel;
  const {modelId:model}=normalizeModelRef(rawModel);
  const label=cleanLabel(planner?(model?`${model} · Antigravity 对话`:'Antigravity 对话'):
    (model?(rawLabel===rawModel?model:`${model} · ${rawLabel}`):rawLabel));
  // Keep the original import identity when a historical label gains its model tag.
  return {tokens,observedAt,label,source:'history',dedupeKey:sha(JSON.stringify([host,relPath,index,observedAt,tokens,cleanLabel(rawLabel)]))};
}
function isConversationFile(host,file) {
  const name=path.basename(file);
  return (host==='antigravity'&&name.toLowerCase()==='transcript.jsonl')||(host==='codex'&&/^rollout-.*\.jsonl$/i.test(name));
}
const historyByteLimit=(host,file)=>isConversationFile(host,file)?maxConversationBytes:maxFileBytes;
function plannerTokens(record) {
  return (validTokens(record.input_tokens)?record.input_tokens:0)+(validTokens(record.output_tokens)?record.output_tokens:0);
}
function codexTokens(usage) {
  return usage?.total_tokens??(validTokens(usage?.input_tokens)&&validTokens(usage?.output_tokens)?usage.input_tokens+usage.output_tokens:null);
}
function validPlannerTurn(record) {
  const tokens=plannerTokens(record);
  return validTokens(tokens)&&tokens>0&&Number.isFinite(new Date(record.created_at??NaN).getTime());
}
function primaryConversationModel(rows,host,{usageOnly=false}={}) {
  const counts=new Map();
  for(const record of rows) {
    let model=null;
    if(host==='antigravity'&&record?.type==='PLANNER_RESPONSE'&&(!usageOnly||validPlannerTurn(record))) model=record.model;
    if(host==='codex'&&record?.type==='turn_context') model=record.payload?.model;
    const {modelId,effort}=normalizeModelRef(model);
    if(!modelId) continue;
    const stats=counts.get(modelId)??{count:0,efforts:new Map()};
    stats.count++;
    stats.efforts.set(effort,(stats.efforts.get(effort)??0)+1);
    counts.set(modelId,stats);
  }
  let primary={modelId:'',effort:'unknown'},maxCount=0;
  for(const [modelId,{count,efforts}] of counts) {
    if(count<=maxCount) continue;
    maxCount=count;
    let effort='unknown',maxEffortCount=0;
    for(const [value,n] of efforts) if(n>maxEffortCount) {effort=value;maxEffortCount=n;}
    primary={modelId,effort};
  }
  return primary;
}
function conversationUsage(rows,host,relPath,file) {
  let totalTokens=0,turns=0,latest=-Infinity,hasLastUsage=false,fallbackTokens=0,fallbackTurns=0;
  let firstPrompt='',hasSystemMessage=false,firstSystemSummary='';
  for(const record of rows) {
    if(!record||typeof record!=='object') continue;
    if(!firstPrompt&&(host==='antigravity'||['event_msg','response_item'].includes(record.type))) {
      firstPrompt=snippetTexts(record,host,file).find(s=>typeof s==='string'&&s.trim()&&!systemNoise.test(s))??'';
    }
    if(host==='antigravity'&&record.type==='SYSTEM_MESSAGE'&&typeof record.content==='string') {
      hasSystemMessage=true;
      if(!firstSystemSummary) {
        const m=record.content.match(/(?:^|\s)content=([^\r\n]+)|You are (?:the |a )?([^\r\n.]{8,120})/i);
        if(m) firstSystemSummary=(m[1]??m[2]??'').trim();
      }
    }
    if(host==='antigravity'&&record.type==='PLANNER_RESPONSE') {
      if(!validPlannerTurn(record)) continue;
      totalTokens+=plannerTokens(record);turns++;latest=Math.max(latest,new Date(record.created_at).getTime());
    } else if(host==='codex'&&record.type==='event_msg'&&record.payload?.type==='token_count') {
      const info=record.payload.info,at=new Date(record.timestamp??NaN).getTime();
      if(info?.last_token_usage!=null) hasLastUsage=true;
      if(!Number.isFinite(at)) continue;
      const tokens=codexTokens(info?.last_token_usage),cumulative=codexTokens(info?.total_token_usage);
      if(validTokens(tokens)) {totalTokens+=tokens;turns++;latest=Math.max(latest,at);}
      if(validTokens(cumulative)) {fallbackTokens=Math.max(fallbackTokens,cumulative);fallbackTurns++;latest=Math.max(latest,at);}
    }
  }
  if(host==='codex'&&!hasLastUsage) {totalTokens=fallbackTokens;turns=fallbackTurns;}
  if(!turns||!validTokens(totalTokens)) return null;
  const isAgySubagent=host==='antigravity'&&!firstPrompt&&hasSystemMessage;
  const observedAt=new Date(latest).toISOString(),source=(isAgySubagent||delegatedBrief.test(firstPrompt))?'task':'history';
  const rawSummarySource=firstPrompt||firstSystemSummary;
  let summary=redactText(rawSummarySource.replace(/^\s*(?:(?:\/(?:compact|grill-me)\b|#\s+)\s*)+/i,'').replace(/\s+/g,' ')).text.replace(/[\x00-\x1f\x7f-\x9f]/g,'').trim();
  if(summary.length>44) summary=safeSlice(summary,41)+'...';
  summary ||= source==='task'?'协作子任务':'对话会话';
  const {modelId:model}=primaryConversationModel(rows,host,{usageOnly:true});
  const label=`${model?model+' · ':''}${summary} (${turns} 轮)`;
  return {tokens:totalTokens,observedAt,label,source,dedupeKey:sha(JSON.stringify([host,'conv-v2',relPath,totalTokens,turns,observedAt]))};
}
function readHistoryFile(file,st,{maxBytes=maxFileBytes}={}) {
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>maxBytes) return null;
  const fd=fs.openSync(file,'r');
  try {
    const opened=fs.fstatSync(fd);
    if(!opened.isFile()||opened.ino!==st.ino||opened.dev!==st.dev||opened.nlink!==1||opened.size>maxBytes) return null;
    const buffer=Buffer.alloc(maxBytes+1);
    let size=0;
    while(size<buffer.length) {
      const read=fs.readSync(fd,buffer,size,buffer.length-size,size);
      if(!read) break;
      size+=read;
    }
    return size>maxBytes?null:buffer.subarray(0,size).toString('utf8').replace(/^\uFEFF/,'');
  } finally {fs.closeSync(fd);}
}
function historyRecords(file,text) {
  const parse=value=>{try {return records(JSON.parse(value));} catch {return [];}};
  return /\.jsonl$/i.test(file)?text.split(/\r?\n/).flatMap(line=>parse(line)):parse(text);
}
function historyFiles(dir,limit,{readableOnly=false,host=null}={}) {
  const candidates=[];
  // Fast path for Antigravity brain/: only inspect <conv-id>/.system_generated/logs/transcript.jsonl
  // instead of recursively walking thousands of unrelated screenshots/steps/metadata files.
  if(host==='antigravity') {
    for(const name of fs.readdirSync(dir)) {
      const candidate=path.join(dir,name,'.system_generated','logs','transcript.jsonl');
      try {
        const st=fs.lstatSync(candidate);
        if(!st.isFile()||st.isSymbolicLink()) continue;
        if(readableOnly&&(st.nlink!==1||st.size>historyByteLimit(host,candidate))) continue;
        assertLocalPath(candidate);
        candidates.push({file:candidate,st});
      } catch { /* Not a brain conversation folder or inaccessible. */ }
    }
    if(candidates.length>0) {
      return candidates.sort((a,b)=>b.st.mtimeMs-a.st.mtimeMs||a.file.localeCompare(b.file)).slice(0,limit);
    }
  }
  const skipDirs=new Set(['node_modules','.git','steps','scratch','browser_sandbox']);
  function scan(folder,depth) {
    for(const name of fs.readdirSync(folder)) {
      const file=path.join(folder,name);
      try {
        const st=fs.lstatSync(file);
        if(st.isSymbolicLink()) continue;
        if(st.isDirectory()) {
          if(depth<4&&!skipDirs.has(name.toLowerCase())) {
            assertLocalPath(file);
            scan(file,depth+1);
          }
          continue;
        }
        if(!st.isFile()||!/\.jsonl?$/i.test(name)) continue;
        if(readableOnly&&(st.nlink!==1||st.size>historyByteLimit(host,file))) continue;
        assertLocalPath(file);
        candidates.push({file,st});
      } catch { /* Skip inaccessible or redirected entries. */ }
    }
  }
  scan(dir,0);
  return candidates.sort((a,b)=>b.st.mtimeMs-a.st.mtimeMs||a.file.localeCompare(b.file)).slice(0,limit);
}
function scanUsage(db,{host,sourceDir}) {
  validHost(host);
  const dir=assertLocalPath(sourceDir),home=homes.get(db);
  check(fs.statSync(dir).isDirectory()&&!within(home,dir)&&!within(dir,home),'UNSAFE_PATH');
  const items=[],files=historyFiles(dir,maxFiles,{host});
  let skippedFiles=0;
  for(const {file,st} of files) {
    let text;
    try {assertLocalPath(file);text=readHistoryFile(file,st,{maxBytes:historyByteLimit(host,file)});} catch {text=null;}
    if(text===null) {skippedFiles++;continue;}
    const relPath=path.relative(dir,file).split(path.sep).join('/');
    const rows=historyRecords(file,text);
    if(isConversationFile(host,file)) {
      const item=conversationUsage(rows,host,relPath,file);
      if(item) items.push(item);
      continue;
    }
    let sessionModel=null;
    for(const [index,record] of rows.entries()) {
      if(record?.type==='turn_context'&&typeof record.payload?.model==='string'&&record.payload.model.trim()) sessionModel=record.payload.model.trim();
      const item=usageRecord(record,host,relPath,index,sessionModel);
      if(item) items.push(item);
    }
  }
  return {host,scannedFiles:files.length,skippedFiles,items};
}
function snippetTexts(record,host,file) {
  if(host==='antigravity'&&path.basename(file).toLowerCase()==='transcript.jsonl') {
    if(record?.type!=='USER_INPUT'||typeof record.content!=='string') return [];
    return [record.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1]??record.content];
  }
  if(!record||typeof record!=='object'||record.isMeta||record.isSidechain||
    ['system','assistant','tool','tool_result','function_call_output'].includes(record.type)) return [];
  if(record.type==='event_msg'&&record.payload?.type==='user_message') return [record.payload.message];
  if(host==='codex'&&/^rollout-.*\.jsonl$/i.test(path.basename(file))&&['summary','compacted'].includes(record.type)) return [];
  if(record.type==='summary') return [record.summary??record.payload?.summary];
  if(record.type==='compacted') return [record.payload?.message];
  const message=record.type==='response_item'?record.payload:record.message??record;
  if(message?.role!=='user'||(message.type&&message.type!=='message'&&message.type!=='user')) return [];
  if(typeof message.content==='string') return [message.content];
  if(!Array.isArray(message.content)) return [];
  return message.content.filter(part=>['text','input_text'].includes(part?.type)).map(part=>part.text);
}
export function safeSlice(value,maxLength) {
  let out=String(value??'').slice(0,maxLength);
  if(out.length>0) {
    const last=out.charCodeAt(out.length-1);
    if(last>=0xd800&&last<=0xdbff) out=out.slice(0,-1);
  }
  return out.isWellFormed()?out:out.toWellFormed();
}
function readableText(value,maxLength) {
  const {text,redactions}=redactText(value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g,''));
  return {text:safeSlice(text.replace(/\r\n?/g,'\n').replace(/[ \t]+$/gm,'').replace(/\n{4,}/g,'\n\n\n').trim(),maxLength),redactions};
}
const compactText=value=>value.replace(/(?:^|\n)\s*#{1,6}\s+/g,' ').replace(/\s+/g,' ').trim();
function visibleAssistant(record,host) {
  if(host==='antigravity'&&record?.type==='PLANNER_RESPONSE') return record.content;
  if(host!=='codex') return;
  if(record?.type==='response_item'&&record.payload?.role==='assistant'&&Array.isArray(record.payload.content))
    return record.payload.content.filter(part=>['output_text','text'].includes(part?.type)&&typeof part.text==='string').map(part=>part.text).join('\n');
  if(record?.type==='event_msg'&&record.payload?.type==='agent_message') return record.payload.message;
}
export function previewLocalSnippets(db,{host,sourceDir,limit=30}) {
  validHost(host);
  check(Number.isSafeInteger(limit)&&limit>=1&&limit<=60,'INVALID_INPUT');
  const dir=assertLocalPath(sourceDir),home=homes.get(db);
  check(fs.statSync(dir).isDirectory()&&!within(home,dir)&&!within(dir,home),'UNSAFE_PATH');
  const newest=historyFiles(dir,host==='antigravity'?150:60,{readableOnly:true,host});
  const items=[],seen=new Set(),conversations=[],taskConversations=[];
  const hostLabel=host==='antigravity'?'Antigravity':host==='codex'?'Codex':'Claude Code';
  let filesScanned=0;
  for(const {file,st} of newest) {
    let text;
    try {assertLocalPath(file);text=readHistoryFile(file,st,{maxBytes:historyByteLimit(host,file)});} catch {continue;}
    if(text===null) continue;
    filesScanned++;
    const rows=historyRecords(file,text),convModelRef=primaryConversationModel(rows,host),candidates=[],localSeen=new Set();
    if(isConversationFile(host,file)) {
      const firstPrompt=rows.flatMap(record=>snippetTexts(record,host,file)).find(s=>typeof s==='string'&&s.trim()&&!systemNoise.test(s))??'';
      const systemTask=host==='antigravity'&&rows.find(r=>r?.type==='SYSTEM_MESSAGE'&&typeof r.content==='string'&&r.content.trim())?.content;
      if(delegatedBrief.test(firstPrompt)||(!firstPrompt&&systemTask)) {
        const goal=readableText(firstPrompt||systemTask,550);
        const last=rows.findLast(record=>{const reply=visibleAssistant(record,host);return typeof reply==='string'&&reply.trim();});
        const outcome=readableText(visibleAssistant(last,host)??'',650);
        const {modelId,effort}=convModelRef;
        if(modelId&&goal.text.length>=12&&outcome.text.length>=25) {
          const header='[委派交付 · '+hostLabel+' · '+modelId+(effort!=='unknown'?' · '+effort:'')+']';
          taskConversations.push({text:safeSlice(header+' 任务目标：'+safeSlice(compactText(goal.text),190)+' ｜ 交付结果：'+compactText(outcome.text),520),
            turns:[{role:'委派任务目标（脱敏）',kind:'user',body:goal.text},{role:'模型交付结果（'+modelId+' · 脱敏）',kind:'assistant',body:outcome.text}],
            sourceKind:'task',model:modelId,effort,redactions:[...goal.redactions,...outcome.redactions]});
        }
        continue;
      }
    }
    let prevAssistantText='',prevAssistantBody='',prevAssistantModelRef=null,prevAssistantRedactions=[],currentModelRef=null,previousUser=null;
    for(const record of rows) {
      if(host==='codex'&&record?.type==='turn_context') {
        const modelRef=normalizeModelRef(record.payload?.model);
        if(modelRef.modelId) currentModelRef=modelRef;
      }
      const assistantText=visibleAssistant(record,host);
      if(typeof assistantText==='string'&&assistantText.trim()) {
        const redacted=readableText(assistantText,700);
        prevAssistantBody=redacted.text;
        prevAssistantText=safeSlice(compactText(prevAssistantBody),160);
        prevAssistantRedactions=redacted.redactions;
        prevAssistantModelRef=host==='antigravity'?normalizeModelRef(record.model):currentModelRef;
        previousUser=null;
      }
      for(const snippet of snippetTexts(record,host,file)) {
        if(typeof snippet!=='string'||snippet.length>1200||snippet.split(/\r\n|\n|\r/).length>24||delegatedBrief.test(snippet)||systemNoise.test(snippet)) continue;
        const implicitPositive=prevAssistantBody.length>=40&&implicitPositiveCue.test(snippet);
        const explicitFeedback=feedbackCue.test(snippet);
        if(snippet.trim().length<12&&!implicitPositive) continue;
        // Long unpaired log dumps are low-signal; allow extended feedback and paired requests.
        if(prevAssistantBody.length<8&&!explicitFeedback&&(snippet.length>500||snippet.split(/\r\n|\n|\r/).length>10)) continue;
        // Codex can record the same user turn as both a response item and an event.
        if(host==='codex'&&snippet===previousUser) continue;
        previousUser=snippet;
        const redacted=readableText(snippet,700);
        const paired=prevAssistantText.length>=8;
        const modelRef=prevAssistantModelRef?.modelId?prevAssistantModelRef:convModelRef;
        const {modelId,effort}=modelRef;
        const header=`[${hostLabel}${modelId?' · '+modelId:''}${modelId&&effort!=='unknown'?' · '+effort:''}]`;
        const combined=redactText(paired?`${header} 上轮模型回复：${prevAssistantText} ｜ 用户反馈：${redacted.text.trim()}`:`${header} 用户需求：${redacted.text.trim()}`);
        const text=safeSlice(combined.text,paired?520:420);
        const redactions=[...(paired?prevAssistantRedactions:[]),...redacted.redactions,...combined.redactions];
        const turns=paired?[{role:'模型回复（'+(modelId||hostLabel)+' · 脱敏）',kind:'assistant',body:prevAssistantBody},
          {role:'你的反馈（脱敏）',kind:'user',body:redacted.text}]:[{role:'你的需求（脱敏）',kind:'user',body:redacted.text}];
        prevAssistantText='';prevAssistantBody='';prevAssistantModelRef=null;prevAssistantRedactions=[];
        if(localSeen.has(text)) continue;
        localSeen.add(text);candidates.push({item:{text,redactions,model:modelId||null,effort,sourceKind:'chat',turns},feedback:explicitFeedback||implicitPositive});
      }
    }
    candidates.reverse();
    candidates.sort((a,b)=>Number(b.feedback)-Number(a.feedback));
    if(candidates.length) conversations.push({candidates,index:0,sampled:0});
  }
  // Reserve room for delegated deliveries, then fill spare slots from either signal.
  const tasks=taskConversations.filter(item=>{if(seen.has(item.text)) return false;seen.add(item.text);return true;});
  const taskSlots=conversations.length?Math.min(tasks.length,Math.max(4,Math.floor(limit*0.35)),limit>1?limit-1:0):Math.min(tasks.length,limit);
  seen.clear();
  const chats=[];
  const chatSlots=limit-taskSlots;
  const perFileCap=Math.min(6,Math.max(2,Math.ceil(chatSlots/Math.max(1,conversations.length))));
  for(let round=0;round<perFileCap&&chats.length<chatSlots;round++) {
    for(const conversation of conversations) {
      if(chats.length>=chatSlots) break;
      while(conversation.index<conversation.candidates.length) {
        const {item}=conversation.candidates[conversation.index++];
        if(seen.has(item.text)) continue;
        seen.add(item.text);chats.push(item);conversation.sampled++;
        break;
      }
    }
  }
  const delivered=tasks.slice(0,limit-chats.length);
  // Interleave the signals so the extractor's first 36 snippets include both.
  for(let i=0;i<Math.max(chats.length,delivered.length);i++) {
    if(chats[i]) items.push(chats[i]);
    if(delivered[i]) items.push(delivered[i]);
  }
  return {host,filesScanned,conversationsSampled:conversations.filter(c=>c.sampled>0).length+delivered.length,snippetCount:items.length,redactedCount:items.filter(item=>item.redactions.length>0).length,items};
}
function usageSourceCounts(items) {
  return {historyCount:items.filter(i=>(i.source??'history')==='history').length,taskCount:items.filter(i=>i.source==='task').length};
}
export function previewUsageImport(db,args) {
  const scan=scanUsage(db,args),exists=db.prepare('SELECT 1 FROM usage_entries WHERE dedupe_key=?');
  const skippedDuplicates=scan.items.filter(item=>exists.get(item.dedupeKey)).length;
  return {host:scan.host,scannedFiles:scan.scannedFiles,skippedFiles:scan.skippedFiles,items:scan.items.slice(0,20),itemCount:scan.items.length,skippedDuplicates,totalTokens:scan.items.reduce((total,item)=>total+item.tokens,0),...usageSourceCounts(scan.items)};
}
function createBatch(db,layer,host,scope) {
  const id=randomUUID();
  db.prepare('INSERT INTO import_batches VALUES(?,?,?,?,?,?,?,NULL)').run(id,layer,host,JSON.stringify(scope),0,'active',now());
  return id;
}
function updateCount(db,id,count) {db.prepare('UPDATE import_batches SET item_count=? WHERE id=?').run(count,id);}
export function importUsageBatch(db,{confirm=false,...args}) {
  confirmation(confirm);
  const scan=scanUsage(db,args);
  return transaction(db,()=>{
    const batchId=createBatch(db,1,scan.host,{scannedFiles:scan.scannedFiles});
    const insert=db.prepare('INSERT OR IGNORE INTO usage_entries(id,host,source,label,tokens,observed_at,batch_id,dedupe_key) VALUES(?,?,?,?,?,?,?,?)');
    let inserted=0;
    const updateLabel=db.prepare("UPDATE usage_entries SET label=? WHERE dedupe_key=? AND source='history' AND label<>?");
    for(const item of scan.items) {
      const added=insert.run(randomUUID(),scan.host,item.source??'history',item.label,item.tokens,item.observedAt,batchId,item.dedupeKey).changes;
      inserted+=added;
      if(!added&&/ · (?:Codex 会话|Antigravity 对话)/.test(item.label)) updateLabel.run(item.label,item.dedupeKey,item.label);
    }
    updateCount(db,batchId,inserted);
    return {batchId,layer:1,host:scan.host,inserted,skippedDuplicates:scan.items.length-inserted,scannedFiles:scan.scannedFiles,...usageSourceCounts(scan.items)};
  });
}

function extractionPreview(db,{projectId,projectRoot,privacyClass='standard',host,snippets}) {
  validHost(host);
  const policy=collectorPolicy(db,{kind:'extract',projectId,projectRoot,privacyClass});
  check(Array.isArray(snippets)&&snippets.length>0&&snippets.length<=200,'INVALID_INPUT');
  const items=snippets.map(snippet=>{
    const text=typeof snippet==='string'?snippet:snippet?.text;
    check(typeof text==='string'&&text.length<=30000,'INVALID_INPUT');
    const item=redactText(text);
    const turns=redactTurns(snippet?.turns,item.redactions);
    return {...item,...(turns?{turns}:{})};
  });
  const preview={host,privacyMode:policy.privacyMode,targetChannel:policy.allowedChannels[0],snippetCount:items.length,
    redactedCount:items.filter(item=>item.redactions.length>0).length,items};
  return {policy,preview};
}
function redactTurns(turns,redactions=[]) {
  return Array.isArray(turns)?turns.slice(0,2).map(turn=>{
    check(turn&&typeof turn.role==='string'&&typeof turn.body==='string'&&['user','assistant'].includes(turn.kind),'INVALID_INPUT');
    const role=readableText(turn.role,160),body=readableText(turn.body,700);
    redactions.push(...role.redactions,...body.redactions);
    return {role:role.text,kind:turn.kind,body:body.text};
  }):null;
}
export function previewExtraction(db,args) {
  const preview=extractionPreview(db,args).preview;
  return {...preview,items:preview.items.slice(0,20).map(item=>({...item,text:item.text.slice(0,1000)}))};
}
function addRatings(db,ratings,{batchId,host=null,projectId=null,origin}) {
  check(Array.isArray(ratings)&&ratings.length<=200,'INVALID_RATING');
  for(const rating of ratings) {
    check(rating&&typeof rating==='object','INVALID_RATING');
    const {modelId,effort:normalizedEffort}=normalizeModelRef(rating.modelId);
    const {effort,observedAt,summary}=rating;
    const items=rating.items??[{dimId:rating.dimId??rating.dimension,score:rating.score,confidence:rating.confidence,reason:rating.reason}];
    check(Array.isArray(items)&&items.every(item=>item&&typeof item==='object'),'INVALID_RATING');
    recordRatingEvent(db,{eventId:randomUUID(),modelId,host:host??rating.host??null,projectId,origin,batchId,effort:effort??(normalizedEffort==='unknown'&&origin==='manual'?'High':normalizedEffort),
      observedAt,summary:summary==null?null:redactText(summary).text,recentEligible:origin!=='import',
      items:items.map(({dimId,dimension,score,splitWeight,split_weight,confidence,reason})=>({dimId:dimId??dimension,score,splitWeight:splitWeight??split_weight,confidence,reason:reason==null?null:redactText(reason).text}))});
  }
  return ratings.length;
}
function addPreferences(db,preferences,{batchId,projectId=null,status,privacyClass}) {
  check(Array.isArray(preferences)&&preferences.length<=200,'INVALID_INPUT');
  const insert=db.prepare('INSERT INTO preferences(id,status,privacy_class,category,text,rationale,source_project,batch_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
  for(const entry of preferences) {
    const preference=typeof entry==='string'?{text:entry}:entry;
    check(preference&&typeof preference==='object','INVALID_INPUT');
    const text=safeText(redactText(preference.text).text);
    check(text.trim(),'INVALID_INPUT');
    const category=safeText(redactText(preference.category??'general').text);
    const rationale=preference.rationale==null?null:safeText(redactText(preference.rationale).text);
    const at=now();
    insert.run(randomUUID(),status,privacyClass,category,text,rationale,projectId,batchId,at,at);
  }
  return preferences.length;
}
// Called on immediate delivery and on queued delivery, within the caller's transaction.
export function completeExtraction(db,job,data={}) {
  const {batchId,projectId,payload}=job,policy=collectorPolicy(db,job);
  check(db.prepare("SELECT 1 FROM import_batches WHERE id=? AND status='active' AND layer=2").get(batchId),'BATCH_REVERTED');
  const clean=(value,maxLength)=>typeof value==='string'?safeText(readableText(value,maxLength).text):null;
  const extractorModel=clean(data?.extractorModel,80),snippetTurns=payload?.snippetTurns??[];
  const turnsFor=entry=>Number.isInteger(entry.snippetIndex)&&entry.snippetIndex>0?redactTurns(snippetTurns[entry.snippetIndex-1]):null;
  const ratings=policy.perf&&payload.includeRatings!==false?(data?.ratings??[]):[];
  const preferences=policy.pref&&payload.includePrefs!==false?(data?.preferences??[]):[];
  check(Array.isArray(ratings)&&ratings.length<=200,'INVALID_RATING');
  check(Array.isArray(preferences)&&preferences.length<=200,'INVALID_INPUT');
  const ratingsImported=addRatings(db,ratings.map(r=>{
    check(r&&typeof r==='object','INVALID_RATING');
    const brief=clean(r.brief??r.reason??r.rationale,160);
    const narrative=clean(r.narrative??r.reason??r.rationale??r.summary,700);
    const sourceTag=clean(r.sourceTag??'对话实测',80),relatedPref=clean(r.relatedPref,160);
    const confidence=r.confidence??1;
    const verdict=ratingVerdicts.includes(r.verdict)?r.verdict:Number.isFinite(r.score)?inferExtractorVerdict(r.score):null;
    const summary=JSON.stringify({v:2,verdict,brief,narrative,sourceTag,extractorModel,relatedPref,turns:turnsFor(r)});
    return {...r,summary,reason:brief||clean(r.reason,160)||narrative?.slice(0,160)||null,confidence};
  }).filter(r=>normalizeModelRef(r.modelId).modelId),{batchId,host:payload.host,projectId,origin:'import'});
  const preferencesPending=addPreferences(db,preferences.map(entry=>{
    const p=typeof entry==='string'?{text:entry}:entry;
    check(p&&typeof p==='object','INVALID_INPUT');
    const turns=turnsFor(p);
    const rationale=extractorModel||turns||p.narrative?
      JSON.stringify({v:2,narrative:clean(p.narrative??p.rationale??'',700),extractorModel,turns}):p.rationale??null;
    return {...p,text:clean(p.text,30000),category:clean(p.category,30000)??'general',rationale};
  }).filter(p=>p.text),{batchId,projectId,status:'pending',privacyClass:policy.privacyClass});
  updateCount(db,batchId,ratingsImported+preferencesPending);
  return {ratingsImported,preferencesPending};
}
export async function runExtractionBatch(db,{confirm=false,enqueueOnly=false,transport,includePrefs=true,includeRatings=true,...args}) {
  confirmation(confirm);
  check(typeof includePrefs==='boolean'&&typeof includeRatings==='boolean','INVALID_INPUT');
  const {policy,preview}=extractionPreview(db,args);
  const batchId=createBatch(db,2,preview.host,{projectId:policy.projectId,snippetCount:preview.snippetCount});
  const job={kind:'extract',projectId:policy.projectId,privacyClass:policy.privacyClass,batchId,
    payload:{host:preview.host,includePrefs,includeRatings,snippets:preview.items.map(item=>item.text),snippetTurns:preview.items.map(item=>item.turns??null)}};
  try {
    let lastTransportError=null;
    const trackedTransport=transport&& (async (...params)=>{
      lastTransportError=null;
      const result=await transport(...params);
      if(/^(?:HTTP_[1-5]\d{2}|INVALID_EXTRACTOR_JSON|TRUNCATED_BY_REASONING|TIMEOUT|TRANSPORT_FAILED)$/.test(result?.errorCode)) lastTransportError=result.errorCode;
      return result;
    });
    const result=await submitOrEnqueue(db,job,{enqueueOnly,transport:trackedTransport});
    const imported=result.queued?{ratingsImported:0,preferencesPending:0}:transaction(db,()=>completeExtraction(db,job,result.data));
    return {batchId,layer:2,host:preview.host,channelUsed:result.channelUsed??null,queuedCount:Number(result.queued),...imported,
      ...(result.queued?{lastError:lastTransportError??result.errorCode??null}:{})};
  } catch(error) {
    db.prepare("DELETE FROM import_batches WHERE id=? AND status='active'").run(batchId);
    throw error;
  }
}
export function quickCalibrate(db,{ratings=[],preferences=[],confirm=false}) {
  confirmation(confirm);
  return transaction(db,()=>{
    const batchId=createBatch(db,3,null,{});
    const ratingsAdded=addRatings(db,ratings,{batchId,origin:'manual'});
    const preferencesAdded=addPreferences(db,preferences,{batchId,status:'active',privacyClass:'standard'});
    updateCount(db,batchId,ratingsAdded+preferencesAdded);
    return {batchId,layer:3,ratingsAdded,preferencesAdded};
  });
}
export function listImportBatches(db,{limit=-1}={}) {
  return db.prepare('SELECT * FROM import_batches ORDER BY created_at DESC,id DESC LIMIT ?').all(limit).map(row=>({id:row.id,layer:row.layer,host:row.host,
    scope:JSON.parse(row.scope_json),itemCount:row.item_count,status:row.status,createdAt:row.created_at,revertedAt:row.reverted_at}));
}
export function revertImportBatch(db,{batchId,confirm=false}) {
  confirmation(confirm);
  return transaction(db,()=>{
    const batch=db.prepare('SELECT * FROM import_batches WHERE id=?').get(batchId);
    check(batch,'NOT_FOUND');check(batch.status==='active','ALREADY_REVERTED');
    if(batch.layer===2) revokeBatchQueue(db,batchId);
    const removedUsage=db.prepare('DELETE FROM usage_entries WHERE batch_id=?').run(batchId).changes;
    const revokedRatings=db.prepare('UPDATE rating_events SET revoked=1 WHERE batch_id=? AND revoked=0').run(batchId).changes;
    db.prepare('UPDATE model_ratings SET revoked=1 WHERE event_id IN (SELECT event_id FROM rating_events WHERE batch_id=?)').run(batchId);
    db.prepare('DELETE FROM preference_revisions WHERE preference_id IN (SELECT id FROM preferences WHERE batch_id=?)').run(batchId);
    const removedPreferences=db.prepare('DELETE FROM preferences WHERE batch_id=?').run(batchId).changes;
    db.prepare("UPDATE import_batches SET status='reverted',reverted_at=? WHERE id=?").run(now(),batchId);
    return {batchId,status:'reverted',removedUsage,revokedRatings,removedPreferences};
  });
}
export function resetStudioData(db,{confirm=false}={}) {
  confirmation(confirm);
  return transaction(db,()=>{
    // Queue entries can reference rating events through a foreign key.
    const removedQueue=db.prepare('DELETE FROM collector_queue').run().changes;
    const removedRatings=db.prepare('DELETE FROM model_ratings').run().changes;
    db.exec('DELETE FROM rating_events; DELETE FROM preference_revisions');
    const removedPreferences=db.prepare('DELETE FROM preferences').run().changes;
    const removedUsage=db.prepare('DELETE FROM usage_entries').run().changes;
    const removedBatches=db.prepare('DELETE FROM import_batches').run().changes;
    db.exec("DELETE FROM receipts WHERE scope IN ('rating','ratings.revoke','preferences.decide')");
    return {reset:true,removedRatings,removedPreferences,removedUsage,removedBatches,removedQueue};
  });
}
