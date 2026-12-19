import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync,spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {isolated,root,fixture} from './offline.mjs';
import {workflow} from '../core/workflow.mjs';
import {contentHash,projectIdentity} from '../core/protocol.mjs';
import {signedBytes} from '../core/policy.mjs';

import {make} from './scenario.mjs';
const denies=(fn,code)=>assert.throws(fn,e=>e.studioCode===code);
test('M2 v1 migration, signed IPC, replay, tampering and transactional rollback',t=>{
  const x=make(t);
  assert.equal(x.cli('workflow.init','again').data.instance,x.status().instance);
  assert.equal(x.cli('task.read','one').data.planId,'one');
  const q=x.build('open','owner',x.open);
  denies(()=>x.go('open','owner',{...x.open,confirmed:true}),'INVALID_INPUT');
  assert.equal(x.cli(q.method,q.requestId,{...q.data,intent:'analysis'},2).error.code,'AUTH_REQUIRED');
  assert.equal(x.cli(q.method,q.requestId,q.data).data.phase,'PLANNED');
  assert.equal(x.cli(q.method,q.requestId,q.data).data.replay,true);
  assert.equal(x.cli('workflow.status','one').data.history.length,1);
  assert.equal(x.db.prepare('SELECT count(*) n FROM migrations').get().n,2);
  const stale=x.build('decide');
  x.go('grant','owner',{grant:x.grant});
  denies(()=>x.tx(stale),'CONFLICT');
  const audit=x.status().history;
  assert.equal(audit.length,2);
  assert.ok(audit.every(e=>e.detail.signature && e.detail.signedDigest.length===64));
  assert.equal(x.status().stage.version,1);
});
test('M2 real Git index, local edits, author separation and signed final acceptance',t=>{
  const x=make(t,{tester:true});
  x.ready();
  const run=x.go('start','executor');
  assert.ok(run.run && run.fence>0);
  fs.appendFileSync(x.file,'implementation\n');
  x.go('heartbeat','executor');
  x.go('finish','executor');
  denies(()=>x.review(),'STALE_DATA');
  x.go('test','tester',{evidence:'local pass'});
  for(const actor of ['executor','tester','owner'])denies(()=>x.go('audit',actor),'AUTH_REQUIRED');
  const pass=x.review(fixture.report.checks,[{severity:'warning',summary:'minor',evidence:'fixture',action:'follow up'}]);
  assert.equal(pass.audit.verdict,'PASS WITH WARNINGS');
  assert.equal(x.go('accept').phase,'COMPLETED');
  denies(()=>x.go('start','executor'),'CONFLICT');
  assert.match(fs.readFileSync(x.file,'utf8'),/^user edit\nunstaged/);
  assert.equal(x.status().lease,null);
});
test('M2 audit goes stale on untracked, staged and working tree changes',t=>{
  const x=make(t);
  x.ready();x.go('start','executor');x.go('finish','executor');x.review();
  const other=path.join(x.project,'new.txt');
  fs.writeFileSync(other,'untracked');
  assert.equal(x.status().health,'STALE');
  denies(()=>x.go('accept'),'STALE_DATA');
  fs.unlinkSync(other);
  x.git('add','--','src');
  assert.equal(x.status().health,'STALE');
  fs.appendFileSync(x.file,'change');
  denies(()=>x.go('accept'),'STALE_DATA');
});
test('M2 two failures, original executor rework and premise reassessment',t=>{
  const x=make(t);
  x.ready();x.go('start','executor');x.go('finish','executor');
  assert.equal(x.review([]).audit.verdict,'FAIL');
  x.go('decide');
  denies(()=>x.go('start','tester'),'AUTH_REQUIRED');
  assert.equal(x.go('start','executor').phase,'REWORK');
  x.go('finish','executor');
  assert.equal(x.review([{...fixture.report.checks[0],status:'pending'}]).phase,'REASSESS_PREMISE');
  denies(()=>x.go('decide'),'CONFLICT');
  x.go('replan','owner',{premise:'reconsider scope',acceptance:x.open.acceptance});
  assert.equal(x.go('decide').phase,'WAIT_APPROVAL');
});
test('M2 personal scope, user intent, one-time approval and expiration',t=>{
  const x=make(t);
  x.go('grant','owner',{grant:{...x.grant,pool:['manager:0123456789abcdef01234567']}});
  x.go('open','owner',x.open);
  assert.equal(x.go('decide').decision.reason,'OUT_OF_POOL');
  denies(()=>x.go('start','executor'),'CONFLICT');
  denies(()=>x.go('approve','executor'),'AUTH_REQUIRED');
  x.go('approve');
  assert.equal(x.status().policy.grant.pool.length,1);
  const now=Date.now;
  try{
    Date.now=()=>now()+700000;
    denies(()=>x.go('start','executor'),'AUTH_REQUIRED');
  }finally{Date.now=now}
  x.go('cancel');
});
test('M2 explicit confirmation, user drift before start and no untracked approval inheritance',t=>{
  const x=make(t);
  x.go('grant','owner',{grant:x.grant});
  x.go('open','owner',{...x.open,intent:'confirm'});
  assert.equal(x.go('decide').decision.reason,'EXPLICIT_CONFIRMATION');
  x.go('approve');
  fs.appendFileSync(x.file,'unrelated user edit');
  assert.equal(x.status().health,'STALE');
  denies(()=>x.go('start','executor'),'STALE_DATA');
  assert.equal(x.status().lease,null);
  assert.equal(x.status().policy.spent,0);
});
test('M2 analysis cannot authorize execution even in pool',t=>{
  const x=make(t);
  x.go('grant','owner',{grant:x.grant});
  x.go('open','owner',{...x.open,intent:'analysis'});
  assert.equal(x.go('decide').decision.reason,'READ_ONLY');
  denies(()=>x.go('approve'),'CONFLICT');
  denies(()=>x.go('start','executor'),'CONFLICT');
  assert.equal(x.status().lease,null);
});
test('M2 missing independent read-only resource blocks even one-time permission',t=>{
  const x=make(t,{noSandbox:true});
  x.go('open','owner',x.open);
  assert.equal(x.go('decide').decision.reason,'NO_INDEPENDENT_REVIEW');
  denies(()=>x.go('approve'),'CONFLICT');
});
test('M2 revocation, drift, revalidation and stale fence rejection',t=>{
  const x=make(t);
  x.ready();x.go('start','executor');
  x.go('revoke');
  denies(()=>x.go('finish','executor'),'AUTH_REQUIRED');
  const old=x.status();
  x.go('recover','owner',{reconciledRevision:old.revision});
  x.go('resume','owner',{reconciledRevision:old.revision});
  assert.equal(x.go('decide').phase,'WAIT_APPROVAL');
  x.go('approve');x.go('start','executor');
  denies(()=>x.go('finish','executor',{fence:old.stage.fence,run:old.stage.run}),'CONFLICT');
  fs.writeFileSync(x.contract,'{"project":"different"}');
  denies(()=>x.go('finish','executor'),'STALE_DATA');
  assert.equal(x.go('cancel').phase,'CANCELLED');
});
test('M2 crash expires lease, no blind replay, resume needs workspace confirmation and budget',t=>{
  const x=make(t);
  x.grant.totalTokens=x.plan.expectedTokens;
  x.ready();
  const q=x.build('start','executor');
  x.tx(q);
  assert.equal(x.tx(q).replay,true);
  x.db.exec('UPDATE leases SET expires=0');
  assert.equal(x.status().health,'RECOVERY_REQUIRED');
  denies(()=>x.go('heartbeat','executor'),'CONFLICT');
  const revision=x.status().revision;
  x.go('recover','owner',{reconciledRevision:revision});
  fs.appendFileSync(x.file,'user edit during pause');
  denies(()=>x.go('resume','owner',{reconciledRevision:revision}),'STALE_DATA');
  x.go('resume','owner',{reconciledRevision:x.status().revision});
  assert.equal(x.go('decide').decision.reason,'BUDGET_EXCEEDED');
  assert.match(fs.readFileSync(x.file,'utf8'),/during pause$/);
});
test('M2 junction swap before start is refused',t=>{
  const x=make(t);
  x.ready();
  fs.renameSync(path.dirname(x.file),path.join(x.tmp,'moved'));
  fs.symlinkSync(path.join(x.tmp,'moved'),path.dirname(x.file),'junction');
  denies(()=>x.go('start','executor'),'POLICY_DENIED');
});
test('R01 two signed green clients contend for one path, failure releases only its reservation',async t=>{
  const x=make(t,{green:true});
  x.ready();
  const second=x.cli('task.plan','two',x.sample).data;
  assert.equal(second.profile.lane,'green');
  x.go('open','owner',{...x.open,acceptance:{...x.open.acceptance,id:'two'}},'two');
  assert.equal(x.go('decide','owner',{},'two').phase,'READY');
  function send(q){
    return new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,[path.join(root,'scripts','studio.mjs'),q.method,x.project,q.requestId,'-'],
        {env:x.env,cwd:x.project,windowsHide:true,timeout:30000});
      let buf='';
      child.stdout.setEncoding('utf8').on('data',v=>buf+=v);
      child.on('error',reject);
      child.on('close',()=>{try{resolve({...JSON.parse(buf),id:q.data.planId})}catch(e){reject(e)}});
      child.stdin.end(JSON.stringify(q.data));
    });
  }
  const replies=await Promise.all(['one','two'].map(id=>send(x.build('start','executor',{},id))));
  const win=replies.filter(r=>r.status==='OK'),loss=replies.filter(r=>r.status==='ERROR');
  assert.equal(win.length,1,JSON.stringify(replies));
  assert.equal(loss[0].error.code,'CONFLICT');
  assert.equal(x.status(win[0].id).stage.reserved.length,1);
  x.go('fail','executor',{},win[0].id);
  assert.equal(x.status(win[0].id).lease,null);
  assert.equal(x.go('start','executor',{},loss[0].id).phase,'RUNNING');
  x.go('pause','executor',{},loss[0].id);
  assert.equal(x.status(loss[0].id).stage.phase,'PAUSED');
});

