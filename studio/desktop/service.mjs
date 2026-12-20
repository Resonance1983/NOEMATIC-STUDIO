import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {register,handle,check,fields} from '../core.mjs';
import {knowledge} from '../knowledge.mjs';
import {desktopDecisions,routes,requests} from '../consent.mjs';
import {meter} from './meter.mjs';
const models=Object.entries(routes).map(([host,name])=>({host,name,version:name}));
register('desktop.snapshot',false,(s,d,root)=>{
 fields(d,[]);
 const data=knowledge(s,models);
 const queue=requests(s);
 const usage=queue.filter(x=>x.spent!==null).map(x=>({label:'委派',at:x.started,host:x.host,tokens:x.spent}));
 return {...data,usage:[...data.usage,...usage],project:path.basename(root),requests:queue};
});
desktopDecisions();
export function service(root,method,data,confirm){
 const call=(method,data)=>handle({schemaVersion:1,method,requestId:randomUUID(),data},root);
 const d={...data};
 if(['feedback.record','feedback.revoke','reference.record'].includes(method)){
  check(Number.isInteger(d.index)&&models[d.index]);
  d.model=models[d.index];delete d.index;
  if(method==='reference.record'){
    d.source=d.task==='frontend'?'Arena-WebDev-Frontend':'SWE-bench-Verified-mini';
    d.synthetic=!process.env.STUDIO_PROJECT;
  }else if(!d.outcome&&method==='feedback.record'&&d.revision===0)d.outcome=randomUUID();
 }else check(['desktop.snapshot','note.save','note.delete','approval.decide'].includes(method),'NOT_ALLOWED');
 if(method==='approval.decide'&&d.decision==='approve'){
   const r=call('approval.status',{id:d.id});
   check(r.revision===d.revision&&r.status==='pending','STALE_REVISION');
   check(confirm(r)===true,'CANCELLED');
 }
 if(method!=='desktop.snapshot')call(method,d);
 const s=call('desktop.snapshot',{});
 s.demo=!process.env.STUDIO_PROJECT;
 if(s.demo)s.usage.push(...meter(process.cwd()));
 return s;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const lab=process.cwd();
  const root=process.env.STUDIO_PROJECT??path.join(lab,'project');
  check(!!process.env.STUDIO_PROJECT===!!process.env.STUDIO_HOME,'BAD_SCOPE');
  process.env.STUDIO_HOME??=path.join(lab,'private');
  const {method,data}=JSON.parse(fs.readFileSync(0,'utf8'));
  const snapshot=service(root,method,data,r=>{
   const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
   const result=spawnSync(exe,['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('confirm.ps1',import.meta.url))],
     {windowsHide:true,timeout:90000,env:{SystemRoot:process.env.SystemRoot,STUDIO_CONFIRM:
     [root,r.host+' / '+r.model,r.expires,'Token limit (soft): '+r.limit,r.task].join('\n\n')}});
   return result.status===0&&result.stdout.toString().trim()==='APPROVED';
  });
  console.log(JSON.stringify({snapshot}));
 }catch(e){console.log(JSON.stringify({error:e.studioCode??'SERVICE_ERROR'}));}
}