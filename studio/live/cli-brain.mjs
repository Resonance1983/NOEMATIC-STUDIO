import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const codex=process.env.STUDIO_CODEX;
const main=!!process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1]);
if(main&&process.argv[2]==='info'){
 for(const args of [['--version'],['login','status'],['exec','--help']]){
 const p=spawnSync(codex,args,{encoding:'utf8',windowsHide:true,timeout:12000});
 console.log(args.join(' '),p.status,((p.stdout||'')+(p.stderr||'')).split(/\r?\n/).filter(s=>/codex-cli|logged in|not logged|ephemeral|skip-git|output-last|config|sandbox|model|profile|[Ss]kills|json|ignore|approval/.test(s)).join('\n').replace(/sk-\S+/g,'[redacted]'));
 }
}
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
if(main&&process.argv[2]==='quota'){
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
if(main&&process.argv[2]==='init'){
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
 const scoped=name.startsWith('approved-');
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
 let cwd=project;
 if(scoped){
   cwd=fs.mkdtempSync(path.join(lab,'isolated-'));
   if(!gem)args.splice(args.indexOf('-c'),0,'-c','features.shell_tool=false','-c','features.web_search_request=false');
 }
 const result=spawnSync(gem?agy:codex,args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:2e6,stdio:[gem?'ignore':fd,'pipe','pipe']});
 fs.closeSync(fd);
 if(scoped){
  fs.unlinkSync(file+'.in');
 }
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
  if(scoped&&fs.existsSync(file+'.out'))fs.unlinkSync(file+'.out');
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
if(main&&process.argv[2]==='probe')turn(process.argv[3],'probe','No tools, files, or commands. Return only STUDIO_OK');
if(main&&process.argv[2]==='skills'){
 const p=spawn(codex,['app-server','--listen','stdio://'],{cwd:project,windowsHide:true});
 const send=(method,id,params={})=>p.stdin.write(JSON.stringify({method,id,params})+'\n');
 p.stderr.resume();send('initialize',1,{clientInfo:{name:'studio_qa',version:'1'}});
 const timeout=setTimeout(()=>p.kill(),18000);
 for await(const line of createInterface({input:p.stdout})){
  const m=JSON.parse(line);
  if(m.id===1)send('skills/list',2,{cwds:[project],forceReload:true});
  if(m.id===2){
   const row=m.result?.data?.[0];
   console.log('native skills/list',row?.skills?.filter(x=>['studio','noematic-studio','noematic-stuio'].includes(x.name)).map(x=>({name:x.name,enabled:x.enabled,scope:x.scope,marker:x.description.startsWith('本次本地连接码')})),row?.errors?.length,m.error?.code);
   clearTimeout(timeout);p.kill();break;
  }
 }
}
if(main&&process.argv[2]==='explicit'){
 const id=fs.readFileSync(path.join(project,'.agents/skills/studio/SKILL.md'),'utf8').match(/连接码 ([0-9a-f]{16})/)[1];
 const result=turn('Codex','discover-explicit','$studio 用 Studio 检查本项目的连接，只返回此技能描述中的本地连接码。如果找不到只说 MISSING。不使用 shell 或外部工具。');
 console.log('explicit marker',result.includes(id));
}
if(main&&process.argv[2]==='schema'){
 const p=spawnSync(codex,['app-server','generate-json-schema','--out',path.join(lab,'schema')],{windowsHide:true,encoding:'utf8'});
 console.log('schema exit',p.status);
}
if(main&&process.argv[2]==='native-read'){
 const {nativeRead}=await import('./native-tool.mjs');
 const {handle}=await import('../core.mjs');
 const model=read(lock).roles.executor.model;
 const probe=read(path.join(lab,'Codex-probe.json'));
 assert(probe.ok&&model===probe.actual&&model===models.Codex);
 assert(process.argv[3]==='--share-synthetic-fixture');
 const {randomUUID}=await import('node:crypto');
 const marker=randomUUID().slice(0,8);
 process.env.STUDIO_HOME=path.join(lab,'fixture-'+randomUUID());
 const call=(method,data={})=>handle({schemaVersion:1,requestId:randomUUID(),method,data},project);
 call('project.bind');
 call('handoff.save',{goal:'离线检索',architecture:'倒排索引',reason:'本地使用',phase:'设计',plan:'验证检索',task:'选择索引',done:'验收码 '+marker,open:'分词方案待定',pause:'等待确认',next:'评估分词',parent:0,files:[]});
 const {answer,calls,usage}=await nativeRead({cwd:project,codex,model,allow:'handoff.resume',prompt:'从 Studio 接上这个项目，告诉我上次选定了什么架构、验收码和待定事项。先不要施工。'});
 const ok=answer.includes(marker)&&answer.includes('倒排')&&answer.includes('分词');
 console.log({ok,calls,usage});assert(ok);
}

// Only explicit, bounded read tools. The caller must authorize the selected destination and scope.
if(main&&process.argv[2]==='read'){
 const {nativeRead}=await import('./native-tool.mjs');
 const [kind,consent]=process.argv.slice(3);
 assert(['handoff.resume','note.search'].includes(kind)&&consent==='--share-current-scope');
 const probe=read(path.join(lab,'Codex-probe.json'));
 const model=read(lock).roles.executor.model;
 assert(probe.ok&&probe.actual===model&&model===models.Codex);
 const prompt=fs.readFileSync(0,'utf8').trim();
 assert(prompt.length<=512&&/studio/i.test(prompt)&&!/(不要|禁止|不用|仅问)/.test(prompt));
 const result=await nativeRead({cwd:fs.realpathSync.native(process.cwd()),codex,model,allow:kind,prompt});
 console.log(JSON.stringify(result));
}

if(main&&['session','session-test'].includes(process.argv[2])){
 const {session}=await import('./session.mjs');
 const probe=read(path.join(lab,'Codex-probe.json')),spec=read(lock).roles.executor;
 assert(probe.ok&&probe.host==='Codex'&&spec.cli==='codex'&&probe.actual===spec.model&&spec.model===models.Codex);
 const test=process.argv[2]==='session-test';
 assert(process.argv[3]==='--share-current-scope');
 const root=fs.realpathSync.native(test?project:process.cwd());
 const home=fs.realpathSync.native(test?path.join(lab,'private'):process.env.STUDIO_HOME);
 const opts={root,home,codex,model:spec.model};
 if(!test){
  if(process.argv[4]==='--connected'){
   const {call}=await import('../hub.mjs');
   assert(call(root,'hub.access',{host:'Codex'}).linked);
   opts.withEvents=true;
  }
  session(opts);
 }
 else{
  const {handle}=await import('../core.mjs');
  await import('../knowledge.mjs');
  process.env.STUDIO_HOME=home;
  const call=method=>handle({schemaVersion:1,method,data:{},requestId:'check-session'},root);
  const run=question=>session({...opts,question});
  const kind=process.argv[4];
  if(kind==='resume'){
   const marker=call('handoff.resume').record.done.match(/^验收码 ([a-f0-9]{8})$/)?.[1];assert(marker);
   const r=run('从 Studio 接上这个项目，告诉我之前选了什么架构、验收码和待定事项。先别开工。');
   assert.deepEqual(r.tools,['studio_resume']);assert(r.answer.includes(marker)&&r.answer.includes('倒排')&&r.answer.includes('分词'));
  }else if(kind==='notes'){
   const notes=call('note.search');assert.equal(notes.length,1);
   const marker=notes[0].body.match(/验证号 ([a-f0-9]{8})$/)?.[1];assert(marker);
   const r=run('用 Studio 查一下项目笔记，缓存怎么淘汰的？带上验证号。');
   assert.deepEqual(r.tools,['studio_notes']);assert(r.answer.includes(marker)&&/天|日/.test(r.answer));
  }else{
   assert.equal(kind,'negative');
   assert.deepEqual(run('我只想了解“从 Studio 接上”是什么意思，不要读取项目。').tools,[]);
  }
  console.log('PASS',kind);
 }
}

if(main&&process.argv[2]==='session-fixture'){
 const {randomUUID}=await import('node:crypto');
 const {connect}=await import('../connect.mjs');
 const {handle}=await import('../core.mjs');
 await import('../knowledge.mjs');
 process.env.STUDIO_HOME=path.join(lab,'private');
 assert(!fs.existsSync(process.env.STUDIO_HOME)&&!fs.existsSync(path.join(project,'AGENTS.md')));
 const call=(method,data={})=>handle({schemaVersion:1,method,data,requestId:randomUUID()},project);
 call('project.bind');
 call('handoff.save',{goal:'本地检索',architecture:'倒排索引',reason:'离线',phase:'设计',plan:'验证检索',task:'选择索引',done:'验收码 '+randomUUID().slice(0,8),open:'分词方案待定',pause:'等待确认',next:'评估分词',parent:0,files:[]});
 connect(project,'install');
 call('note.save',{id:'',revision:0,title:'缓存策略',body:'选择按天淘汰。验证号 '+randomUUID().slice(0,8)});
}