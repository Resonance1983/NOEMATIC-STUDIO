import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const codex=process.env.STUDIO_CODEX;
if(process.argv[2]==='info'){
 for(const args of [['--version'],['login','status'],['exec','--help']]){
 const p=spawnSync(codex,args,{encoding:'utf8',windowsHide:true,timeout:12000});
 console.log(args.join(' '),p.status,((p.stdout||'')+(p.stderr||'')).split(/\r?\n/).filter(s=>/codex-cli|logged in|not logged|ephemeral|skip-git|output-last|config|sandbox|model|profile|[Ss]kills|json|ignore|approval/.test(s)).join('\n').replace(/sk-\S+/g,'[redacted]'));
 }
}
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
if(process.argv[2]==='quota'){
 const p=spawn(codex,['app-server','--listen','stdio://'],{windowsHide:true});
 const send=(method,id,params={})=>p.stdin.write(JSON.stringify({method,id,params})+'\n');
 p.stderr.resume();
 send('initialize',1,{clientInfo:{name:'studio_qa',version:'1'}});
 const timer=setTimeout(()=>p.kill(),18000);
 let n=0;
 for await(const line of createInterface({input:p.stdout})){
 const m=JSON.parse(line);
 if(m.id===1){send('model/list',2);send('account/rateLimits/read',3)}
 if(m.id===2){console.log(m.result?.data?.slice(0,12).map(x=>[x.model,x.isDefault])??'unknown');n++}
 if(m.id===3){const r=m.result?.rateLimits;console.log('used%',r?.primary?.usedPercent,r?.secondary?.usedPercent);n++}
 if(n===2){p.kill();clearTimeout(timer);break}
 }
}
import assert from 'node:assert/strict';
const lab=process.env.STUDIO_LAB, agy=process.env.STUDIO_AGY;
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2),{flag:'wx'});
const project=lab&&path.join(lab,'project');
const lock=lab&&path.join(project,'.agents/agy-studio/contract.json');
const models={AGY:'gemini-4-neon-high',Codex:'gpt-6.3-astra'};
if(process.argv[2]==='init'){
 fs.mkdirSync(path.dirname(lock),{recursive:true});
 write(lock,{roles:{manager:{cli:'agy',model:models.AGY},executor:{cli:'codex',model:models.Codex}}});
 fs.writeFileSync(path.join(project,'plan.md'),'离线搜索 · 合成测试项目\n',{flag:'wx'});
 write(path.join(lab,'deny.json'),{toolPermission:'strict',permissions:{allow:[],ask:[],deny:['read_file(*)','write_file(*)','read_url(*)','execute_url(*)','command(*)','mcp(*)']}});
}
export function turn(host,name,prompt){
 assert(/^[a-z0-9-]+$/.test(name)&&Object.hasOwn(models,host));
 const gem=host==='AGY',spec=read(lock).roles[gem?'manager':'executor'],model=spec.model;
 assert.equal(model,models[host]);assert.equal(spec.cli,gem?'agy':'codex');
 const file=path.join(lab,host+'-'+name);
 if(name!=='probe'){const prior=read(path.join(lab,host+'-probe.json'));assert(prior.ok&&prior.actual===model)}
 write(file+'.start',{host,model});
 const env={};for(const k of ['SystemRoot','WINDIR','PATH','PATHEXT','USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP','ProgramFiles','ComSpec','CODEX_HOME'])if(process.env[k])env[k]=process.env[k];
 if(gem){
  const home=path.join(path.dirname(agy),'isolated-home');
  for(const k of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','AGY_CONFIG_DIR'])env[k]=home;
 }
 fs.writeFileSync(file+'.in',prompt,{flag:'wx'});
 const fd=fs.openSync(file+'.in','r');
 const args=gem?['--print',prompt,'--model',model,'--output-format','stream-json','--no-server','--sandbox','--disable-slash-commands','--settings',path.join(lab,'deny.json'),'--print-timeout','150s']:
 ['exec','--model',model,'--sandbox','read-only','--ephemeral','--ignore-user-config','--ignore-rules','--skip-git-repo-check','-c','model_reasoning_effort="low"','-c','features.multi_agent=false','--output-last-message',file+'.out','-'];
 if(name.startsWith('discover')){
   const flag=gem?'--disable-slash-commands':'--ignore-rules';
   args.splice(args.indexOf(flag),1);
 }
 const result=spawnSync(gem?agy:codex,args,{cwd:project,env,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:2e6,stdio:[gem?'ignore':fd,'pipe','pipe']});
 fs.closeSync(fd);
 const err=result.stderr||'',out=result.stdout||'';
 let actual,reply,tokens,tools=0;
 if(gem){
  for(const line of out.trim().split('\n').filter(Boolean)){
   const e=JSON.parse(line);
   if(e.event==='init')actual=e.init.model;
   if(e.step_update?.step_type==='tool'||e.step_update?.subagent_info)tools++;
   if(e.result?.status==='SUCCESS'){reply=e.result.response?.trim();tokens=e.result.usage?.total_tokens}
  }
 }else{
  actual=err.match(/^model:\s+(\S+)/mi)?.[1];
  reply=fs.existsSync(file+'.out')?fs.readFileSync(file+'.out','utf8').trim():null;
  tokens=Number(err.match(/tokens used\s*([\d,]+)/i)?.[1]?.replaceAll(',',''))||null;
  tools=(err.match(/^(exec|tool)\s*$/gm)||[]).length;
 }
 const ok=!!(result.status===0&&model===actual&&reply&&tools===0&&(name!=='probe'||reply==='STUDIO_OK'));
 const receipt={host,name,actual,exit:result.status,tokens,tools,ok};
 write(file+'.json',receipt);console.log(receipt);
 if(!ok){
 console.log('diagnostics',err.match(/unauthorized|invalid|unsupported|timeout|quota|rate limit|denied|login|not found|unexpected argument|sandbox|failed|error|retrying/gi)?.slice(-12),result.error?.code);
 throw Error('Unverified CLI result');
 }
 return reply;
}
if(process.argv[2]==='probe')turn(process.argv[3],'probe','No tools, files, or commands. Return only STUDIO_OK');
if(process.argv[2]==='skills'){
 const p=spawn(codex,['app-server','--listen','stdio://'],{cwd:project,windowsHide:true});
 const send=(method,id,params={})=>p.stdin.write(JSON.stringify({method,id,params})+'\n');
 p.stderr.resume();send('initialize',1,{clientInfo:{name:'studio_qa',version:'1'}});
 const timeout=setTimeout(()=>p.kill(),18000);
 for await(const line of createInterface({input:p.stdout})){
  const m=JSON.parse(line);
  if(m.id===1)send('skills/list',2,{cwds:[project],forceReload:true});
  if(m.id===2){
   const row=m.result?.data?.[0];
   console.log('native skills/list',row?.skills?.filter(x=>x.name==='studio').map(x=>({enabled:x.enabled,scope:x.scope,marker:x.description.startsWith('本次本地连接码')})),row?.errors?.length,m.error?.code);
   clearTimeout(timeout);p.kill();break;
  }
 }
}
if(process.argv[2]==='explicit'){
 const id=fs.readFileSync(path.join(project,'.agents/skills/studio/SKILL.md'),'utf8').match(/连接码 ([0-9a-f]{16})/)[1];
 const result=turn('Codex','discover-explicit','$studio 用 Studio 检查本项目的连接，只返回此技能描述中的本地连接码。如果找不到只说 MISSING。不使用 shell 或外部工具。');
 console.log('explicit marker',result.includes(id));
}