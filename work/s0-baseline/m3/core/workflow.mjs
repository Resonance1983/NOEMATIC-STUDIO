import {randomUUID} from 'node:crypto';
import {contentHash as hash,requireThat as check,object} from './protocol.mjs';
import {workspace,contractPathSafe} from './workspace.mjs';
import {principals,authenticate,evaluate,grant,signedBytes} from './policy.mjs';
import {inspect} from '../adapters/preview.mjs';
import {verdict} from '../scripts/workflow.mjs';
import {hold} from './usage.mjs';

export const flowSchema=[
  'CREATE TABLE instance(id TEXT PRIMARY KEY)',
  'CREATE TABLE policies(project TEXT PRIMARY KEY REFERENCES projects(id), data TEXT NOT NULL)',
  'CREATE TABLE stages(project TEXT,plan TEXT,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(project,plan),FOREIGN KEY(project,plan) REFERENCES plans(project_id,id))',
  'CREATE TABLE leases(fence INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT UNIQUE NOT NULL,plan TEXT NOT NULL,run TEXT NOT NULL,expires INTEGER NOT NULL,paths TEXT NOT NULL,FOREIGN KEY(project,plan) REFERENCES stages(project,plan))',
  'CREATE TABLE transitions(seq INTEGER PRIMARY KEY,project TEXT,plan TEXT,request TEXT,hash TEXT,actor TEXT,action TEXT,version INTEGER,phase TEXT,at INTEGER,detail TEXT,UNIQUE(project,request),FOREIGN KEY(project,plan) REFERENCES plans(project_id,id))'
];
export function upgrade(db){
  if(db.prepare('PRAGMA user_version').get().user_version===1){
    for(const sql of flowSchema)db.exec(sql);
    db.prepare('INSERT INTO instance VALUES(?)').run(randomUUID());
    db.prepare('INSERT INTO migrations VALUES(2,?)').run(new Date().toISOString());
    db.exec('PRAGMA user_version=2');
  }
  return {version:db.prepare('PRAGMA user_version').get().user_version,instance:db.prepare('SELECT id FROM instance').get().id};
}
const active=['RUNNING','REWORK'];
const stop=['COMPLETED','CANCELLED','FAILED'];
const nowMs=()=>Date.now();
const read=(row,initial)=>row?JSON.parse(row.data):initial;
const ttl=60000;
function validateAcceptance(a,id){
  check(object(a) && a.id===id && (a.maxRounds??2)===2 && a.checks?.length<=100);
  try{
    verdict({stage:id,auditor:'review',authors:['author'],revision:'check',checks:[],findings:[]},a);
  }catch{check(false)}
}
function binding(s,p){
  return hash([s.planHash,s.acceptanceHash,s.contract,s.tree,s.intent,s.executor,s.tester,s.auditor,s.limit,
    s.trust,s.baseline,s.round,p.version,s.expires]);
}
function activeLease(db,project){
  return db.prepare('SELECT * FROM leases WHERE project=?').get(project);
}
export function workflow(db,q,root,trust){
  const d=q.data, project=q.projectId, id=d.planId, action=d.action;
  const instance=db.prepare('SELECT id FROM instance').get().id;
  const actors=principals(trust);
  const saved=db.prepare('SELECT * FROM plans WHERE project_id=? AND id=?').get(project,id);
  check(saved,'STALE_DATA');
  const plan=JSON.parse(saved.snapshot),planHash=hash([plan,saved.input_hash]);
  const policy=read(db.prepare('SELECT data FROM policies WHERE project=?').get(project),{version:0,spent:0});
  const row=db.prepare('SELECT * FROM stages WHERE project=? AND plan=?').get(project,id);
  const s=read(row,{phase:'DISCOVERY',version:0,round:1,used:0});
  const lease=activeLease(db,project);
  const held=lease?.plan===id?lease:null;
  const version=s.version;
  const viewing=q.method==='workflow.status';
  const principal=viewing?null:authenticate(q,instance,actors);
  if(!viewing){
    const shared=['actor','signature','planId','action','version','policyVersion','context','until','run','fence'];
    const allowed={
      open:['intent','executor','tester','auditor','limit','expires','acceptance'],
      grant:['grant'],revoke:[],decide:[],approve:[],start:[],heartbeat:[],finish:[],
      test:['evidence'],audit:['checks','findings','score','auditRun'],accept:[],
      pause:[],fail:[],recover:['reconciledRevision'],resume:['reconciledRevision'],
      cancel:[],replan:['premise','acceptance']
    };
    check(typeof action==='string' && Object.hasOwn(allowed,action),'UNSUPPORTED');
    check(Object.keys(d).every(k=>shared.includes(k)||allowed[action].includes(k)));
  }
  const owner=()=>check(principal.role==='owner','AUTH_REQUIRED');
  const phase=(...states)=>check(states.includes(s.phase),'CONFLICT');
  const release=()=>db.prepare('DELETE FROM leases WHERE project=? AND plan=?').run(project,id);
  const writer=()=>check(d.actor===s.executor && principal.role==='executor','AUTH_REQUIRED');
  const live=()=>check(held && held.run===d.run && held.fence===d.fence && held.expires>nowMs(),'CONFLICT');
  if(!viewing){
    const prior=db.prepare('SELECT * FROM transitions WHERE project=? AND request=?').get(project,q.requestId);
    if(prior){
      check(prior.hash===hash(d),'CONFLICT');
      return {replay:true,version:prior.version,phase:prior.phase,executable:false};
    }
    check(d.version===version && d.policyVersion===policy.version,'CONFLICT');
    check(Number.isSafeInteger(d.until) && d.until>nowMs() && d.until<=nowMs()+300000,'AUTH_REQUIRED');
  }
  // Emergency revocation and cancellation must work even when the tree cannot be inspected.
  const emergency=!viewing && ['revoke','cancel','pause','fail'].includes(action);
  let w,c,problem=null;
  if(!emergency){
    try{
      contractPathSafe(root);
      c=inspect(root);
      check(c && hash(c)===plan.contractHash,'STALE_DATA');
      w=workspace(root,plan.paths,c);
      if(row)check(s.tree===w.tree && s.trust===hash(trust) && s.planHash===planHash,'STALE_DATA');
    }catch(e){problem=e.studioCode??'POLICY_DENIED'}
  }
  const revision=w?.revision??null;
  const context=hash([instance,project,planHash,hash(trust),policy.version,s,revision,w?.tree]);
  const auditStale=s.audit && s.audit.revision!==revision;
  if(viewing){
    const history=db.prepare('SELECT seq,actor,action,version,phase,at,detail FROM transitions WHERE project=? AND plan=? ORDER BY seq DESC LIMIT 50')
      .all(project,id).reverse().map(e=>({...e,detail:JSON.parse(e.detail)}));
    return {instance,project,planId:id,planHash,context,policyVersion:policy.version,policy,stage:s,
      revision,tree:w?.tree,lease:held,history,executable:false,
      health:problem??(held && held.expires<=nowMs()?'RECOVERY_REQUIRED':
        auditStale || s.revision && !active.includes(s.phase) && s.revision!==revision?'STALE':
        s.approval && (s.approval.version!==policy.version||s.approval.expires<=nowMs())?'REVALIDATE':'OK')};
  }
  if(!emergency){
    check(!problem,problem);
    check(d.context===context,'STALE_DATA');
  }
  const decide=()=>evaluate(plan,s,policy,nowMs(),actors,c);
  function authorized(){
    const a=s.approval;
    check(a && a.version===policy.version && a.binding===binding(s,policy) && a.expires>nowMs(),'AUTH_REQUIRED');
    check(!policy.grant || policy.grant.expires>nowMs() || a.once,'AUTH_REQUIRED');
  }
  function approve(once){
    const result=decide();
    check(result.decision!=='BLOCKED' && (once || result.decision==='AUTO'),'POLICY_DENIED');
    const expires=Math.min(s.expires,policy.grant?.expires>nowMs()?policy.grant.expires:s.expires);
    check(expires>nowMs(),'AUTH_REQUIRED');
    s.approval={once,version:policy.version,expires,binding:binding(s,policy),by:d.actor,request:q.requestId};
    s.phase='READY';
  }
  function stable(){
    check(w.head===s.head && w.outside===s.outside,'STALE_DATA');
  }
  function reserve(rework){
    writer();
    check(!lease,'CONFLICT');
    authorized();
    stable();
    check(s.revision===revision,'STALE_DATA');
    const r=decide();
    check(r.decision!=='BLOCKED' && (r.decision==='AUTO'||s.approval.once),'POLICY_DENIED');
    const n=plan.expectedTokens;
    s.used+=n;
    if(policy.grant)policy.spent+=n;
    s.run=randomUUID();
    if(db.prepare('PRAGMA user_version').get().user_version===3)hold(db,project,id,s.run,n);
    delete s.audit;
    delete s.reviewRevision;
    delete s.auditRun;
    delete s.testEvidence;
    delete s.testRun;
    delete s.changed;
    s.phase=rework?'REWORK':'RUNNING';
    s.reserved=plan.paths;
    s.before=w.files;
    const expiry=Math.min(nowMs()+ttl,s.approval.expires);
    const result=db.prepare('INSERT INTO leases(project,plan,run,expires,paths) VALUES(?,?,?,?,?)')
      .run(project,id,s.run,expiry,JSON.stringify(plan.paths));
    s.fence=result.lastInsertRowid;
  }
  if(action==='grant'||action==='revoke'){
    owner();
    policy.version++;
    policy.grant=null;
    policy.spent=0;
    if(action==='grant'){
      policy.grant=grant(d.grant);
      check(policy.grant.expires>nowMs());
      policy.tree=w.tree;
      policy.contract=plan.contractHash;
      policy.trust=hash(trust);
    }
    // A live lease remains quarantined until its own owner reconciles it.
  }else if(action==='open'){
    owner();phase('DISCOVERY');
    check(['analysis','confirm','implement'].includes(d.intent));
    check(Number.isSafeInteger(d.limit) && d.limit>0 && Number.isSafeInteger(d.expires) && d.expires>nowMs());
    validateAcceptance(d.acceptance,id);
    check(typeof d.executor==='string' && typeof d.auditor==='string' && (d.tester==null || typeof d.tester==='string'));
    Object.assign(s,{phase:'PLANNED',intent:d.intent,limit:d.limit,expires:d.expires,executor:d.executor,
      tester:d.tester??null,auditor:d.auditor,trust:hash(trust),planHash,contract:plan.contractHash,
      acceptance:d.acceptance,acceptanceHash:hash(d.acceptance),tree:w.tree,baseline:revision,
      revision,head:w.head,outside:w.outside});
  }else if(action==='decide'){
    owner();phase('PLANNED','WAIT_APPROVAL','READY');
    check(s.revision===revision,'STALE_DATA');
    s.decision=decide();
    delete s.approval;
    if(s.decision.decision==='AUTO')approve(false);
    else s.phase=s.decision.decision==='ASK'?'WAIT_APPROVAL':'PLANNED';
  }else if(action==='approve'){
    owner();phase('WAIT_APPROVAL');
    check(s.revision===revision,'STALE_DATA');
    approve(true);
  }else if(action==='start'){
    phase('READY');reserve(s.round>1);
  }else if(action==='heartbeat'||action==='finish'){
    writer();phase(...active);authorized();live();stable();
    if(action==='heartbeat'){
      db.prepare('UPDATE leases SET expires=? WHERE project=? AND fence=?').run(Math.min(nowMs()+ttl,s.approval.expires),project,d.fence);
    }else{
      check(s.before.every((f,i)=>!f[2] || w.files[i]?.[2]),'POLICY_DENIED');
      s.changed=w.files.filter((f,i)=>hash(f)!==hash(s.before[i])).map(f=>f[0]);
      release();s.reserved=[];s.revision=revision;
      s.phase='REVIEW_PENDING';s.reviewRevision=revision;s.auditRun=randomUUID();s.audit=null;
      s.tested=!s.tester;
    }
  }else if(action==='test'){
    phase('REVIEW_PENDING');authorized();
    check(principal.role==='tester' && d.actor===s.tester && !s.tested,'AUTH_REQUIRED');
    check(revision===s.reviewRevision && d.run===s.run,'STALE_DATA');
    check(typeof d.evidence==='string' && d.evidence.trim());
    s.tested=true;s.testEvidence=hash(d.evidence);s.testRun=randomUUID();
  }else if(action==='audit'){
    phase('REVIEW_PENDING');authorized();
    check(principal.role==='auditor' && principal.readOnly && d.actor===s.auditor &&
      ![s.executor,s.tester].includes(d.actor),'AUTH_REQUIRED');
    check(!s.audit && s.tested && d.auditRun===s.auditRun && revision===s.reviewRevision,'STALE_DATA');
    const report={auditor:d.actor,authors:[s.executor,s.tester].filter(Boolean),revision,stage:id,round:s.round,
      checks:d.checks,findings:d.findings,score:d.score};
    let result;
    try{result=verdict(report,s.acceptance)}catch{check(false)}
    s.audit={...result,run:s.auditRun,revision,actor:d.actor,acceptanceHash:s.acceptanceHash,
      contractHash:s.contract,reportHash:hash(report),request:q.requestId,
      authorRun:s.run,testRun:s.testRun??null};
    if(result.verdict==='FAIL'){
      delete s.approval;
      if(result.next==='REASSESS_PREMISE')s.phase=result.next;
      else{s.round++;s.phase='PLANNED'}
    }
  }else if(action==='accept'){
    owner();phase('REVIEW_PENDING');authorized();
    check(s.audit?.next==='ACCEPT_STAGE' && !auditStale && s.audit.run===s.auditRun &&
      s.audit.acceptanceHash===hash(s.acceptance) && s.audit.contractHash===hash(c),'STALE_DATA');
    s.phase='COMPLETED';
  }else if(action==='pause'||action==='fail'){
    if(principal.role!=='owner'){writer();live()}
    phase(...active);release();s.reserved=[];delete s.approval;
    s.phase=action==='pause'?'PAUSED':'FAILED';
  }else if(action==='recover'){
    owner();phase(...active);
    check(held && (held.expires<=nowMs() || s.approval?.version!==policy.version),'CONFLICT');
    stable();check(d.reconciledRevision===revision,'STALE_DATA');
    release();s.reserved=[];delete s.approval;s.phase='PAUSED';
  }else if(action==='resume'){
    owner();phase('PAUSED');stable();
    check(d.reconciledRevision===revision,'STALE_DATA');
    s.revision=revision;s.phase='PLANNED';
  }else if(action==='cancel'){
    owner();check(!stop.includes(s.phase) && row,'CONFLICT');
    release();s.reserved=[];delete s.approval;s.phase='CANCELLED';
  }else if(action==='replan'){
    owner();phase('REASSESS_PREMISE');stable();
    validateAcceptance(d.acceptance,id);
    check(typeof d.premise==='string' && d.premise.trim());
    s.premiseHash=hash(d.premise);s.round=1;s.acceptance=d.acceptance;s.acceptanceHash=hash(d.acceptance);
    s.intent='confirm';s.revision=revision;s.phase='PLANNED';
  }else check(false,'UNSUPPORTED');

  const changePolicy=['grant','revoke'].includes(action);
  if(!changePolicy){
    s.version++;
    const json=JSON.stringify(s);
    if(!row)db.prepare('INSERT INTO stages VALUES(?,?,?,?)').run(project,id,s.version,json);
    else check(db.prepare('UPDATE stages SET version=?,data=? WHERE project=? AND plan=? AND version=?')
      .run(s.version,json,project,id,version).changes===1,'CONFLICT');
  }
  if(changePolicy||action==='start'){
    db.prepare('INSERT INTO policies VALUES(?,?) ON CONFLICT(project) DO UPDATE SET data=excluded.data')
      .run(project,JSON.stringify(policy));
  }
  const detail={policyVersion:policy.version,revision,run:s.run,fence:s.fence,
    testEvidence:action==='test'?s.testEvidence:undefined,
    signedDigest:signedBytes(q,instance).toString('ascii'),signature:d.signature,
    approval:s.approval?.binding,acceptance:s.acceptanceHash,contract:plan.contractHash,
    decision:action==='decide'?s.decision:undefined,audit:action==='audit'?s.audit:undefined,
    changed:action==='finish'?s.changed:undefined,used:s.used};
  check(d.until>nowMs(),'AUTH_REQUIRED');
  db.prepare('INSERT INTO transitions(project,plan,request,hash,actor,action,version,phase,at,detail) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(project,id,q.requestId,hash(d),d.actor,action,s.version,s.phase,nowMs(),JSON.stringify(detail));
  return {version:s.version,phase:s.phase,policyVersion:policy.version,executable:false,...detail};
}
