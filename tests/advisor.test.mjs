import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadAuthorityMatrix} from '../scripts/authority.mjs';
import {recommendPlan,getAdvisorCacheStatus} from '../scripts/model-advisor.mjs';
import {readCodexLocalQuota,readAntigravityLocalQuotas} from '../scripts/quotas.mjs';
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
test('authority refresh and offline cache',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2027-01-01');
 const first=await loadAuthorityMatrix({globalDir,nowMs,feedUrl:'fixture',fetchImpl:async()=>({ok:true,json:async()=>({models:[{id:'fixture',scores:{code:99}}]})})});
 assert.equal(first.source,'feed');
 const second=await loadAuthorityMatrix({globalDir,nowMs,fetchImpl:()=>{throw Error('unexpected');}});
 assert.equal(second.source,'cache');assert.equal(second.stale,false);
 const fallback=await loadAuthorityMatrix({globalDir,nowMs:nowMs+8*86400000,feedUrl:'fixture',fetchImpl:async()=>{throw Error('offline');}});
 assert.equal(fallback.stale,true);assert.equal(fallback.data.models[0].id,'fixture');
});
test('planner quota TTL and independent auditor',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-22');let calls=0;
 const probeQuotasImpl=()=>{calls++;return {hosts:{codex:{left5h:5,leftWeek:80}},available:true,warnings:[]};};
 const options={globalDir,nowMs,probeQuotasImpl,includeFrontend:true,includeTester:true};
 const result=await recommendPlan(options);
 assert.notEqual(result.recommendations.executor.id,result.recommendations.auditor.id);
 assert.equal(Object.keys(result.recommendations).length,6);
 await recommendPlan(options);assert.equal(calls,1);
 assert.equal(getAdvisorCacheStatus(options).quotas.stale,false);
 await recommendPlan({...options,forceRefreshQuotas:true});assert.equal(calls,2);
});
test('quota probes extract numeric fields only',t=>{
 const dir=temp(t);
 fs.writeFileSync(path.join(dir,'a.jsonl'),JSON.stringify({payload:{rate_limits:{primary:{used_percent:25,resets_at:1800000000},secondary:{used_percent:20},plan_type:'plus'},text:'private'}}));
 const q=readCodexLocalQuota({sessionsDir:dir});assert.equal(q.left5h,75);assert.equal(q.leftWeek,80);assert.equal(q.host,'codex');assert.ok(!JSON.stringify(q).includes('private'));
 const script=path.join(dir,'status.mjs');fs.writeFileSync(script,'console.log(JSON.stringify({quotas:[{label:"Gemini",fiveHourPercent:70},{label:"Claude",weeklyPercent:50}]}))');
 const pools=readAntigravityLocalQuotas({statusScript:script});assert.equal(pools.antigravity.left5h,70);assert.equal(pools.claude.leftWeek,50);
});
test('malformed cache falls back to seed and quota failure is nonblocking',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-22');
 fs.writeFileSync(path.join(globalDir,'advisor-cache.json'),JSON.stringify({authority:{models:[null]},quotas:{fetchedAt:new Date(nowMs).toISOString(),warnings:42}}));
 const plan=await recommendPlan({globalDir,nowMs,forceRefreshQuotas:true,probeQuotasImpl:()=>{throw Error('unavailable');}});
 assert.equal(plan.authorityMeta.source,'seed');assert.ok(plan.recommendations.executor.id);
 assert.equal(plan.quotaMeta.available,false);
});
test('legacy contract preserves locked executor and blocks identical auditor',async t=>{
 const globalDir=temp(t),projectRoot=temp(t);
 const studio=path.join(projectRoot,'.agents','agy-studio');fs.mkdirSync(studio,{recursive:true});
 const lock={mode:'external_cli',cli:'codex',model:'gpt-6.2-sol'};
 fs.writeFileSync(path.join(studio,'contract.json'),JSON.stringify({schemaVersion:1,project:'fixture',roles:{executor:lock,auditor:lock}}));
 const plan=await recommendPlan({globalDir,projectRoot,nowMs:Date.parse('2026-12-22'),probeQuotasImpl:()=>({hosts:{},available:false})});
 assert.equal(plan.recommendations.executor.id,lock.model);
 assert.equal(plan.recommendations.executor.locked,true);
 assert.equal(plan.recommendations.auditor,null);
 assert.ok(plan.warnings.some(w=>w.includes('冲突')));
});

