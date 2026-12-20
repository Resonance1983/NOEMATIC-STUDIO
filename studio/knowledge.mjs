import {randomUUID} from 'node:crypto';
import {check,fields,token,register,text} from './core.mjs';
import {contentHash} from '../work/s0-baseline/m3/core/protocol.mjs';
const count=n=>check(Number.isSafeInteger(n)&&n>=0&&n<=1e12);
const day=s=>check(typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s));
function model(m){
  fields(m,['name','version','host']);
  token(m.name);token(m.version);check(['AGY','Codex'].includes(m.host));
  return contentHash(m);
}
function validateTask(t){check(['frontend','repair'].includes(t));}
function profile(s){return s.personal??={feedback:[],refs:[],usage:[]};}
function stats(p,key,task){
  const rows=p.feedback.filter(x=>x.key===key&&x.task===task);
  const mean=field=>rows.length?Number((rows.reduce((n,x)=>n+Number(x[field]),0)/rows.length).toFixed(2)):null;
  return {samples:rows.length,limited:rows.length<5,...(task==='frontend'?{stars:mean('stars')}:
    {firstPass:mean('firstPass'),defects:rows.length?rows.reduce((n,x)=>n+x.defects,0):null})};
}
register('reference.record',true,(s,d)=>{
  fields(d,['model','task','value','date','source','synthetic']);
  const key=model(d.model);validateTask(d.task);day(d.date);check(typeof d.synthetic==='boolean');
  check(d.task==='frontend'?d.source==='Arena-WebDev-Frontend'&&Number.isSafeInteger(d.value)&&d.value>0:
    d.source==='SWE-bench-Verified-mini'&&Number.isFinite(d.value)&&d.value>=0&&d.value<=100);
  const p=profile(s);
  const old=p.refs.find(x=>x.key===key&&x.task===d.task&&x.date===d.date);
  check(!old||old.value===d.value&&old.synthetic===d.synthetic,'SNAPSHOT_CONFLICT');
  if(!old)p.refs.push({...d,key});
  return {recorded:true};
});
export function compare(s,d){
  fields(d,['task','models']);validateTask(d.task);
  check(Array.isArray(d.models)&&d.models.length>0&&d.models.length<=32);
  const p=profile(s);
  return d.models.map(m=>{
    const key=model(m);
    const ref=p.refs.filter(x=>x.task===d.task&&x.key===key).sort((a,b)=>b.date.localeCompare(a.date))[0];
    return {model:m,public:ref??null,personal:stats(p,key,d.task),automaticSelection:false};
  });
}
register('model.compare',false,compare);
for(const action of ['record','revoke'])register('feedback.'+action,true,(s,d)=>{
  const add=action==='record';
  fields(d,['model','task','outcome','revision',...(add?(d.task==='frontend'?['stars']:['firstPass','defects']):[])]);
  const key=model(d.model);validateTask(d.task);token(d.outcome);count(d.revision);
  const id=contentHash([s.key,key,d.task,d.outcome]);
  const p=profile(s),before=stats(p,key,d.task);
  const ix=p.feedback.findIndex(x=>x.id===id);
  p.rev??={};check((p.rev[id]??0)===d.revision,'STALE_REVISION');
  if(ix>=0)p.feedback.splice(ix,1);
  if(add){
    if(d.task==='frontend')check(Number.isInteger(d.stars)&&d.stars>=1&&d.stars<=5);
    else {check(typeof d.firstPass==='boolean');count(d.defects);}
    const {outcome,model:m,...values}=d;
    p.feedback.push({...values,key,id,owner:s.key,outcome,model:m});
  }else check(ix>=0,'NOT_FOUND');
  p.rev[id]=d.revision+1;
  return {revision:p.rev[id],before,after:stats(p,key,d.task)};
});

// Consume only explicitly supplied session totals, never conversation files.
export function projectTotals(host,sessions){
  check(['AGY','Codex'].includes(host)&&Array.isArray(sessions)&&sessions.length>0&&sessions.length<=100);
  const ids=new Set();
  return sessions.map(row=>{
    fields(row,['sessionId','lastActivity','inputTokens','outputTokens','cacheCreationTokens','cacheReadTokens','totalTokens'],['reasoningOutputTokens']);
    check(typeof row.sessionId==='string'&&row.sessionId.length<=300&&row.sessionId.length>0&&!ids.has(row.sessionId));
    ids.add(row.sessionId);
    check(typeof row.lastActivity==='string'&&/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(row.lastActivity));
    day(row.lastActivity.slice(0,10));
    const at=Date.parse(row.lastActivity);check(Number.isFinite(at));
    const {inputTokens:input,outputTokens:output,cacheCreationTokens:created,cacheReadTokens:cached,totalTokens:total}=row;
    [input,output,created,cached,total].forEach(count);
    const unclassified=total-input-output-created-cached;
    check(unclassified>=0,'TOKEN_MISMATCH');
    const reasoning=row.reasoningOutputTokens??null;
    if(reasoning!==null)count(reasoning);
    return {id:contentHash([host,row.sessionId]),host,at,input,output,cached,created,total,unclassified,reasoning};
  });
}
function preview(d){
  const rows=projectTotals(d.host,d.sessions);
  return {rows,review:contentHash(rows),total:rows.reduce((n,r)=>n+r.total,0)};
}
register('usage.preview',false,(s,d)=>{fields(d,['host','sessions']);return preview(d);});
register('usage.import',true,(s,d)=>{
  fields(d,['host','sessions','review']);
  const {rows,review}=preview(d);check(review===d.review,'PREVIEW_CHANGED');
  const p=profile(s);let changed=0;
  for(const row of rows){
    const found=p.usage.find(x=>x.id===row.id);
    if(found){
      check(found.owner===s.key,'ALREADY_ATTRIBUTED');
      if(contentHash(found)===contentHash({...row,owner:s.key}))continue;
      check(row.at>found.at&&row.total>=found.total,'STALE_SNAPSHOT');
      Object.assign(found,row);
    }else p.usage.push({...row,owner:s.key});
    changed++;
  }
  return {changed};
});
register('usage.delete',true,(s,d)=>{
  fields(d,['host']);check(['AGY','Codex'].includes(d.host));
  const p=profile(s),n=p.usage.length;
  p.usage=p.usage.filter(x=>x.owner!==s.key||x.host!==d.host);
  return {removed:n-p.usage.length};
});
register('usage.stats',false,(s,d)=>{
  fields(d,[],['host','since','until','price']);
  if(d.price){
    fields(d.price,['currency','perMillion','effective']);
    check(d.host && /^[A-Z]{3}$/.test(d.price.currency));
    day(d.price.effective);
    check(Number.isFinite(d.price.perMillion)&&d.price.perMillion>=0&&d.price.perMillion<=1e6);
  }
  if(Object.hasOwn(d,'host'))check(['AGY','Codex'].includes(d.host));
  if(Object.hasOwn(d,'since'))day(d.since);
  if(Object.hasOwn(d,'until'))day(d.until);
  if(d.since&&d.until)check(d.since<=d.until);
  const rows=profile(s).usage.filter(x=>x.owner===s.key&&(!d.host||d.host===x.host)&&(!d.since||x.at>=Date.parse(d.since))&&(!d.until||x.at<Date.parse(d.until)+86400000));
  const sum=k=>rows.length?rows.reduce((n,x)=>n+x[k],0):null;
  return {sessions:rows.length,total:sum('total'),input:sum('input'),output:sum('output'),cached:sum('cached'),created:sum('created'),unclassified:sum('unclassified'),actualBill:null,estimate:d.price && rows.length && rows.every(r=>r.at>=Date.parse(d.price.effective)) ? {...d.price,kind:'user blended equivalent',amount:sum('total')*d.price.perMillion/1e6}:null,scope:'session-last-activity'};
});

register('note.search',false,(s,d)=>{
 fields(d,[],['query']);const q=d.query??'';
 check(typeof q==='string'&&q.length<200);
 return (s.notes??[]).filter(n=>(n.title+' '+n.body).toLowerCase().includes(q.toLowerCase())).slice(0,50);
});
for(const action of ['save','delete'])register('note.'+action,true,(s,d)=>{
 const save=action==='save';
 fields(d,save?['id','title','body','revision']:['id','revision']);
 const notes=s.notes??=[];
 const i=notes.findIndex(n=>n.id===d.id);
 const create=save&&d.id===''&&d.revision===0;
 check(create||(i>=0&&notes[i].revision===d.revision),'STALE_REVISION');
 if(!save){notes.splice(i,1);return {deleted:true};}
 text(d.title);text(d.body);check(d.title.length<=80&&d.body.length<=2000);
 const item={...d,id:create?randomUUID():d.id,revision:d.revision+1};
 if(!create)notes.splice(i,1);
 notes.unshift(item);
 return {id:item.id,revision:item.revision};
});
export function knowledge(s,models){
 const p=profile(s),keys=models.map(model);
 const feedback=p.feedback.filter(x=>x.owner===s.key&&keys.includes(x.key)).map(x=>{
   const {owner,key,model,id,...visible}=x;
   return {...visible,index:keys.indexOf(key),revision:p.rev[id]};
 });
 return {models,feedback,notes:s.notes??[],
   handoffs:s.history.slice(-30).reverse().map(({hashes,git,files,...r})=>r),
   comparisons:Object.fromEntries(['frontend','repair'].map(task=>[task,compare(s,{models,task})])),
   usage:p.usage.filter(u=>u.owner===s.key).map(r=>({host:r.host,tokens:r.total,at:r.at,label:'本地用量'}))};
}