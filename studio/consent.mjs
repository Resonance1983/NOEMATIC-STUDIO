import {randomUUID} from 'node:crypto';
import {contentHash as hash} from '../work/s0-baseline/m3/core/protocol.mjs';
import {register,check,fields,text,token} from './core.mjs';
export const routes=Object.freeze({AGY:'gemini-4-neon-high',Codex:'gpt-6.3-astra'});
function seal(s,r){
 return hash([s.key,s.worktree,s.history.at(-1)?.id??null,r.id,r.host,r.model,r.task,r.limit,r.expires]);
}
function status(s,r){
 if(['pending','approved'].includes(r.status)){
  if(Date.parse(r.expires)<=Date.now())return 'expired';
  if(routes[r.host]!==r.model||seal(s,r)!==r.binding)return 'stale';
 }
 if(r.status==='running'&&Date.now()-r.started>240000)return 'unknown';
 return r.status;
}
export function requests(s){
 return (s.requests??[]).map(r=>{const {binding,claim,reply,...publicFields}=r;
  return {...publicFields,status:status(s,r)};
 });
}
function find(s,id){token(id);const r=s.requests?.find(x=>x.id===id);check(r,'NOT_FOUND');return r}
register('approval.request',true,(s,d)=>{
 fields(d,['host','model','task','limit','expires']);
 check(Object.hasOwn(routes,d.host)&&routes[d.host]===d.model,'ROUTE_DENIED');
 text(d.task);check(d.task.length<=1600&&!/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(d.task));
 check(Number.isSafeInteger(d.limit)&&d.limit>0&&d.limit<=100000,'LIMIT');
 check(typeof d.expires==='string'&&Date.parse(d.expires)>Date.now()&&Date.parse(d.expires)<=Date.now()+86400000,'EXPIRED');
 const r={...d,id:randomUUID(),expires:new Date(d.expires).toISOString(),status:'pending',revision:1,spent:null};
 r.binding=seal(s,r);
 (s.requests??=[]).unshift(r);return {id:r.id,revision:1,status:'pending'};
});
register('approval.status',false,(s,d)=>{
 fields(d,['id']);const r=find(s,d.id);
 return {...requests(s).find(x=>x.id===d.id),...(r.status==='delivered'?{reply:r.reply}:{})};
});
register('approval.cancel',true,(s,d)=>{
 fields(d,['id','revision']);const r=find(s,d.id);
 check(r.revision===d.revision&&['pending','approved'].includes(status(s,r)),'NOT_REVOCABLE');
 r.status='revoked';r.revision++;return {status:r.status};
});
// These handlers are not registered by the public JSON CLI.
export function desktopDecisions(){
 register('approval.decide',true,(s,d)=>{
  fields(d,['id','revision','decision']);const r=find(s,d.id);
  const before=status(s,r);
  check(r.revision===d.revision,'STALE_REVISION');
  check(before==='pending'&&['approve','reject'].includes(d.decision)||before==='approved'&&d.decision==='revoke','NOT_DECIDABLE');
  r.status=({approve:'approved',reject:'rejected',revoke:'revoked'})[d.decision];
  r.revision++;return {status:r.status};
 });
}
export function dispatcher(){
  register('approval.reconcile',true,(s,d)=>{
  fields(d,['id','spent','revision']);
  const r=find(s,d.id);
  check(r.revision===d.revision&&status(s,r)==='unknown'&&s.personal?.holds?.[r.host]?.id===r.id,'NOT_UNKNOWN');
  check(Number.isSafeInteger(d.spent)&&d.spent>=0,'INVALID_SPENT');
  delete s.personal.holds[r.host];r.spent=d.spent;r.status='failed';r.revision++;
  return {status:r.status,spent:d.spent};
 });
 register('approval.claim',true,(s,d)=>{
  fields(d,['id','route','claim']);const r=find(s,d.id);
  token(d.claim);
  check(status(s,r)==='approved'&&r.model===d.route,'NOT_AUTHORIZED');
  const p=s.personal??={feedback:[],refs:[],usage:[]};
  const holds=p.holds??={};
  check(!holds[r.host],'BUDGET_HELD');
  holds[r.host]={id:r.id,limit:r.limit};
  r.status='running';r.started=Date.now();r.claim=hash(d.claim);r.revision++;
  return {id:r.id,host:r.host,model:r.model,task:r.task,limit:r.limit};
 });
 register('approval.finish',true,(s,d)=>{
  fields(d,['id','claim','actual','spent','reply']);
  const r=find(s,d.id);
  check(r.status==='running'&&r.claim===hash(d.claim),'NO_ACTIVE_CLAIM');
  if(d.spent===null){r.status='unknown';r.revision++;return {status:r.status}}
  check(Number.isSafeInteger(d.spent)&&d.spent>=0);
  const p=s.personal;
  check(p.holds[r.host]?.id===r.id);
  delete p.holds[r.host];
  r.spent=d.spent;r.revision++;
  const valid=typeof d.reply==='string'&&d.reply.trim().length>0&&d.reply.length<=16000;
  r.status=d.actual===r.model&&d.spent<=r.limit&&valid?'delivered':'failed';
  if(r.status==='delivered')r.reply=d.reply;
  return {status:r.status,spent:r.spent};
 });
}