import {send} from './test.mjs';
import assert from 'node:assert/strict';
const model={host:'AGY',name:'Demo',version:'1'},task='frontend';
async function ok(method,data){
  const r=await send(method,data);assert(r.ok,method+' '+r.error);return r.data;
}
const compare=()=>ok('model.compare',{models:[model,{...model,version:'2'}],task});
await ok('reference.record',{model,task,value:2,date:'2026-01-02',source:'Arena-WebDev-Frontend',synthetic:true});
assert.equal((await compare())[0].personal.stars,null);
for(const [i,stars] of [5,4,5].entries())await ok('feedback.record',{model,task,stars,outcome:'task'+i,revision:0});
const c=await compare();assert.equal(c[0].personal.stars,4.67);assert.equal(c[1].personal.stars,null);
assert.equal((await send('feedback.record',{model,task,stars:1,outcome:'task0',revision:0})).error,'STALE_REVISION');
await ok('feedback.revoke',{model,task,outcome:'task2',revision:1});
const a=(await compare())[0];assert.equal(a.personal.stars,4.5);assert.equal(a.public.value,2);
const code={model,task:'repair',outcome:'bug',firstPass:false,defects:1};
await ok('feedback.record',{...code,revision:0});
assert.equal((await ok('feedback.record',{...code,revision:1,defects:2})).after.samples,1);
console.log('PASS H07/08 personal cold start, rating, revoke, revision, versions, code dedup');
for(const host of ['AGY','Codex']){
 const agy=host==='AGY';
 const sessions=[{sessionId:'synthetic',lastActivity:'2026-01-03T10:00:00Z',inputTokens:agy?100:110,outputTokens:15,cacheCreationTokens:0,cacheReadTokens:agy?60:30,totalTokens:agy?180:155}];
 const {fromReport}=await import('./ccusage.mjs');
 const report={sessions:sessions.map(r=>({...r,projectPath:'not retained'})),totals:{totalTokens:sessions[0].totalTokens}};
 assert.deepEqual(fromReport(host,report),{host,sessions});
 const {review}=await ok('usage.preview',{host,sessions});
 assert.equal((await send('usage.import',{host,sessions,review:'wrong'})).error,'PREVIEW_CHANGED');
 assert.equal((await ok('usage.import',{host,sessions,review})).changed,1);
 assert.equal((await ok('usage.import',{host,sessions,review})).changed,0);
}
const stats=await ok('usage.stats',{});assert.equal(stats.total,335);assert.equal((await ok('usage.stats',{host:'AGY',price:{currency:'USD',effective:'2026-01-01',perMillion:10}})).estimate.amount,0.0018);assert.equal(stats.unclassified,5);assert.equal(stats.actualBill,null);
assert.equal((await ok('usage.stats',{host:'Codex'})).total,155);
await ok('usage.delete',{host:'AGY'});assert.equal((await ok('usage.stats',{})).total,155);
await ok('usage.delete',{host:'Codex'});assert.equal((await ok('usage.stats',{})).total,null);
console.log('PASS H09 synthetic preview, mismatch, replay, filter, AGY/Codex totals, delete, unknown');