// Metadata-only CLI calls. No prompt or inference.
import {spawn,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import path from 'node:path';

export function agy(args){
 const exe=process.env.STUDIO_AGY;
 const env={...process.env};
 if(env.STUDIO_AGY_HOME)for(const key of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','AGY_CONFIG_DIR'])env[key]=env.STUDIO_AGY_HOME;
 return spawnSync(exe,args,{cwd:path.dirname(exe),env,timeout:18000,encoding:'utf8',windowsHide:true});
}
export async function codex(){
 const exe=process.env.STUDIO_CODEX;
 const p=spawn(exe,['app-server','--listen','stdio://'],{cwd:path.dirname(exe),windowsHide:true});
 const send=(method,id,params={})=>p.stdin.write(JSON.stringify({method,id,params})+'\n');
 const timer=setTimeout(()=>p.kill(),18000);
 p.on('error',()=>{});p.stdin.on('error',()=>{});p.stderr.resume();
 try{
 send('initialize',1,{clientInfo:{name:'studio',version:'2'}});
 let mode='未知';
 for await(const line of createInterface({input:p.stdout})){
 const m=JSON.parse(line);
 if(m.id===1){send('initialized');send('account/read',2,{refreshToken:false})}
 if(m.id===2){
 const type=m.result?.account?.type;
 if(type==='apiKey'||type==='apikey')return {mode:'API',windows:[]};
 if(type==='chatgpt')mode='ChatGPT';
 send('account/rateLimits/read',3);
 }
 if(m.id===3){
 const r=m.result?.rateLimits;
 return {mode,windows:[r?.primary,r?.secondary].filter(w=>Number.isFinite(w?.usedPercent)).map(w=>({label:w.windowDurationMins+' min',left:100-w.usedPercent,reset:w.resetsAt*1000}))};
 }
 }
 throw Error('NO_RESULT');
 }finally{clearTimeout(timer);p.kill()}
}