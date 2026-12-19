import {contentHash as hash,requireThat as check} from './protocol.mjs';
import {authenticate,principals} from './policy.mjs';
import {readBatch,atEnd,fileKey} from '../adapters/agy.mjs';

export const usageSchema=[
  'CREATE TABLE accounts(project TEXT PRIMARY KEY,cap INTEGER,version INTEGER)',
  'CREATE TABLE feeds(project TEXT,id TEXT,data TEXT,PRIMARY KEY(project,id))',
  'CREATE TABLE facts(project TEXT,id TEXT,data TEXT,PRIMARY KEY(project,id))',
  'CREATE TABLE holds(project TEXT,run TEXT,plan TEXT,estimate INTEGER,receipt TEXT,PRIMARY KEY(project,run))',
  'CREATE TABLE meterLog(project TEXT,id TEXT,op TEXT,actor TEXT,stamp INTEGER,digest TEXT,snapshot TEXT,PRIMARY KEY(project,id))'
];
export function initUsage(db){
  if(db.prepare('PRAGMA user_version').get().user_version===2){
    check(!db.prepare('SELECT 1 FROM leases').get(),'CONFLICT');
    usageSchema.forEach(sql=>db.exec(sql));
    db.prepare('INSERT INTO migrations VALUES(3,?)').run(new Date().toISOString());
    db.exec('PRAGMA user_version=3');
  }
  return {version:3};
}
const read=row=>row?JSON.parse(row.data):null;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const fields=['input','output','cacheRead','cacheWrite','reasoning'];
function save(db,table,p,id,data){
  db.prepare('INSERT OR REPLACE INTO '+table+' VALUES(?,?,?)').run(p,id,JSON.stringify(data));
}
function insert(db,p,f,event){
  const id=event.eventKey;
  const last=read(db.prepare('SELECT data FROM facts WHERE project=? AND id=?').get(p,id));
  const next={...event,schemaVersion:1,accountId:f.account,sourceId:f.id,runId:f.run};
  if(last){
    if(last.rank>next.rank)return 'lowerPriority';
    if(last.runId && next.runId && last.runId!==next.runId){
      save(db,'facts',p,id,{...last,conflict:true,otherRun:next.runId});
      return 'conflict';
    }
    next.runId??=last.runId;
    if(last.rank===next.rank){
      if(hash([last.usage,last.total,last.actualModel])!==hash([next.usage,next.total,next.actualModel])){
        save(db,'facts',p,id,{...last,conflict:true});
        return 'conflict';
      }
      return 'duplicate';
    }
  }
  save(db,'facts',p,id,next);
  return last?'replaced':'accepted';
}
// Recompute in sequence order so a late counter sample cannot inflate the sum.
export function reduceFacts(events){
  const counters=new Map(),deltas=[];
  let conflicts=0;
  for(const e of events){
    if(e.series){
      if(!counters.has(e.series))counters.set(e.series,[]);
      counters.get(e.series).push(e);
    }else if(e.conflict)conflicts++;
    else deltas.push(e);
  }
  for(const rows of counters.values()){
    rows.sort((a,b)=>a.seq-b.seq);
    const prev={};
    if(rows.some(e=>{
      if(e.conflict||e.runId!==rows[0].runId)return true;
      for(const [k,v] of Object.entries({...e.usage,total:e.total})){
        if(v==null)continue;
        if(prev[k]>v)return true;
        prev[k]=v;
      }
    }))conflicts+=rows.length;
    else deltas.push(rows.at(-1));
  }
  const sum=values=>{
    if(!values.length||values.includes(null))return null;
    const n=values.reduce((a,b)=>a+b,0);
    check(Number.isSafeInteger(n),'STALE_DATA');
    return n;
  };
  return {keys:events.length,qualified:deltas.length,conflicts,
    components:Object.fromEntries(fields.map(k=>[k,sum(deltas.map(e=>e.usage[k]))])),
    knownTokens:sum(deltas.map(e=>e.total??0))??0,
    total:conflicts?null:sum(deltas.map(e=>e.total)),cost:null};
}
const account=(db,p)=>db.prepare('SELECT * FROM accounts WHERE project=?').get(p);
function stats(db,p){
  const a=account(db,p);
  const all=db.prepare('SELECT data FROM facts WHERE project=? ORDER BY id').all(p).map(read);
  const unlinked=reduceFacts(all.filter(e=>!e.runId));
  let committed=unlinked.knownTokens;
  const runs=db.prepare('SELECT * FROM holds WHERE project=?').all(p).map(h=>{
    const facts=all.filter(e=>e.runId===h.run||e.otherRun===h.run);
    const measured=reduceFacts(facts),basis=hash(facts);
    const receipt=JSON.parse(h.receipt);
    const settled=receipt?.basis===basis;
    const charged=settled?receipt.tokens:Math.max(h.estimate,measured.knownTokens,receipt?.tokens??0);
    committed+=charged;
    return {run:h.run,plan:h.plan,estimate:h.estimate,basis,measured,charged,
      state:settled?'settled':receipt?'reconcile':'reserved',receipt};
  });
  check(Number.isSafeInteger(committed),'STALE_DATA');
  const cap=a?.cap??null;
  return {cap,version:a?.version??0,committed,remaining:cap==null?null:Math.max(0,cap-committed),
    exceeded:cap!=null&&committed>cap,unlinked,runs};
}
export function hold(db,p,plan,run,n){
  const s=stats(db,p);
  check(positive(n)&&s.cap!=null&&s.remaining>=n,'POLICY_DENIED');
  db.prepare('INSERT INTO holds VALUES(?,?,?,?,NULL)').run(p,run,plan,n);
}
function stage(db,p,id){
  const s=read(db.prepare('SELECT data FROM stages WHERE project=? AND plan=?').get(p,id));
  check(s,'STALE_DATA');
  return s;
}
function handoff(db,p,id){
  const s=stage(db,p,id);
  check(['PAUSED','FAILED','CANCELLED','COMPLETED','REVIEW_PENDING'].includes(s.phase),'CONFLICT');
  const runs=stats(db,p).runs.filter(r=>r.plan===id);
  const plan=JSON.parse(db.prepare('SELECT snapshot FROM plans WHERE project_id=? AND id=?').get(p,id).snapshot);
  return {schemaVersion:1,project:p,planId:id,goal:{intent:s.intent,kind:plan.profile.kind},phase:s.phase,version:s.version,
    planHash:s.planHash,contractHash:s.contract,acceptanceHash:s.acceptanceHash,
    baseline:s.baseline,revision:s.revision,review:s.audit?.verdict??null,reportHash:s.audit?.reportHash??null,
    runs,todo:[...(runs.some(r=>r.state!=='settled')?['RECONCILE']:[]),
      ...(s.phase==='PAUSED'?['VERIFY_WORKTREE','REAUTHORIZE']:s.phase==='REVIEW_PENDING'?['CHECK_REVIEW']:[])],
    executable:false};
}
const allowed={enable:['cap'],consent:['file','session','kind','window','run','secondary','triggers','expires'],
  revoke:['sourceId'],settle:['run','basis','tokens','evidence'],handoff:['planId','stageVersion']};
export function usage(db,q,root,trust){
  const p=q.projectId,d=q.data,a=account(db,p);
  if(q.method==='usage.stats'){
    const last=db.prepare("SELECT snapshot FROM meterLog WHERE project=? AND op='handoff' ORDER BY rowid DESC LIMIT 1").get(p);
    const saved=last?JSON.parse(last.snapshot):null;
    const feeds=db.prepare('SELECT data FROM feeds WHERE project=?').all(p).map(read).map(f=>({
      id:f.id,enabled:f.enabled&&f.expires>Date.now(),offset:f.cursor?.offset,counts:f.counts}));
    return {...stats(db,p),feeds,handoff:saved,stale:saved?
      stage(db,p,saved.planId).version!==saved.version||hash(handoff(db,p,saved.planId))!==hash(saved):null};
  }
  const feed=id=>read(db.prepare('SELECT data FROM feeds WHERE project=? AND id=?').get(p,id));
  if(q.method==='usage.pull'){
    const f=feed(d.sourceId);
    check(f?.enabled && f.trust===hash(trust) && f.expires>Date.now() && f.triggers.includes(d.trigger),'AUTH_REQUIRED');
    if(f.kind==='agy'&&f.run)check(db.prepare('SELECT 1 FROM leases WHERE project=? AND run=? AND expires>?').get(p,f.run,Date.now()),'AUTH_REQUIRED');
    const counts={};
    const batch=readBatch(d.file,f,event=>{
      const key=event.skip??insert(db,p,f,event);
      counts[key]=(counts[key]??0)+1;
    });
    check(f.expires>Date.now(),'AUTH_REQUIRED');
    for(const [k,n] of Object.entries(counts))f.counts[k]=(f.counts[k]??0)+n;
    f.cursor=batch.cursor;
    save(db,'feeds',p,f.id,f);
    return {offset:f.cursor.offset,reset:batch.reset,more:batch.more,partial:batch.partial,counts};
  }
  const instance=db.prepare('SELECT id FROM instance').get().id;
  check(authenticate(q,instance,principals(trust)).role==='owner','AUTH_REQUIRED');
  const op=d.action;
  check(Object.hasOwn(allowed,op)&&Object.keys(d).every(k=>
    ['action','actor','signature','until','version',...allowed[op]].includes(k)));
  const previous=db.prepare('SELECT digest FROM meterLog WHERE project=? AND id=?').get(p,q.requestId);
  if(previous){
    check(previous.digest===hash(d),'CONFLICT');
    return {replay:true};
  }
  const now=Date.now();
  check(positive(d.until)&&d.until>now&&d.until<=now+300000,'AUTH_REQUIRED');
  check(d.version===(a?.version??0),'CONFLICT');
  let snapshot=null,sourceId=null;
  if(op==='enable'){
    check(positive(d.cap));
    db.prepare('INSERT OR REPLACE INTO accounts VALUES(?,?,?)').run(p,d.cap,d.version+1);
  }else{
    check(a,'AUTH_REQUIRED');
    if(op==='consent'){
      check(['agy','receipt','api'].includes(d.kind)&&['new','30','90','all'].includes(d.window));
      check(Array.isArray(d.triggers)&&d.triggers.length&&d.triggers.every(t=>['manual','SessionStart','PostInvocation'].includes(t)));
      check(typeof d.session==='string'&&d.session.length>0&&d.session.length<=256&&typeof d.secondary==='boolean');
      check(positive(d.expires)&&d.expires>now);
      if(d.run!=null){
        check(db.prepare('SELECT 1 FROM holds WHERE project=? AND run=?').get(p,d.run),'STALE_DATA');
        if(d.kind==='agy')check(d.window==='new'&&db.prepare('SELECT 1 FROM leases WHERE project=? AND run=? AND expires>?').get(p,d.run,now),'POLICY_DENIED');
      }
      const fileHash=fileKey(d.file);
      sourceId=hash([p,q.requestId]);
      const session=hash(d.session);
      const existing=db.prepare('SELECT data FROM feeds WHERE project=?').all(p).map(read);
      check(!existing.some(f=>f.fileHash===fileHash&&(f.enabled||f.session!==session||f.kind!==d.kind)),'CONFLICT');
      save(db,'feeds',p,sourceId,{id:sourceId,fileHash,kind:d.kind,account:hash([p,'offline']),session,
        window:d.window,since:['30','90'].includes(d.window)?now-Number(d.window)*86400000:null,
        cursor:d.window==='new'?atEnd(d.file):null,secondary:d.secondary,run:d.run??null,counts:{},
        trust:hash(trust),expires:d.expires,triggers:d.triggers,enabled:true});
    }else if(op==='revoke'){
      const f=feed(d.sourceId);
      check(f,'STALE_DATA');
      save(db,'feeds',p,f.id,{...f,enabled:false});
    }else if(op==='settle'){
      const r=stats(db,p).runs.find(r=>r.run===d.run);
      check(r && r.basis===d.basis&&!db.prepare('SELECT 1 FROM leases WHERE project=? AND run=?').get(p,d.run),'CONFLICT');
      check(Number.isSafeInteger(d.tokens)&&d.tokens>=0&&
        typeof d.evidence==='string'&&/^[a-f0-9]{64}$/.test(d.evidence));
      check(d.tokens>=r.measured.knownTokens&&(r.measured.total==null||d.tokens===r.measured.total),'CONFLICT');
      db.prepare('UPDATE holds SET receipt=? WHERE project=? AND run=?')
        .run(JSON.stringify({basis:d.basis,tokens:d.tokens,evidence:d.evidence,at:now}),p,d.run);
    }else{
      snapshot=handoff(db,p,d.planId);
      check(snapshot.version===d.stageVersion,'CONFLICT');
    }
    db.prepare('UPDATE accounts SET version=version+1 WHERE project=?').run(p);
  }
  db.prepare('INSERT INTO meterLog VALUES(?,?,?,?,?,?,?)').run(p,q.requestId,op,d.actor,now,hash(d),JSON.stringify(snapshot));
  return {version:d.version+1,sourceId,snapshot};
}
