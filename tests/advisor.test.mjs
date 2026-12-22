import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadAuthorityMatrix} from '../scripts/authority.mjs';
import {recommendPlan,getAdvisorCacheStatus,formatPlanMarkdown} from '../scripts/model-advisor.mjs';
import {readCodexLocalQuota,readAntigravityLocalQuotas} from '../scripts/quotas.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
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
test('PAYG channels skip subscription probe, filter disabled hosts, and honor budgetMode',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-22');let probeCalls=0;
 const probeQuotasImpl=()=>{probeCalls++;return {hosts:{},available:false,warnings:['codex 配额未探测','claude 配额未探测']};};
 // All PAYG + disabled: subscription probe should not even run, and disabled hosts excluded
 const paygPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'saver',
  channels:{antigravity:'payg',codex:'payg',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl,
 });
 assert.equal(probeCalls,0);
 assert.equal(paygPlan.quotaMeta.skipped,true);
 assert.equal(paygPlan.warnings.some(w=>w.includes('配额未探测')),false);
 for(const rec of Object.values(paygPlan.recommendations)){
  assert.notEqual(rec.host,'claude');
  assert.match(rec.quotaLabel,/^按量计费/);
 }
 // In saver mode on light/standard task, executor should prefer balanced/economy over expensive flagship
 assert.notEqual(paygPlan.recommendations.executor.costTier,'flagship');
 const md=formatPlanMarkdown(paygPlan);
 assert.match(md,/计费\/额度状态/);
 assert.match(md,/按量计费 · /);
 // In quality mode on standard task, flagship wins
 const qualityPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'quality',
  channels:{antigravity:'payg',codex:'payg',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl,
 });
 assert.equal(qualityPlan.recommendations.executor.costTier,'flagship');
 // Mixed subscription + PAYG suppresses warnings for PAYG/disabled hosts while keeping subscription host probe
 const mixedPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',forceRefreshQuotas:true,
  channels:{antigravity:'payg',codex:'subscription',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl:()=>{probeCalls++;return {hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:['antigravity 配额未探测','claude 配额未探测']};},
 });
 assert.equal(probeCalls,1);
 assert.equal(mixedPlan.warnings.length,0);
 // context-guard CLI persists --set-budget and --set-channel into isolated guard-config.json
 const env={...process.env,NOEMATIC_GLOBAL_DIR:globalDir};
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--set-budget','saver','--set-channel','antigravity=payg','--set-channel','claude','disabled'],{env,encoding:'utf8'});
 const saved=JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8'));
 assert.equal(saved.advisor.budgetMode,'saver');
 assert.equal(saved.advisor.channels.antigravity,'payg');
 assert.equal(saved.advisor.channels.claude,'disabled');
});

