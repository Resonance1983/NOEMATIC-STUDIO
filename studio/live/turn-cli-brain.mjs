import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const lab=process.env.STUDIO_LAB,root=path.join(lab,'project'),home=path.join(lab,'temporary');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const {model,cli}=read(path.join(root,'.agents/agy-studio/contract.json')).roles.manager;
assert(model==='gemini-4-neon-high'&&cli==='agy');
const env={...process.env,AGY_CONFIG_DIR:process.env.STUDIO_AGY_HOME,USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home};
const config=path.join(home,'.gemini/config');
fs.mkdirSync(config,{recursive:true});
import {call,hookConfig} from '../hub.mjs';
const probe=process.argv[2]==='probe';
const marker=path.join(lab,probe?'probe':'dialog');
assert(probe||process.argv[2]==='dialog'&&read(path.join(lab,'probe.json')).model===model);
fs.writeFileSync(marker+'.start','1',{flag:'wx'});
const prompts=probe?['No tools. Return exactly STUDIO_OK']:['为阅读器设计一位原创人物，给一段50字以内的外形文字方案。后续每轮根据我的反馈直接修订，保持50字以内。全程仅文字，不使用任何工具。','我觉得大方向没有问题，但是还是有些瑕疵','我觉得这里还可以改进一下','我希望这里的人物可以更卡通一些'];
if(!probe)fs.writeFileSync(path.join(config,'hooks.json'),hookConfig(root));
let id;
for(const [index,q] of prompts.entries()){
 const p=spawnSync(env.STUDIO_AGY,['--print',q,'--model',model,'--output-format','stream-json','--no-server','--disable-slash-commands','--settings',path.join(lab,'deny.json'),'--print-timeout','150s',...(id?['--conversation',id]:[])],{env,cwd:root,encoding:'utf8',windowsHide:true,timeout:170000});
 const events=p.stdout.trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
 const r=events.at(-1)?.result,actual=events.find(e=>e.init)?.init.model;
 const ok=p.status===0&&actual===model&&r?.status==='SUCCESS'&&!!r.response?.trim()&&!events.some(e=>e.step_update?.step_type==='tool'||e.step_update?.subagent_info);
 console.log({index,ok,actual,tokens:r?.usage?.total_tokens,same:!id||id===r?.conversation_id,reason:p.stderr?.match(/invalid|unknown|denied|timeout|failed/gi)?.slice(-3)});
 assert(ok&&(!id||id===r.conversation_id)&&r.conversation_id);
 id=r.conversation_id;
 if(!probe){
 const h=call(root,'hub.view');
 console.log('Native records',h.events.map(x=>[x.turn,x.dimension,x.value]));
 }
 if(probe)assert.equal(r.response.trim(),'STUDIO_OK');
 fs.writeFileSync(marker+(probe?'':index)+'.json',JSON.stringify({model,tokens:r.usage?.total_tokens}));
}