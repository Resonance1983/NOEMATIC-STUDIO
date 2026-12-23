import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadAuthorityMatrix,loadFxRate,DEFAULT_FX_RATE} from '../scripts/authority.mjs';
import {recommendPlan,getAdvisorCacheStatus,formatPlanMarkdown,normalizeModelId,resolveProviders} from '../scripts/model-advisor.mjs';
import {readCodexLocalQuota,parseAgyUsageJson,readAntigravityCliQuota} from '../scripts/quotas.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const offlineFx=async()=>{throw Error('offline-test');};

test('authority refresh (3d / 72h default TTL) and offline cache',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2027-01-01T00:00:00.000Z');
 const first=await loadAuthorityMatrix({globalDir,nowMs,feedUrl:'fixture',fetchImpl:async()=>({ok:true,json:async()=>({models:[{id:'fixture',scores:{code:99}}]})})});
 assert.equal(first.source,'feed');
 assert.equal(first.ttlHours,72);
 const fresh=await loadAuthorityMatrix({globalDir,nowMs:nowMs+48*3600000,fetchImpl:()=>{throw Error('unexpected');}});
 assert.equal(fresh.source,'cache');assert.equal(fresh.stale,false);
 const fallback=await loadAuthorityMatrix({globalDir,nowMs:nowMs+73*3600000,feedUrl:'fixture',fetchImpl:async()=>{throw Error('offline');}});
 assert.equal(fallback.stale,true);assert.equal(fallback.data.models[0].id,'fixture');
});

test('FX rate 12h auto-probe, cache hit, user lock bypass, and offline fallback',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2027-01-01T00:00:00.000Z');
 let fxCalls=0;
 const mockFx=async()=>{fxCalls++;return {ok:true,json:async()=>({rates:{CNY:7.15}})};};
 const first=await loadFxRate({globalDir,nowMs,feedUrl:'fixture',fetchImpl:mockFx});
 assert.equal(first.source,'feed');assert.equal(first.rate,7.15);assert.equal(fxCalls,1);
 const cached=await loadFxRate({globalDir,nowMs:nowMs+6*3600000,feedUrl:'fixture',fetchImpl:mockFx});
 assert.equal(cached.source,'cache');assert.equal(cached.rate,7.15);assert.equal(fxCalls,1);
 const refreshed=await loadFxRate({globalDir,nowMs:nowMs+13*3600000,feedUrl:'fixture',fetchImpl:mockFx});
 assert.equal(refreshed.source,'feed');assert.equal(fxCalls,2);
 const locked=await loadFxRate({globalDir,nowMs:nowMs+99*3600000,lockedRate:7.0,feedUrl:'fixture',fetchImpl:()=>{throw Error('should not fetch when locked');}});
 assert.equal(locked.source,'locked');assert.equal(locked.rate,7.0);assert.equal(locked.stale,false);
 const emptyDir=temp(t);
 const fallback=await loadFxRate({globalDir:emptyDir,nowMs,feedUrl:'fixture',fetchImpl:offlineFx});
 assert.equal(fallback.source,'default');assert.equal(fallback.rate,DEFAULT_FX_RATE);
});

test('planner quota TTL and independent auditor',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');let calls=0;
 const probeQuotasImpl=()=>{calls++;return {hosts:{codex:{left5h:5,leftWeek:80}},available:true,warnings:[]};};
 const options={globalDir,nowMs,fxRate:7,probeQuotasImpl,includeFrontend:true,includeTester:true};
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
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 fs.writeFileSync(path.join(globalDir,'advisor-cache.json'),JSON.stringify({authority:{models:[null]},quotas:{fetchedAt:new Date(nowMs).toISOString(),warnings:42}}));
 const plan=await recommendPlan({globalDir,nowMs,fxRate:7,forceRefreshQuotas:true,probeQuotasImpl:()=>{throw Error('unavailable');}});
 assert.equal(plan.authorityMeta.source,'seed');assert.ok(plan.recommendations.executor.id);
 assert.equal(plan.quotaMeta.available,false);
});

test('contract preserves locked executor and blocks identical auditor',async t=>{
 const globalDir=temp(t),projectRoot=temp(t);
 const studio=path.join(projectRoot,'.agents','noematic-studio');fs.mkdirSync(studio,{recursive:true});
 const lock={mode:'external_cli',cli:'codex',model:'gpt-6.2-sol'};
 fs.writeFileSync(path.join(studio,'contract.json'),JSON.stringify({schemaVersion:1,project:'fixture',roles:{executor:lock,auditor:lock}}));
 const plan=await recommendPlan({globalDir,projectRoot,fxRate:7,nowMs:Date.parse('2026-12-23T06:00:00.000Z'),probeQuotasImpl:()=>({hosts:{},available:false})});
 assert.equal(plan.recommendations.executor.id,lock.model);
 assert.equal(plan.recommendations.executor.locked,true);
 assert.equal(plan.recommendations.auditor,null);
 assert.ok(plan.warnings.some(w=>/冲突|conflict/i.test(w)));
});

test('PAYG providers skip subscription probe, filter disabled hosts, honor budgetMode, and render live currency',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');let probeCalls=0;
 const probeQuotasImpl=()=>{probeCalls++;return {hosts:{},available:false,warnings:['codex 配额未探测','claude 配额未探测']};};
 const paygPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,currency:'CNY',lang:'zh',task:'standard',budgetMode:'saver',
  channels:{antigravity:'payg',codex:'payg',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl,
 });
 assert.equal(probeCalls,0);
 assert.equal(paygPlan.quotaMeta.skipped,true);
 assert.equal(paygPlan.warnings.some(w=>/配额未探测|quota unavailable/i.test(w)),false);
 for(const rec of Object.values(paygPlan.recommendations)){
  assert.notEqual(rec.host,'claude');
  assert.match(rec.quotaLabel,/^(?:按量计费|PAYG) · ¥/);
 }
 assert.notEqual(paygPlan.recommendations.executor.costTier,'flagship');
 const usdPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,currency:'USD',lang:'zh',task:'standard',budgetMode:'quality',
  channels:{antigravity:'payg',codex:'payg',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl,
 });
 assert.equal(usdPlan.recommendations.executor.costTier,'flagship');
 assert.match(usdPlan.recommendations.executor.quotaLabel,/^(?:按量计费|PAYG) · \$/);
 const md=formatPlanMarkdown(paygPlan,{lang:'zh'});
 assert.match(md,/实时计费\/额度状态|Live Billing \/ Quota/);
 assert.match(md,/(?:按量计费|PAYG) · ¥/);

 const mixedPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',forceRefreshQuotas:true,
  channels:{antigravity:'payg',codex:'subscription',claude:'disabled',deepseek:'payg'},
  probeQuotasImpl:()=>{probeCalls++;return {hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:['antigravity 配额未探测','claude 配额未探测']};},
 });
 assert.equal(probeCalls,1);
 assert.equal(mixedPlan.warnings.length,0);

 // CLI --set-channel writes cleanly into unified advisor.providers[]
 const env={...process.env,NOEMATIC_GLOBAL_DIR:globalDir,NOEMATIC_OFFLINE:'1'};
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--set-budget','saver','--set-channel','antigravity=payg','--set-channel','claude','disabled'],{env,encoding:'utf8'});
 const saved=JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8'));
 assert.equal(saved.advisor.budgetMode,'saver');
 assert.equal(saved.advisor.providers.find(p=>p.id==='antigravity').kind,'payg');
 assert.equal(saved.advisor.providers.find(p=>p.id==='claude').enabled,false);
});

test('display-name alias mapping, multi-relay comparison, same-model sub precedence, low-quota failover, and secret stripping',async t=>{
 const globalDir=temp(t),projectRoot=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 const models=[
  {id:'gemini-4-carbon',officialProvider:'antigravity',family:'google',scores:{code:91}},
  {id:'claude-sonnet-5-5',officialProvider:'claude',family:'anthropic',scores:{code:90}},
  {id:'gpt-6.2-sol',officialProvider:'codex',family:'openai',scores:{code:94}},
 ];
 assert.equal(normalizeModelId('Gemini Carbon (High)',models),'gemini-4-carbon');
 assert.equal(normalizeModelId('Claude Sonnet 5.5',models),'claude-sonnet-5-5');
 assert.equal(normalizeModelId('GPT-6.2 Sol (High)',models),'gpt-6.2-sol');
 assert.equal(normalizeModelId('corp/claude-sonnet-5.5',models,[{aliases:{'claude-sonnet-5-5':'corp/claude-sonnet-5.5'}}]),'claude-sonnet-5-5');

 // Contract locks Antigravity display name -> maps to gemini-4-carbon quota pool & blocks same-model auditor
 fs.mkdirSync(path.join(projectRoot,'.agents','noematic-studio'),{recursive:true});
 fs.writeFileSync(path.join(projectRoot,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:1,project:'Demo6Like',
  roles:{executor:{mode:'subagent',model:'Gemini Carbon (High)'},auditor:{mode:'subagent',model:'gemini-4-carbon'}},
 }));
 const mappedPlan=await recommendPlan({
  globalDir,projectRoot,nowMs,fxRate:7,forceRefreshQuotas:true,
  probeQuotasImpl:()=>({hosts:{antigravity:{left5h:98.7,leftWeek:58.4}},available:true,warnings:[]}),
 });
 assert.equal(mappedPlan.recommendations.executor.id,'Gemini Carbon (High)');
 assert.equal(mappedPlan.recommendations.executor.canonicalId,'gemini-4-carbon');
 assert.equal(mappedPlan.recommendations.executor.quotaLabel,'98.7/58.4%');
 assert.equal(mappedPlan.recommendations.auditor,null);
 assert.ok(mappedPlan.warnings.some(w=>/冲突|conflict/i.test(w)));

 // Multi-relay: Relay B (0.4x/0.5x) beats Relay A (1.4x) for the same model and surfaces alias ID + discounted live price
 const multiRelayPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,currency:'CNY',task:'standard',budgetMode:'saver',
  providers:[
   {id:'corp-a',name:'公司网关A',kind:'relay',enabled:true,allowModels:['claude-sonnet-5-5','gpt-6.2-sol'],multipliers:{default:1.4},aliases:{'claude-sonnet-5-5':'corpA/sonnet-5.5'}},
   {id:'cheap-b',name:'特惠中转B',kind:'relay',enabled:true,allowModels:['claude-sonnet-5-5','gpt-6.2-sol'],multipliers:{'claude-sonnet-5-5':0.4,'gpt-6.2-sol':0.5},aliases:{'gpt-6.2-sol':'b/gpt-6.2-sol'}},
  ],
  probeQuotasImpl:()=>{throw Error('should not probe without subscription providers');},
 });
 assert.equal(multiRelayPlan.recommendations.executor.relayId,'cheap-b');
 assert.equal(multiRelayPlan.recommendations.executor.displayId,'b/gpt-6.2-sol');
 assert.match(multiRelayPlan.recommendations.executor.quotaLabel,/0\.5× \(¥7\/¥35 per 1M\)/);
 assert.match(formatPlanMarkdown(multiRelayPlan),/(?:中转|Gateway):特惠中转B/);
 assert.match(formatPlanMarkdown(multiRelayPlan),/b\/gpt-6\.2-sol/);

 // Same-model usable subscription (even unprobed) beats discounted relay for the same model
 const unprobedSubVsRelay=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[
   {id:'claude',name:'Claude',kind:'subscription',enabled:true,quotaHost:'claude',allowModels:['anthropic']},
   {id:'cheap-gw',name:'特惠中转',kind:'relay',enabled:true,allowModels:['anthropic'],multiplier:0.3},
  ],
  probeQuotasImpl:()=>({hosts:{},available:false,warnings:[]}),
 });
 assert.equal(unprobedSubVsRelay.recommendations.executor.billingMode,'subscription');
 assert.equal(unprobedSubVsRelay.recommendations.executor.relayId,null);

 // Low official subscription quota (<10%) fails over cleanly to relay route
 const failoverPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[
   {id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']},
   {id:'backup-gw',name:'备用中转',kind:'relay',enabled:true,allowModels:['gpt-6.2-sol','gpt-6.3-astra'],multiplier:1.0},
  ],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:4,leftWeek:10}},available:true,warnings:[]}),
 });
 assert.equal(failoverPlan.recommendations.executor.relayId,'backup-gw');

 // CLI --upsert-provider & --upsert-relay strip any accidental secrets/URLs
 const env={...process.env,NOEMATIC_GLOBAL_DIR:globalDir,NOEMATIC_OFFLINE:'1'};
 const relayJson=JSON.stringify({id:'corp-gw',name:'公司网关',allowModels:['claude-sonnet-5-5'],multipliers:{claude:0.5},aliases:{'claude-sonnet-5-5':'corp/sonnet'},apiKey:'sk-secret-must-strip',baseUrl:'https://internal.corp/v1'});
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--upsert-relay',relayJson],{env,encoding:'utf8'});
 const guardRaw=fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8');
 assert.doesNotMatch(guardRaw,/sk-secret-must-strip|internal\.corp/);
 const savedProviders=JSON.parse(guardRaw).advisor.providers;
 const corp=savedProviders.find(p=>p.id==='corp-gw');
 assert.ok(corp);assert.equal(corp.kind,'relay');assert.equal(corp.multipliers.claude,0.5);
});

test('v2 unified providers: discount relay breakthrough, direct custom pricing, dynamic group keys, legacy channels+relays read compat, custom TTL & FX CLI',async t=>{
 const globalDir=temp(t),projectRoot=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 const noProbe=()=>({hosts:{},available:false,warnings:[]});
 const seedModels=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'defaults','authority-models.json'),'utf8')).models;
 assert.equal(seedModels.length,25);
 assert.equal('costHint' in seedModels[0],false);
 assert.equal('value' in seedModels[0].scores,false);

 // 1. Discount relay (claude-opus-5-5 @ 0.3x -> effectiveRelCost 0.60) genuinely breaks through without artificial flagship penalty
 const bargainPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',
  providers:[
   {id:'codex',name:'Codex',kind:'payg',enabled:true,allowModels:['openai'],multiplier:1},
   {id:'bargain',name:'特惠通道',kind:'relay',enabled:true,allowModels:['claude-opus-5-5'],multiplier:0.3},
  ],
  probeQuotasImpl:noProbe,
 });
 assert.equal(bargainPlan.recommendations.executor.id,'claude-opus-5-5');
 assert.equal(bargainPlan.recommendations.executor.relayId,'bargain');
 assert.ok(bargainPlan.recommendations.executor.costAdj>0);

 // 2. Direct per-model pricing override (no multiplier reverse-engineering)
 const directPricePlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,currency:'CNY',task:'standard',budgetMode:'balanced',
  providers:[
   {id:'gw-price',name:'明码网关',kind:'relay',enabled:true,allowModels:['claude-sonnet-5-5','gpt-6.2-sol'],pricing:{'claude-sonnet-5-5':{input:4,output:16,currency:'CNY'}},multiplier:1},
  ],
  probeQuotasImpl:noProbe,
 });
 const feRec=directPricePlan.recommendations.executor;
 assert.ok(feRec);
 const sonnetCandidate=directPricePlan.providers[0].pricing['claude-sonnet-5-5'];
 assert.equal(sonnetCandidate.input,4);

 // 3. Dynamic group-key isolation works even for newly added/unknown vendors (glm, kimi, qwen, hy, synthetic xai)
 for(const groupKey of ['glm','kimi','qwen','minimax','hunyuan','hy','claude','gemini']){
  assert.equal(normalizeModelId(groupKey,seedModels),null,`${groupKey} must not match a single model`);
 }
 const glmRelayPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',
  providers:[{id:'r-glm',name:'GLM中转',kind:'relay',enabled:true,allowModels:['glm'],multipliers:{glm:0.5,'GLM 5.4':2.0}}],
  probeQuotasImpl:noProbe,
 });
 assert.equal(glmRelayPlan.recommendations.executor.id,'glm-5.4');
 assert.equal(glmRelayPlan.recommendations.executor.multiplier,2.0);

 // 4. Whitelist isolation: unlisted domestic vendors never enter pool unless added to providers[]
 const relayOnly=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',
  providers:[{id:'corp',name:'公司网关',kind:'relay',enabled:true,allowModels:['claude-sonnet-5-5'],multiplier:1.4}],
  probeQuotasImpl:noProbe,
 });
 for(const rec of Object.values(relayOnly.recommendations)){
  if(!rec)continue;
  assert.equal(rec.relayId,'corp');
 }

 // 5. Legacy guard-config.json (channels + relays without providers) still resolves seamlessly
 const legacyDir=temp(t);
 fs.writeFileSync(path.join(legacyDir,'guard-config.json'),JSON.stringify({
  schemaVersion:1,
  advisor:{
   budgetMode:'saver',
   channels:{antigravity:'disabled',codex:'disabled',claude:'disabled',deepseek:'disabled'},
   relays:[{id:'old-gw',name:'老网关',enabled:true,allowModels:['gpt-6.2-sol'],multipliers:{default:0.8}}],
  },
 }));
 const legacyPlan=await recommendPlan({globalDir:legacyDir,nowMs,fxRate:7,task:'standard',probeQuotasImpl:noProbe});
 assert.equal(legacyPlan.recommendations.executor.id,'gpt-6.2-sol');
 assert.equal(legacyPlan.recommendations.executor.relayId,'old-gw');

 // 6. Subscription Plan A: >=50% gentle throttle (0.35x) vs 20-50% mid-quota early braking (0.65x + label) + leverage protection
 const subHealthy=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:[]}),
 });
 const subMid=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:35,leftWeek:80}},available:true,warnings:[]}),
 });
 assert.equal(subHealthy.recommendations.architect.id,'gpt-6.3-astra');
 assert.equal(subHealthy.recommendations.architect.quotaLabel,'80/90%');
 assert.match(subMid.recommendations.architect.quotaLabel,/35\/80%(?:（中水位节流）| \(mid-quota throttle\))/);
 assert.ok(subMid.recommendations.architect.costAdj<subHealthy.recommendations.architect.costAdj);

 // 7. closeCandidates triggers when >=3 within <=1.0 and is suppressed on locked roles
 const paygStd=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',includeFrontend:true,includeTester:true,
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.equal(paygStd.recommendations.architect.costTier,'flagship');
 assert.equal(paygStd.recommendations.auditor.costTier,'flagship');
 assert.equal(paygStd.recommendations.executor.costTier,'balanced');
 assert.equal(paygStd.recommendations.frontend.costTier,'balanced');
 assert.ok(Array.isArray(paygStd.closeCandidates.architect)&&paygStd.closeCandidates.architect.length>=3);
 assert.match(formatPlanMarkdown(paygStd),/候选实测算分表|Close Candidates/);
 fs.mkdirSync(path.join(projectRoot,'.agents','noematic-studio'),{recursive:true});
 fs.writeFileSync(path.join(projectRoot,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:1,project:'LockCloseCheck',roles:{architect:{mode:'subagent',model:'gpt-6.3-astra'}},
 }));
 const lockedArch=await recommendPlan({
  globalDir,projectRoot,nowMs,fxRate:7,task:'standard',budgetMode:'balanced',
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.equal(lockedArch.closeCandidates.architect,undefined);

 // 8. Seed auto-upgrade over stale older cached authority snapshot
 const upgradeDir=temp(t);
 fs.writeFileSync(path.join(upgradeDir,'advisor-cache.json'),JSON.stringify({
  schemaVersion:1,
  authority:{schemaVersion:1,updatedAt:'2026-12-21T00:00:00.000Z',models:[{id:'old-only',scores:{code:50}}]},
 }));
 const upgraded=await loadAuthorityMatrix({globalDir:upgradeDir,nowMs});
 assert.equal(upgraded.source,'seed');
 assert.equal(upgraded.data.models.length,25);

 // 9. Flexible --roles subset + CLI --set-ttl / --set-currency / --set-fx-rate / --upsert-provider-file / unknown flag rejection
 const leanPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'light',roles:['manager','executor','bogusRole'],
  channels:{antigravity:'payg',codex:'payg',claude:'payg',deepseek:'payg'},
  probeQuotasImpl:noProbe,
 });
 assert.deepEqual(Object.keys(leanPlan.recommendations).sort(),['executor','manager']);
 assert.ok(leanPlan.warnings.some(w=>w.includes('bogusrole')));

 const cliDir=temp(t);
 const cliEnv={...process.env,NOEMATIC_GLOBAL_DIR:cliDir,NOEMATIC_OFFLINE:'1'};
 const provFile=path.join(cliDir,'prov.json');
 fs.writeFileSync(provFile,JSON.stringify({id:'r1',name:'网关1',kind:'relay',allowModels:['gpt-6.2-sol'],multiplier:0.8,apiKey:'sk-drop-me'}));
 const listOut=JSON.parse(execFileSync(process.execPath,[
  path.join(REPO_ROOT,'scripts','context-guard.mjs'),
  '--upsert-provider-file',provFile,
  '--set-budget','saver',
  '--set-currency','USD',
  '--set-fx-rate','7.05',
  '--set-ttl','authority=24h',
  '--set-ttl','fx=6h',
  '--set-ttl','quota=15m',
  '--list-providers',
 ],{env:cliEnv,encoding:'utf8'}));
 assert.ok(listOut.some(p=>p.id==='r1'));
 const persistedRaw=fs.readFileSync(path.join(cliDir,'guard-config.json'),'utf8');
 assert.doesNotMatch(persistedRaw,/sk-drop-me/);
 const persisted=JSON.parse(persistedRaw);
 assert.equal(persisted.advisor.budgetMode,'saver');
 assert.equal(persisted.advisor.display.currency,'USD');
 assert.equal(persisted.advisor.display.fxRate,7.05);
 assert.equal(persisted.advisor.authorityTtlHours,24);
 assert.equal(persisted.advisor.fxTtlHours,6);
 assert.equal(persisted.advisor.quotaTtlMinutes,15);
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--set-fx-rate','auto','--toggle-provider','r1','off','--status'],{env:cliEnv,encoding:'utf8'});
 const afterToggle=JSON.parse(fs.readFileSync(path.join(cliDir,'guard-config.json'),'utf8'));
 assert.equal(afterToggle.advisor.display.fxRate,null);
 assert.equal(afterToggle.advisor.providers.find(p=>p.id==='r1').enabled,false);
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--remove-provider','r1','--status'],{env:cliEnv,encoding:'utf8'});
 assert.equal(JSON.parse(fs.readFileSync(path.join(cliDir,'guard-config.json'),'utf8')).advisor.providers.some(p=>p.id==='r1'),false);
 assert.throws(()=>execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','context-guard.mjs'),'--unknown-flag-xyz'],{env:cliEnv,stdio:'pipe'}));
 const cliJson=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','model-advisor.mjs'),'recommend','--task','light','--roles','manager,executor','--json'],{env:cliEnv,encoding:'utf8'}));
 assert.deepEqual(Object.keys(cliJson.recommendations).sort(),['executor','manager']);
});

test('Stage 2: agy usage JSON parser skips disabled 5h bucket, penalizes 0% weekly Claude, surfaces data freshness & >90d stale seed warning',async t=>{
 const globalDir=temp(t);
 const sampleAgyJson=JSON.stringify({
  status:'SUCCESS',
  command:{name:'usage',data:{groups:[
   {name:'Gemini Models',buckets:[
    {id:'gemini-weekly',window:'weekly',remaining_fraction:0.44436,reset_time:'2026-12-27T01:08:05Z'},
    {id:'gemini-5h',window:'5h',remaining_fraction:0.93800,reset_time:'2026-12-23T15:32:49Z'},
   ]},
   {name:'Claude and GPT models',buckets:[
    {id:'3p-weekly',window:'weekly',remaining_fraction:0,reset_time:'2026-12-23T16:06:03Z'},
    {id:'3p-5h',window:'5h',disabled:true,remaining_fraction:1},
   ]},
  ]}},
 });
 const parsed=parseAgyUsageJson(sampleAgyJson,'2026-12-23T13:30:00.000Z');
 assert.equal(parsed.antigravity.left5h,93.8);
 assert.equal(parsed.antigravity.leftWeek,44.4);
 assert.equal(parsed.antigravityClaude.left5h,null);
 assert.equal(parsed.antigravityClaude.leftWeek,0);

 // Missing agy CLI falls back silently without throwing
 const missingAgy=readAntigravityCliQuota({
  agyBin:'nonexistent-agy-cli-bin-xyz',
  execFileSyncImpl:()=>{const e=new Error('ENOENT');e.code='ENOENT';throw e;},
 });
 assert.equal(missingAgy.installed,false);
 assert.equal(missingAgy.antigravity,null);

 // 0% weekly Claude triggers -18 penalty so Auditor routes away from exhausted Claude
 const plan=await recommendPlan({
  globalDir,nowMs:Date.parse('2026-12-23T13:30:00.000Z'),fxRate:7,task:'standard',roles:['manager','executor','auditor'],forceRefreshQuotas:true,
  probeQuotasImpl:()=>({
   hosts:{codex:{left5h:85,leftWeek:75},antigravity:parsed.antigravity,'antigravity-claude':parsed.antigravityClaude,claude:null},
   agyCliInstalled:true,available:true,warnings:[],
  }),
 });
 assert.notEqual(plan.recommendations.auditor.family,'anthropic');
 const md=formatPlanMarkdown(plan);
 assert.match(md,/^> (?:数据状态：权威分|Data Status: authority) seed /);
 assert.match(md,/antigravity 93\.8\/44\.4%/);
 assert.match(md,/antigravity-claude 0%/);

 // >90d stale seed emits explicit warning and exposes authority.source / seedAgeDays
 const staleNow=Date.parse('2027-04-15T00:00:00.000Z');
 const status=getAdvisorCacheStatus({globalDir,nowMs:staleNow});
 assert.equal(status.authority.source,'seed');
 assert.ok(status.authority.seedAgeDays>90);
 const stalePlan=await recommendPlan({
  globalDir,nowMs:staleNow,fxRate:7,task:'light',roles:['manager'],
  fetchAuthorityImpl:offlineFx,
  probeQuotasImpl:()=>({hosts:{},agyCliInstalled:false,available:false,warnings:[]}),
 });
 assert.ok(stalePlan.authorityMeta.seedAgeDays>90);
 assert.ok(stalePlan.warnings.some(w=>w.includes('defaults/authority-models.json')));
 assert.match(formatPlanMarkdown(stalePlan),/需 agy CLI|Needs agy CLI/);

 // Audit P1-2 regressions: legacy applyChannels syncs antigravity-claude cleanly in all directions
 const disAgy=resolveProviders({overrideChannels:{antigravity:'disabled',codex:'payg'}});
 assert.equal(disAgy.find(p=>p.id==='antigravity').enabled,false);
 assert.equal(disAgy.find(p=>p.id==='antigravity-claude').enabled,false);
 const paygAgy=resolveProviders({overrideChannels:{antigravity:'payg'}});
 assert.equal(paygAgy.find(p=>p.id==='antigravity').kind,'payg');
 assert.equal(paygAgy.find(p=>p.id==='antigravity-claude').enabled,false);
 const subClaude=resolveProviders({overrideChannels:{claude:'subscription'}});
 assert.equal(subClaude.find(p=>p.id==='claude').enabled,true);
 assert.equal(subClaude.find(p=>p.id==='antigravity-claude').enabled,true);
});
