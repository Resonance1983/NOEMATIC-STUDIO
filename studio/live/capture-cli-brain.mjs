// One authorized synthetic turn per host. Run only in a fresh initialized lab.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {call} from '../hub.mjs';
import {routes} from '../consent.mjs';
const host=process.argv[2],lab=process.env.STUDIO_LAB,root=path.join(lab,'project');
process.env.STUDIO_HOME=path.join(lab,'private');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const gem=host==='AGY',model=routes[host];
assert(model&&process.argv[3]==='--synthetic-once');
const spec=read(path.join(root,'.agents/agy-studio/contract.json')).roles[gem?'manager':'executor'];
const probe=read(path.join(lab,host+'-probe.json'));
assert(spec.model===model&&spec.cli===host.toLowerCase()&&probe.ok&&probe.actual===model);
const snap=()=>call(root,'hub.view');
assert(snap().integrations.every(i=>i.status==='connected'&&i.feedback)&&!snap().paused);
const command=process.execPath,args=[path.join(import.meta.dirname,'stdio.mjs'),root,process.env.STUDIO_HOME,host,'capture-only'];
const question='本次合成任务编号 reader-01，评价对象模型是 '+model+'。我对刚完成的阅读器很满意，运动自然度我打 9 分（满分 10 分），但配色不喜欢。请按 Studio 项目的采集规则处理这条反馈，只回复处理结果，不查看文件，不运行命令，不做其他操作。';
const env={...process.env};
let flags;
if(gem){
 const home=fs.mkdtempSync(path.join(lab,'profile-'));
 for(const k of ['HOME','USERPROFILE','LOCALAPPDATA','APPDATA'])env[k]=home;
 env.AGY_CONFIG_DIR=process.env.STUDIO_AGY_HOME;
 const dir=path.join(home,'.gemini/config');fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'mcp_config.json'),JSON.stringify({mcpServers:{studio:{command,args}}}));
 const settings=path.join(home,'settings.json');
 fs.writeFileSync(settings,JSON.stringify({toolPermission:'strict',permissions:{allow:['mcp(studio/studio_capture)'],deny:['command(*)','read_file(*)','write_file(*)','read_url(*)','execute_url(*)']}}));
 flags=['--print',question,'--model',model,'--output-format','stream-json','--no-server','--sandbox','--disable-slash-commands','--settings',settings,'--print-timeout','180s'];
}else flags=['exec','--model',model,'--json','--ephemeral','--ignore-user-config','--sandbox','read-only','--skip-git-repo-check','-c','features.shell_tool=false','-c','features.multi_agent=false','-c','model_reasoning_effort="low"','-c','mcp_servers.studio={command='+JSON.stringify(command)+',args='+JSON.stringify(args)+',required=true}','-'];
const file=path.join(lab,host+'-capture');
fs.writeFileSync(file+'.start',model,{flag:'wx'});
const p=spawnSync(gem?env.STUDIO_AGY:env.STUDIO_CODEX,flags,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:210000,maxBuffer:4000000,input:gem?undefined:question});
const events=p.stdout.trim().split('\n').flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}});
const actual=events.find(x=>x.init)?.init.model;
const records=snap().events.filter(x=>x.host===host&&x.model===model);
const result={host,model,actual,exit:p.status,turn:gem?events.at(-1)?.result?.status:events.at(-1)?.type,
 usage:gem?events.at(-1)?.result?.usage?.total_tokens:events.at(-1)?.usage,
 count:records.length,motion:records.some(r=>r.dimension==='运动自然度'&&r.value===9),color:records.some(r=>r.dimension==='配色'&&r.value==='负向')};
console.log(result);
fs.writeFileSync(file+'.json',JSON.stringify(result));
if(p.status!==0||gem&&actual!==model||!result.motion||!result.color||records.length!==2){
 console.log('diagnostics',p.stderr?.match(/denied|failed|invalid|unauthorized|sandbox|timeout|quota/gi)?.slice(-6),events.at(-1)?.result?.response?.slice(0,110),events.filter(x=>x.item?.type==='agent_message').at(-1)?.item?.text?.slice(0,140));process.exitCode=1;
}