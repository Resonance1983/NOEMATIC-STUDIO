import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseEvent,readBatch,fileKey,atEnd} from '../adapters/agy.mjs';
import {reduceFacts} from '../core/usage.mjs';
import {contentHash} from '../core/protocol.mjs';
import {isolated,root} from './offline.mjs';
import {meter} from './meter.mjs';

const denies=(fn,code)=>assert.throws(fn,e=>e.studioCode===code);
const native=(step_index,extra={})=>({type:'PLANNER_RESPONSE',step_index,input_tokens:7,output_tokens:3,...extra});
const receipt=(eventKey,extra={})=>({schemaVersion:1,eventKey,semantics:'delta',usage:{input:7,output:3},totalTokens:10,...extra});
const line=row=>JSON.stringify(row)+'\n';

test('M3 R11 cumulative generation, late samples, regression, context, invalid schema and missing time',()=>{
  const feed={session:'s',account:'a',kind:'api'};
  const parse=row=>parseEvent(row,feed);
  const counter=(sequence,input,generation='one')=>parse(receipt('k',{counterId:'c',generation,sequence,
    semantics:'cumulative',usage:{input,output:0},totalTokens:input}));
  assert.equal(reduceFacts([counter(2,25),counter(1,20),counter(1,6,'two')]).total,31);
  assert.equal(reduceFacts([counter(2,1),counter(1,3)]).conflicts,2);
  assert.equal(parse(receipt('e',{semantics:'context'})).skip,'context');
  assert.equal(parse(receipt('e',{schemaVersion:3})).skip,'unknown');
  assert.equal(parse(receipt('e',{totalTokens:2})).skip,'invalid');
  assert.equal(parse(receipt('e',{usage:{input:-1,output:2}})).skip,'invalid');
  feed.since=Date.now()-86400000;
  assert.equal(parse(receipt('e')).skip,'outsideWindow');
  assert.equal(counter(3,400).skip,'outsideWindow');
  assert.equal(parse(receipt('k',{semantics:'cumulative',sequence:3,counterId:'c',generation:'one',
    observedAt:new Date().toISOString()})).skip,'noBaseline');
  assert.equal(parse(receipt('e',{observedAt:new Date().toISOString()})).total,10);
});
test('M3 R11 byte cursor, incomplete UTF-8, oversized, rotation, truncation and new-only stop',t=>{
  const {tmp}=isolated(t),file=path.join(tmp,'a.jsonl');
  const feed={kind:'agy',session:'s',account:'a',fileHash:fileKey(file),window:'all'};
  let rows=[];
  function pull(){
    rows=[];
    const r=readBatch(file,feed,e=>rows.push(e));
    feed.cursor=r.cursor;
    return r;
  }
  const bytes=Buffer.from(line(native(1,{message:'测试'})));
  fs.writeFileSync(file,bytes.subarray(0,-5));
  assert.equal(pull().partial,true);
  assert.equal(rows.length,0);
  fs.appendFileSync(file,bytes.subarray(-5));
  pull();assert.equal(rows.length,1);
  fs.writeFileSync(file,'bad\n');
  assert.equal(pull().reset,true);
  assert.equal(rows[0].skip,'malformed');
  fs.renameSync(file,file+'.old');
  fs.writeFileSync(file,'x'.repeat(600000)+'\n'+line(native(3)));
  assert.equal(pull().more,true);
  assert.equal(rows[0].skip,'oversized');
  pull();assert.equal(rows.length,1);
  feed.window='new';feed.cursor=atEnd(file);
  pull();assert.equal(rows.length,0);
  fs.writeFileSync(file,'');
  denies(pull,'STALE_DATA');
});
test('M3 R12/R20 owner consent, dedup, conflicting steps, rollback, priority, hooks, revoke and redaction',t=>{
  const x=meter(t),file=path.join(x.tmp,'a.jsonl'),other=path.join(x.tmp,'b.jsonl');
  denies(()=>x.pull('unknown',file),'AUTH_REQUIRED');
  denies(()=>x.apply('enable',{cap:100},'executor'),'AUTH_REQUIRED');
  const q=x.signed('enable',{cap:100});
  assert.equal(x.cli(q.method,q.requestId,q.data).data.version,1);
  assert.ok(x.meterTx(q).replay);
  const id=x.consent(file,{triggers:['manual','PostInvocation','SessionStart']});
  denies(()=>x.pull(id,other),'AUTH_REQUIRED');
  fs.writeFileSync(file,[native(1,{message:'SECRET',request_id:'p'}),native(2),native(2),
    native(3),native(3,{input_tokens:9}),{type:'OTHER',usage:'SECRET'}].map(line).join(''));
  x.pull(id,file,true);
  assert.equal(x.stats().unlinked.keys,0);
  assert.equal(x.stats().feeds[0].offset,undefined);
  const crash=spawnSync(process.execPath,['--input-type=module','-e',`
    import {DatabaseSync} from 'node:sqlite';
    import {usage} from './core/usage.mjs';
    const {dbFile,q,trust}=JSON.parse(process.env.SCENARIO);
    const db=new DatabaseSync(dbFile);
    db.exec('BEGIN IMMEDIATE');
    const batch=usage(db,q,null,trust);
    process.exit(batch.counts.accepted===3?73:74);
  `],{cwd:root,windowsHide:true,timeout:15000,env:{...x.env,SCENARIO:JSON.stringify({
    dbFile:path.join(x.env.STUDIO_HOME,'studio.sqlite'),trust:x.trust,
    q:{projectId:x.projectId,method:'usage.pull',data:{sourceId:id,file,trigger:'manual'}}})}});
  assert.equal(crash.status,73);
  assert.equal(x.stats().unlinked.keys,0);
  assert.equal(x.stats().feeds[0].offset,undefined);
  assert.deepEqual(x.pull(id,file).counts,{accepted:3,duplicate:1,conflict:1,unknown:1});
  assert.deepEqual(x.pull(id,file).counts,{});
  const child=x.consent(other,{kind:'api',secondary:true});
  fs.writeFileSync(other,[receipt('x',{providerRequestId:'p'}),receipt('y',{providerRequestId:'q'}),receipt('z')].map(line).join(''));
  assert.deepEqual(x.pull(child,other).counts,{replaced:1,accepted:1,unlinked:1});
  assert.equal(x.stats().unlinked.knownTokens,20);
  assert.equal(x.stats().unlinked.conflicts,1);
  assert.equal(x.stats().unlinked.qualified,3);
  fs.appendFileSync(file,line(native(4)));
  for(const hook of ['PostInvocation','SessionStart']){
    const r=x.run('agy-usage',[id,hook],{transcriptPath:file,prompt:'SECRET'});
    assert.equal(r.status,0,r.stderr);
    assert.equal(r.stdout,'');
  }
  assert.equal(x.stats().unlinked.qualified,4);
  x.apply('revoke',{sourceId:id});
  denies(()=>x.pull(id,file),'AUTH_REQUIRED');
  const bytes=fs.readFileSync(path.join(x.env.STUDIO_HOME,'studio.sqlite'));
  assert.ok(!bytes.includes('SECRET')&&!bytes.includes('a.jsonl'));
});
test('M3 signed budget gates M2, local change to review, settlement, handoff, late reconciliation',t=>{
  const x=meter(t);
  x.ready();
  x.apply('enable',{cap:1});
  denies(()=>x.go('start','executor'),'POLICY_DENIED');
  assert.equal(x.stats().runs.length,0);
  x.apply('enable',{cap:200000});
  const {run}=x.go('start','executor');
  assert.equal(x.stats().committed,x.plan.expectedTokens);
  const file=path.join(x.tmp,'proof.jsonl'),id=x.consent(file,{kind:'receipt',run});
  denies(()=>x.consent(path.join(x.tmp,'past.jsonl'),{run}),'POLICY_DENIED');
  fs.writeFileSync(file,line(receipt('a')));
  x.pull(id,file);
  const settle=()=>x.apply('settle',{run,basis:x.stats().runs[0].basis,tokens:10,evidence:contentHash('test')});
  denies(settle,'CONFLICT');
  fs.appendFileSync(x.file,'local change\n');
  x.go('finish','executor');x.review();x.go('accept');
  settle();
  assert.equal(x.stats().committed,10);
  const {snapshot}=x.apply('handoff',{planId:'one',stageVersion:x.status().stage.version});
  assert.equal(snapshot.phase,'COMPLETED');
  assert.equal(snapshot.executable,false);
  assert.equal(x.cli('usage.stats','read').data.stale,false);
  fs.appendFileSync(file,line(receipt('b')));
  x.pull(id,file);
  assert.equal(x.stats().stale,true);
  assert.equal(x.stats().runs[0].state,'reconcile');
  denies(settle,'CONFLICT');
  assert.equal(x.cli('storage.backup','save').status,'OK');
});
test('M3 failure retains hold until owner attests actual use, overage preserved',t=>{
  const x=meter(t);
  x.apply('enable',{cap:200000});
  x.ready();
  const {run}=x.go('start','executor');
  x.go('fail','executor');
  assert.equal(x.stats().runs[0].state,'reserved');
  x.apply('settle',{run,basis:x.stats().runs[0].basis,tokens:200001,evidence:contentHash('verified')});
  assert.equal(x.stats().exceeded,true);
  assert.equal(x.stats().remaining,0);
});
test('M3 cancelled stage cannot release unverified spending, explicit zero receipt required',t=>{
  const x=meter(t);
  x.apply('enable',{cap:200000});
  x.ready();
  const {run}=x.go('start','executor');
  x.go('cancel');
  const {snapshot}=x.apply('handoff',{planId:'one',stageVersion:x.status().stage.version});
  assert.deepEqual(snapshot.todo,['RECONCILE']);
  assert.equal(x.stats().committed,x.plan.expectedTokens);
  x.apply('settle',{run,basis:x.stats().runs[0].basis,tokens:0,evidence:contentHash('verified no use')});
  assert.equal(x.stats().committed,0);
  assert.equal(x.stats().stale,true);
});
