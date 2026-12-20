// Explicit host entry, never called by the desktop. Terminal tool failures stay unknown.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {handle,check,token} from './core.mjs';
import {dispatcher,routes} from './consent.mjs';
import {turn} from './live/cli-brain.mjs';

export function runApproved(id,root,execute,verify){
 token(id);
 const call=(method,data)=>handle({schemaVersion:1,requestId:randomUUID(),method,data},root);
 const r=call('approval.status',{id});
 check(r.status==='approved'&&routes[r.host]===r.model,'NOT_AUTHORIZED');
 const route=verify(r.host);
 check(r.model===route,'ROUTE_DENIED');
 const claim=randomUUID();
 const job=call('approval.claim',{id,route,claim});
 let result;
 try{
  const out=execute(job);
  check(typeof out.reply==='string'&&Number.isSafeInteger(out.spent)&&out.spent>0&&typeof out.actual==='string','UNKNOWN');
  result=out;
 }catch{result={actual:null,spent:null,reply:null}}
 return call('approval.finish',{id,claim,...result});
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [id,explicit]=process.argv.slice(2);
 if(explicit==='--reconcile'){
  dispatcher();token(id);
  const spent=Number(process.argv[4]);
  check(Number.isSafeInteger(spent)&&spent>=0,'INVALID_SPENT');
  const call=(method,data)=>handle({schemaVersion:1,requestId:randomUUID(),method,data});
  const r=call('approval.status',{id});check(r.status==='unknown','NOT_UNKNOWN');
  const {spawnSync}=await import('node:child_process');
  const ask=spawnSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
   ['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('desktop/confirm.ps1',import.meta.url))],
   {env:{SystemRoot:process.env.SystemRoot,STUDIO_RECONCILE:'1',STUDIO_CONFIRM:[process.cwd(),r.model,id,'Verified spent tokens: '+spent,'Close this unknown run as failed and release its hold?'].join('\n')},windowsHide:true,timeout:90000});
  check(ask.status===0&&ask.stdout.toString().trim()==='APPROVED','CANCELLED');
  console.log(call('approval.reconcile',{id,revision:r.revision,spent}));
  process.exit(0);
 }
 check(explicit==='--execute-once','EXPLICIT_HOST_REQUIRED');
 dispatcher();
 const lab=process.env.STUDIO_LAB;
 const read=f=>JSON.parse(fs.readFileSync(path.join(lab,f),'utf8'));
 const result=runApproved(id,process.cwd(),job=>{
  const name='approved-'+job.id;
  const reply=turn(job.host,name,job.task);
  const receipt=read(job.host+'-'+name+'.json');
  return {actual:receipt.actual,spent:receipt.tokens,reply};
 },host=>{
  const receipt=read(host+'-probe.json');
  const lock=read('project/.agents/agy-studio/contract.json').roles;
  const role=host==='AGY'?lock.manager:lock.executor;
  check(receipt.ok&&receipt.host===host&&role.model===receipt.actual&&role.cli===host.toLowerCase(),'INVALID_PROBE');
  return receipt.actual;
 });
 console.log(JSON.stringify(result));
}