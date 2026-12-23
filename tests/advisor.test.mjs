import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadAuthorityMatrix} from '../scripts/authority.mjs';
import {recommendPlan,getAdvisorCacheStatus,formatPlanMarkdown,normalizeModelId} from '../scripts/model-advisor.mjs';
import {readCodexLocalQuota} from '../scripts/quotas.mjs';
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
});
test('malformed cache falls back to seed and quota failure is nonblocking',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-22');
 fs.writeFileSync(path.join(globalDir,'advisor-cache.json'),JSON.stringify({authority:{models:[null]},quotas:{fetchedAt:new Date(nowMs).toISOString(),warnings:42}}));
 const plan=await recommendPlan({globalDir,nowMs,forceRefreshQuotas:true,probeQuotasImpl:()=>{throw Error('unavailable');}});
 assert.equal(plan.authorityMeta.source,'seed');assert.ok(plan.recommendations.executor.id);
 assert.equal(plan.quotaMeta.available,false);
});
test('contract preserves locked executor and blocks identical auditor',async t=>{
 const globalDir=temp(t),projectRoot=temp(t);
 const studio=path.join(projectRoot,'.agents','noematic-studio');fs.mkdirSync(studio,{recursive:true});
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
test('display-name alias mapping, multi-relay comparison, low-quota failover, and secret stripping',async t=>{
 const globalDir=temp(t),projectRoot=temp(t),nowMs=Date.parse('2026-12-22');
 const models=[
  {id:'gemini-4-carbon',host:'antigravity',family:'google',costTier:'flagship',scores:{code:91}},
  {id:'claude-sonnet-5-5',host:'claude',family:'anthropic',costTier:'balanced',scores:{code:90}},
  {id:'gpt-6.2-sol',host:'codex',family:'openai',costTier:'balanced',scores:{code:94}},
 ];
 assert.equal(normalizeModelId('Gemini Carbon (High)',models),'gemini-4-carbon');
 assert.equal(normalizeModelId('Claude Sonnet 5.5',models),'claude-sonnet-5-5');
 assert.equal(normalizeModelId('GPT-6.2 Sol (High)',models),'gpt-6.2-sol');
 assert.equal(normalizeModelId('corp/claude-sonnet-5.5',models,[{aliases:{'claude-sonnet-5-5':'corp/claude-sonnet-5.5'}}]),'claude-sonnet-5-5');

 // Contract locks Antigravity display name "Gemini Carbon (High)" -> maps to gemini-4-carbon quota pool & blocks same-model auditor
 fs.mkdirSync(path.join(projectRoot,'.agents','noematic-studio'),{recursive:true});
 fs.writeFileSync(path.join(projectRoot,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:1,project:'Demo6Like',
  roles:{executor:{mode:'subagent',model:'Gemini Carbon (High)'},auditor:{mode:'subagent',model:'gemini-4-carbon'}},
 }));
 const mappedPlan=await recommendPlan({
  globalDir,projectRoot,nowMs,forceRefreshQuotas:true,
  probeQuotasImpl:()=>({hosts:{antigravity:{left5h:98.7,leftWeek:58.4}},available:true,warnings:[]}),
 });
 assert.equal(mappedPlan.recommendations.executor.id,'Gemini Carbon (High)');
 assert.equal(mappedPlan.recommendations.executor.canonicalId,'gemini-4-carbon');
 assert.equal(mappedPlan.recommendations.executor.quotaLabel,'98.7/58.4%');
 assert.equal(mappedPlan.recommendations.auditor,null);
 assert.ok(mappedPlan.warnings.some(w=>w.includes('冲突')));

 // Multi-relay: Relay B (0.4x) beats Relay A (1.4x) for the same model and surfaces alias ID
 const multiRelayPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'saver',
  channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
  relays:[
   {id:'corp-a',name:'公司网关A',enabled:true,allowModels:['claude-sonnet-5-5','gpt-6.2-sol'],multipliers:{default:1.4},aliases:{'claude-sonnet-5-5':'corpA/sonnet-5.5'}},
   {id:'cheap-b',name:'特惠中转B',enabled:true,allowModels:['claude-sonnet-5-5','gpt-6.2-sol'],multipliers:{'claude-sonnet-5-5':0.4,'gpt-6.2-sol':0.5},aliases:{'gpt-6.2-sol':'b/gpt-6.2-sol'}},
  ],
  probeQuotasImpl:()=>{throw Error('should not probe when all official channels disabled');},
 });
 assert.equal(multiRelayPlan.recommendations.executor.relayId,'cheap-b');
 assert.equal(multiRelayPlan.recommendations.executor.displayId,'b/gpt-6.2-sol');
 assert.match(formatPlanMarkdown(multiRelayPlan),/中转:特惠中转B/);
 assert.match(formatPlanMarkdown(multiRelayPlan),/b\/gpt-6\.2-sol/);

 // Low official subscription quota (<10%) fails over cleanly to relay route
 const failoverPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  channels:{antigravity:'disabled',codex:'subscription',claude:'disabled',deepseek:'disabled'},
  relays:[{id:'backup-gw',name:'备用中转',enabled:true,allowModels:['gpt-6.2-sol','gpt-6.3-astra'],multipliers:{default:1.0}}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:4,leftWeek:10}},available:true,warnings:[]}),
 });
 assert.equal(failoverPlan.recommendations.executor.relayId,'backup-gw');

 // CLI --upsert-relay persists clean config and strips any accidental secrets/URLs
 const env={...process.env,NOEMATIC_GLOBAL_DIR:globalDir};
 const relayJson=JSON.stringify({id:'corp-gw',name:'公司网关',allowModels:['claude-sonnet-5-5'],multipliers:{claude:0.5},aliases:{'claude-sonnet-5-5':'corp/sonnet'},apiKey:'sk-secret-must-strip',baseUrl:'https://internal.corp/v1'});
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--upsert-relay',relayJson],{env,encoding:'utf8'});
 const guardRaw=fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8');
 assert.doesNotMatch(guardRaw,/sk-secret-must-strip|internal\.corp/);
 const savedRelays=JSON.parse(guardRaw).advisor.relays;
 assert.equal(savedRelays.length,1);
 assert.equal(savedRelays[0].id,'corp-gw');
 assert.equal(savedRelays[0].multipliers.claude,0.5);
});
test('Round 1 audit P1 regressions: group key multiplier isolation, healthy subscription precedence, combined context-guard flags, unknown flag rejection, disabled lock label',async t=>{
 const globalDir=temp(t),projectRoot=temp(t),nowMs=Date.parse('2026-12-22');
 const models=[
  {id:'claude-opus-5-5',host:'claude',family:'anthropic',costTier:'flagship',scores:{code:92}},
  {id:'claude-sonnet-5-5',host:'claude',family:'anthropic',costTier:'balanced',scores:{code:90}},
  {id:'gemini-4-neon',host:'antigravity',family:'google',costTier:'flagship',scores:{code:89}},
  {id:'gemini-4-carbon',host:'antigravity',family:'google',costTier:'flagship',scores:{code:91}},
 ];
 // P1-1: group/brand keys ("claude", "gemini") must NOT match a single model via startsWith
 assert.equal(normalizeModelId('claude',models),null);
 assert.equal(normalizeModelId('gemini',models),null);
 assert.equal(normalizeModelId('claude-opus-5-5-20261201',models),'claude-opus-5-5');
 // P1-1: model-specific multiplier (2.0) must override channel/family key ("claude": 0.5) regardless of key order
 const claudeMultPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',
  channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
  relays:[{
   id:'corp-claude',name:'混合倍率',enabled:true,
   allowModels:['claude'],
   multipliers:{claude:0.5,'Claude Opus 5.5':2.0},
  }],
  probeQuotasImpl:()=>{throw Error('unexpected probe');},
 });
 assert.equal(claudeMultPlan.recommendations.executor.id,'claude-sonnet-5-5');
 assert.equal(claudeMultPlan.recommendations.executor.multiplier,0.5);
 // P1-1: "gemini" brand token allows ALL gemini models (not just first gemini-4-neon) and applies 0.4x
 const geminiMultPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'saver',
  channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
  relays:[{
   id:'corp-gemini',name:'Gemini中转',enabled:true,
   allowModels:['gemini'],
   multipliers:{gemini:0.4},
  }],
  probeQuotasImpl:()=>{throw Error('unexpected probe');},
 });
 assert.equal(geminiMultPlan.recommendations.executor.id,'gemini-helium');
 assert.equal(geminiMultPlan.recommendations.executor.multiplier,0.4);

 // P1-2: healthy official subscription (90/90%) must beat discounted backup relay (0.4x) for the same model
 const healthySubPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'saver',forceRefreshQuotas:true,
  channels:{antigravity:'disabled',codex:'subscription',claude:'disabled',deepseek:'disabled'},
  relays:[{id:'cheap-gw',name:'特惠中转',enabled:true,allowModels:['gpt-6.2-sol','gpt-6.3-astra'],multipliers:{default:0.4}}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:90,leftWeek:90}},available:true,warnings:[]}),
 });
 assert.equal(healthySubPlan.recommendations.executor.billingMode,'subscription');
 assert.equal(healthySubPlan.recommendations.executor.relayId,null);

 // P2-1: disabled channel locked model shows explicit disabled label
 fs.mkdirSync(path.join(projectRoot,'.agents','noematic-studio'),{recursive:true});
 fs.writeFileSync(path.join(projectRoot,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:1,project:'DisabledLock',roles:{executor:{mode:'external_cli',cli:'claude',model:'claude-sonnet-5-5'}},
 }));
 const disPlan=await recommendPlan({
  globalDir,projectRoot,nowMs,
  channels:{antigravity:'payg',codex:'payg',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl:()=>{throw Error('unexpected probe');},
 });
 assert.equal(disPlan.recommendations.executor.quotaLabel,'渠道已禁用（契约保留）');

 // P1-4: combined write + query flags persist to disk AND unknown flag exits non-zero
 const env={...process.env,NOEMATIC_GLOBAL_DIR:globalDir};
 const relayFile=path.join(globalDir,'relay.json');
 fs.writeFileSync(relayFile,JSON.stringify({id:'r1',name:'网关1',multipliers:{default:0.8}}));
 const listOut=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--upsert-relay-file',relayFile,'--set-budget','saver','--list-relays'],{env,encoding:'utf8'}));
 assert.equal(listOut.length,1);
 const persisted=JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8'));
 assert.equal(persisted.advisor.budgetMode,'saver');
 assert.equal(persisted.advisor.relays[0].id,'r1');
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--toggle-relay','r1','off','--status'],{env,encoding:'utf8'});
 assert.equal(JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8')).advisor.relays[0].enabled,false);
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--remove-relay','r1','--status'],{env,encoding:'utf8'});
 assert.equal(JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8')).advisor.relays.length,0);
 assert.throws(()=>execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--unknown-flag-xyz'],{env,stdio:'pipe'}));
});
test('advisor upgrade: leverage stratification, Subscription Plan A, closeCandidates, P1 domestic/glm isolation, seed auto-upgrade, and --roles composition',async t=>{
 const globalDir=temp(t),projectRoot=temp(t),nowMs=Date.parse('2026-12-23T04:00:00.000Z');
 const noProbe=()=>({hosts:{},available:false,warnings:[]});
 const seedModels=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'defaults','authority-models.json'),'utf8')).models;
 assert.equal(seedModels.length,25);

 // 1. PAYG balanced/standard: leverage roles (architect/auditor) keep flagship, workhorse roles drop to balanced
 const paygStd=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',includeFrontend:true,includeTester:true,
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.equal(paygStd.recommendations.architect.costTier,'flagship');
 assert.equal(paygStd.recommendations.auditor.costTier,'flagship');
 assert.equal(paygStd.recommendations.executor.costTier,'balanced');
 assert.equal(paygStd.recommendations.manager.costTier,'balanced');
 assert.equal(paygStd.recommendations.frontend.costTier,'balanced');
 assert.equal(paygStd.recommendations.tester.costTier,'balanced');
 // closeCandidates triggers for manager (>=3 within <=1.0) and omits roles with <3 close candidates
 assert.ok(Array.isArray(paygStd.closeCandidates.manager)&&paygStd.closeCandidates.manager.length>=3);
 assert.equal(paygStd.closeCandidates.architect,undefined);
 assert.match(paygStd.closeCandidates.manager[0].costHint,/^按量计费 · ¥/);
 const paygMd=formatPlanMarkdown(paygStd);
 assert.match(paygMd,/候选实测算分表/);

 // Locked role must NOT emit closeCandidates even if candidates are close
 fs.mkdirSync(path.join(projectRoot,'.agents','noematic-studio'),{recursive:true});
 fs.writeFileSync(path.join(projectRoot,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:1,project:'LockCloseCheck',roles:{manager:{mode:'subagent',model:'gemini-helium'}},
 }));
 const lockedMgrPlan=await recommendPlan({
  globalDir,projectRoot,nowMs,task:'standard',budgetMode:'balanced',
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.equal(lockedMgrPlan.closeCandidates.manager,undefined);

 // 2. Subscription Plan A: >=50% gentle throttle (0.35x) vs 20-50% mid-quota early braking (0.65x + label)
 const subHealthy=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  channels:{antigravity:'disabled',codex:'subscription',claude:'disabled',deepseek:'disabled'},
  probeQuotasImpl:()=>({hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:[]}),
 });
 const subMid=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  channels:{antigravity:'disabled',codex:'subscription',claude:'disabled',deepseek:'disabled'},
  probeQuotasImpl:()=>({hosts:{codex:{left5h:35,leftWeek:80}},available:true,warnings:[]}),
 });
 assert.equal(subHealthy.recommendations.architect.id,'gpt-6.3-astra');
 assert.equal(subHealthy.recommendations.architect.quotaLabel,'80/90%');
 assert.match(subMid.recommendations.architect.quotaLabel,/35\/80%（中水位节流）/);
 assert.ok(subMid.recommendations.architect.tierPenalty>subHealthy.recommendations.architect.tierPenalty);
 // Subscription saver/heavy still protects leverage flagship (zero tierPenalty)
 const subSaverHeavy=await recommendPlan({
  globalDir,nowMs,task:'heavy',budgetMode:'saver',forceRefreshQuotas:true,
  channels:{antigravity:'disabled',codex:'subscription',claude:'disabled',deepseek:'disabled'},
  probeQuotasImpl:()=>({hosts:{codex:{left5h:35,leftWeek:80}},available:true,warnings:[]}),
 });
 assert.equal(subSaverHeavy.recommendations.architect.id,'gpt-6.3-astra');
 assert.equal(subSaverHeavy.recommendations.architect.tierPenalty,0);

 // 3. P1-1: 5 domestic hosts disabled by default (never leak into relay-only setups), visible once enabled
 const relayOnly=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',
  channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
  relays:[{id:'corp',name:'公司网关',enabled:true,allowModels:['claude-sonnet-5-5'],multipliers:{default:1.4}}],
  probeQuotasImpl:()=>{throw Error('unexpected probe');},
 });
 for(const rec of Object.values(relayOnly.recommendations)){
  if(!rec)continue;
  assert.equal(rec.relayId,'corp');
 }
 const defaultStatus=getAdvisorCacheStatus({globalDir,nowMs});
 assert.equal(defaultStatus.channels.kimi,'disabled');
 assert.doesNotMatch(defaultStatus.quotas.summary,/kimi:/);
 const kimiEnabledStatus=getAdvisorCacheStatus({globalDir,nowMs,channels:{kimi:'payg'}});
 assert.match(kimiEnabledStatus.quotas.summary,/kimi: 按量计费/);

 // 4. P1-2: GROUP_KEYS / FAMILY_ALIASES isolate new domestic vendors (glm must not match glm-5.4)
 for(const groupKey of ['glm','kimi','qwen','minimax','hunyuan','hy']){
  assert.equal(normalizeModelId(groupKey,seedModels),null,`${groupKey} should not match a single model`);
 }
 const glmRelayPlan=await recommendPlan({
  globalDir,nowMs,task:'standard',budgetMode:'balanced',
  channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
  relays:[{id:'r-glm',name:'GLM中转',enabled:true,allowModels:['glm'],multipliers:{glm:0.5,'GLM 5.4':2.0}}],
  probeQuotasImpl:()=>{throw Error('unexpected probe');},
 });
 assert.equal(glmRelayPlan.recommendations.executor.id,'glm-5.4');
 assert.equal(glmRelayPlan.recommendations.executor.multiplier,2.0);

 // 5. P2-2: newer bundled seed automatically supersedes older cached snapshot, while newer feed cache stays intact
 const upgradeDir=temp(t);
 fs.writeFileSync(path.join(upgradeDir,'advisor-cache.json'),JSON.stringify({
  schemaVersion:1,
  authority:{schemaVersion:1,updatedAt:'2026-12-21T00:00:00.000Z',models:[{id:'old-only',scores:{code:50}}]},
 }));
 const upgraded=await loadAuthorityMatrix({globalDir:upgradeDir,nowMs});
 assert.equal(upgraded.source,'seed');
 assert.equal(upgraded.data.models.length,25);

 // 6. Direction A: flexible --roles subset without forcing fixed 4 roles
 const leanPlan=await recommendPlan({
  globalDir,nowMs,task:'light',roles:['manager','executor','bogusRole'],
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.deepEqual(Object.keys(leanPlan.recommendations).sort(),['executor','manager']);
 assert.ok(leanPlan.warnings.some(w=>w.includes('bogusrole')));
 const cliEnv={...process.env,NOEMATIC_GLOBAL_DIR:globalDir};
 const cliJson=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','model-advisor.mjs'),'recommend','--task','light','--roles','manager,executor','--json'],{env:cliEnv,encoding:'utf8'}));
 assert.deepEqual(Object.keys(cliJson.recommendations).sort(),['executor','manager']);
});

