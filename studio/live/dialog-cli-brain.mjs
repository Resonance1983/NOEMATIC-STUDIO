// Interactive text session. Normal user turns only, no secondary scoring request.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {call} from '../hub.mjs';
const lab=process.env.STUDIO_LAB,root=fs.realpathSync.native(process.env.STUDIO_PROJECT);
const read=f=>JSON.parse(fs.readFileSync(path.join(lab,f),'utf8'));
const {model,cli}=read('project/.agents/agy-studio/contract.json').roles.manager;
assert(model==='gemini-4-neon-high'&&cli==='agy'&&read('probe.json').model===model);
const test=process.argv[2]==='--two-synthetic';
assert(test||process.argv[2]==='--session');
const home=path.join(lab,'temporary');
const env={...process.env,AGY_CONFIG_DIR:process.env.STUDIO_AGY_HOME,USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home};
const view=()=>call(root,'hub.view');
assert(view().integrations.some(x=>x.implicit&&x.status==='connected'));
if(test)fs.writeFileSync(path.join(lab,'two.start'),'1',{flag:'wx'});
const lines=test?['仅用十个字描述原创人物，全程只回复文字，不要用工具。','我觉得大方向没有问题，但是还是有些瑕疵，我觉得这里还可以改进一下，我希望这里的人物可以更卡通一些']:createInterface({input:process.stdin,output:process.stdout});
let id,n=0;
if(!test)console.log('AGY · 文字对话 · /exit 退出。输入将发给订阅模型。');
for await(const input of lines){
 if(input==='/exit')break;
 if(!input.trim()||input.length>2000||input.startsWith('-'))continue;
 const p=spawnSync(env.STUDIO_AGY,['--print',input,'--model',model,'--output-format','stream-json','--no-server','--disable-slash-commands','--settings',path.join(lab,'deny.json'),'--print-timeout','150s',...(id?['--conversation',id]:[])],{cwd:root,env,encoding:'utf8',timeout:170000,windowsHide:true});
 const rows=p.stdout.trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
 const result=rows.at(-1)?.result;
 assert(p.status===0&&rows.find(x=>x.init)?.init.model===model&&result?.status==='SUCCESS'&&result.response?.trim()&&result.conversation_id&&(!id||id===result.conversation_id));
 id=result.conversation_id;
 if(!test)console.log(result.response);
 let count=0;
 try{count=call(root,'hub.turn',{conversation:id,model,input,ok:true}).count}
 catch{console.log('本轮未采集')}
 if(test){
  const report={turn:++n,count,tokens:result.usage.total_tokens,values:view().events.map(x=>x.value)};
  console.log(report);fs.writeFileSync(path.join(lab,'two-'+n+'.json'),JSON.stringify(report));
 }
}