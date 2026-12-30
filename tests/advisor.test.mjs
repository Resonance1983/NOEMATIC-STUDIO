import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadAuthorityMatrix,loadFxRate,DEFAULT_FX_RATE} from '../scripts/authority.mjs';
import {recommendPlan,getAdvisorCacheStatus,formatPlanMarkdown,normalizeModelId,DEFAULT_PROVIDERS,resolveProviders,sanitizeProvider,PLAN_POOL_WEIGHTS,HOST_PLAN_SCALE} from '../scripts/model-advisor.mjs';
import {readCodexLocalQuota,parseAgyUsageJson,readAntigravityCliQuota} from '../scripts/quotas.mjs';
import {installLocal} from '../scripts/install-local.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
process.env.NOEMATIC_OFFLINE = '1';
const paygProviders = DEFAULT_PROVIDERS
  .filter(provider => provider.id !== 'antigravity-claude')
  .map(provider => ({ ...provider, kind: 'payg', enabled: true }));
const withProviderSettings = (providers, settings) => providers.map(provider => ({
  ...provider, ...settings[provider.id],
}));
const paygWithoutClaude = withProviderSettings(paygProviders, { claude: { enabled: false } });
const offlineFx=async()=>{throw Error('offline-test');};

test('force-refresh keeps authority and FX fetched concurrently in the same advisor cache', { timeout: 5000 }, async (t) => {
  const globalDir = temp(t);
  const fetchedAt = '2027-01-01T00:00:00.000Z';
  const models = [{ id: 'fixture-model', scores: { code: 99 } }];
  const fetches = new Set();
  const bothStarted = Promise.withResolvers();
  const fetchFeed = (url, body) => async (requestedUrl) => {
    assert.equal(requestedUrl, url);
    fetches.add(url);
    if (fetches.size === 2) bothStarted.resolve();
    await bothStarted.promise;
    return { ok: true, json: async () => body };
  };
  const feedUrl = 'https://example.invalid/authority';
  const fxFeedUrl = 'https://example.invalid/fx';
  const plan = await recommendPlan({
    globalDir, providers: [], nowMs: Date.parse(fetchedAt), forceRefresh: true, feedUrl, fxFeedUrl,
    fetchAuthorityImpl: fetchFeed(feedUrl, { models }),
    fetchFxImpl: fetchFeed(fxFeedUrl, { rates: { CNY: 7.18 } }),
  });
  assert.deepEqual(fetches, new Set([feedUrl, fxFeedUrl]));
  assert.equal(plan.authorityMeta.source, 'feed');
  assert.equal(plan.display.fxSource, 'feed');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(globalDir, 'advisor-cache.json'), 'utf8')), {
    schemaVersion: 2,
    authority: { models, fetchedAt },
    fx: { pair: 'USD/CNY', rate: 7.18, fetchedAt, feed: fxFeedUrl },
  });
});

test('removing every provider persists an empty array and keeps pro and flash host locks', async (t) => {
  const globalDir = temp(t);
  const projectRoot = temp(t);
  const env = { ...process.env, NOEMATIC_HOME_DIR: globalDir, NOEMATIC_GLOBAL_DIR: globalDir };
  const config = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), ...args,
  ], { cwd: projectRoot, env, encoding: 'utf8' }));
  const initial = config('--list-providers');
  assert.ok(initial.length > 0);
  assert.deepEqual(config(...initial.flatMap(({ id }) => ['--remove-provider', id]), '--list-providers'), []);
  assert.deepEqual(config('--list-providers'), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(globalDir, 'guard-config.json'), 'utf8')).advisor.providers, []);
  assert.deepEqual(resolveProviders({ overrideProviders: [], baseProviders: initial }), []);

  const studio = path.join(projectRoot, '.agents', 'noematic-studio');
  fs.mkdirSync(studio, { recursive: true });
  fs.writeFileSync(path.join(studio, 'contract.json'), JSON.stringify({
    schemaVersion: 2,
    roles: { manager: { mode: 'host', hostModel: 'pro' }, executor: { mode: 'subagent', hostModel: 'flash' } },
  }));
  for (const lang of ['en', 'zh']) {
    const plan = await recommendPlan({
      globalDir, projectRoot, lang, roles: ['manager', 'executor', 'auditor'],
      nowMs: Date.parse('2026-12-23T06:00:00Z'), fxRate: 7,
    });
    assert.deepEqual(plan.providers, []);
    assert.equal(plan.quotaMeta.skipped, true);
    for (const [role, hostModel] of [['manager', 'pro'], ['executor', 'flash']]) {
      const rec = plan.recommendations[role];
      assert.equal(rec.id, 'host/' + hostModel);
      assert.equal(rec.hostModel, hostModel);
      assert.equal(rec.host, 'host');
      assert.equal(rec.locked, true);
    }
    assert.equal(plan.recommendations.auditor, null);
    const missingProvider = /No provider configured|未配置供给/;
    assert.doesNotMatch(JSON.stringify(plan.warnings), missingProvider);
    assert.doesNotMatch(formatPlanMarkdown(plan, { lang }), missingProvider);
  }
});

test('quotas CLI reads Codex usage from NOEMATIC_HOME_DIR', (t) => {
  const homeDir = temp(t);
  const sessions = path.join(homeDir, '.codex', 'sessions', '2026', '12', '30');
  fs.mkdirSync(sessions, { recursive: true });
  const timestamp = '2026-12-30T00:00:00Z';
  fs.writeFileSync(path.join(sessions, 'fixture.jsonl'), JSON.stringify({
    timestamp, payload: { rate_limits: { primary: { used_percent: 31.5 }, plan_type: 'edu' } },
  }) + '\n');
  const env = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: path.join(homeDir, 'global') };
  const result = JSON.parse(execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'quotas.mjs')], {
    cwd: homeDir, env, encoding: 'utf8',
  }));
  assert.equal(result.available, true);
  assert.equal(result.agyCliInstalled, false);
  assert.deepEqual(result.hosts.codex, {
    host: 'codex', label: 'Codex Edu', plan: 'edu', left5h: 68.5, reset5h: null,
    leftWeek: null, resetWeek: null, fetchedAt: '2026-12-30T00:00:00.000Z',
  });
});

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
 assert.equal(Object.keys(result.recommendations).length,5);
 await recommendPlan(options);assert.equal(calls,1);
 assert.equal(getAdvisorCacheStatus(options).quotas.stale,false);
 await recommendPlan({...options,forceRefreshQuotas:true});assert.equal(calls,2);
});

test('quota probes extract numeric fields only',t=>{
 const dir=temp(t);
 fs.writeFileSync(path.join(dir,'a.jsonl'),JSON.stringify({payload:{rate_limits:{primary:{used_percent:25,resets_at:1800000000},secondary:{used_percent:20},plan_type:'plus'},text:'private'}}));
 const q=readCodexLocalQuota({sessionsDir:dir});
 assert.equal(q.left5h,75);assert.equal(q.leftWeek,80);assert.equal(q.host,'codex');
 assert.equal(q.plan,'plus');assert.equal(q.label,'Codex Plus');
 assert.ok(!JSON.stringify(q).includes('private'));
 const dirNoPlan=temp(t);
 fs.writeFileSync(path.join(dirNoPlan,'b.jsonl'),JSON.stringify({payload:{rate_limits:{primary:{used_percent:10}}}}));
 const q2=readCodexLocalQuota({sessionsDir:dirNoPlan});
 assert.equal(q2.plan,null);assert.equal(q2.label,'Codex');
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
 fs.writeFileSync(path.join(studio,'contract.json'),JSON.stringify({schemaVersion:2,project:'fixture',roles:{executor:lock,auditor:lock}}));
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
  providers:paygWithoutClaude,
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
  providers:paygWithoutClaude,
  probeQuotasImpl,
 });
 assert.equal(usdPlan.recommendations.executor.costTier,'flagship');
 assert.match(usdPlan.recommendations.executor.quotaLabel,/^(?:按量计费|PAYG) · \$/);
 const md=formatPlanMarkdown(paygPlan,{lang:'zh'});
 assert.match(md,/实时计费\/额度状态|Live Billing \/ Quota/);
 assert.match(md,/(?:按量计费|PAYG) · ¥/);

 const mixedPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',forceRefreshQuotas:true,
  providers:withProviderSettings(paygWithoutClaude, { codex: { kind: 'subscription' } }),
  probeQuotasImpl:()=>{probeCalls++;return {hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:['antigravity 配额未探测','claude 配额未探测']};},
 });
 assert.equal(probeCalls,1);
 assert.equal(mixedPlan.warnings.length,0);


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
  schemaVersion:2,project:'Demo6Like',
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

 // Provider updates strip any accidental secrets/URLs
 const env={...process.env,NOEMATIC_HOME_DIR:globalDir,NOEMATIC_GLOBAL_DIR:globalDir,NOEMATIC_OFFLINE:'1'};
 const relayJson=JSON.stringify({id:'corp-gw',name:'公司网关',kind:'relay',allowModels:['claude-sonnet-5-5'],multipliers:{claude:0.5},aliases:{'claude-sonnet-5-5':'corp/sonnet'},apiKey:'sk-secret-must-strip',baseUrl:'https://internal.corp/v1'});
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','config-cli.mjs'),'--upsert-provider',relayJson],{env,encoding:'utf8'});
 const guardRaw=fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8');
 assert.doesNotMatch(guardRaw,/sk-secret-must-strip|internal\.corp/);
 const savedProviders=JSON.parse(guardRaw).advisor.providers;
 const corp=savedProviders.find(p=>p.id==='corp-gw');
 assert.ok(corp);assert.equal(corp.kind,'relay');assert.equal(corp.multipliers.claude,0.5);
});

test('v2 unified providers: discount relay breakthrough, direct custom pricing, dynamic group keys, custom TTL & FX CLI',async t=>{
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

 // 5. Subscription Plan A: >=50% gentle throttle (0.35x) vs 20-50% mid-quota early braking (0.65x + label) + leverage protection
 const subHealthy=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager','architect','executor','auditor'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:80,leftWeek:90}},available:true,warnings:[]}),
 });
 const subMid=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager','architect','executor','auditor'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:35,leftWeek:80}},available:true,warnings:[]}),
 });
 assert.equal(subHealthy.recommendations.architect.id,'gpt-6.3-astra');
 assert.equal(subHealthy.recommendations.architect.quotaLabel,'80/90%');
 assert.match(subMid.recommendations.architect.quotaLabel,/35\/80%(?:（中水位节流）| \(mid-quota throttle\))/);
 assert.ok(subMid.recommendations.architect.costAdj<subHealthy.recommendations.architect.costAdj);

 // 6. closeCandidates triggers when >=3 within <=1.0 and is suppressed on locked roles
 const paygStd=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager','architect','executor','auditor'],budgetMode:'balanced',includeFrontend:true,includeTester:true,
  providers:paygProviders,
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
  schemaVersion:2,project:'LockCloseCheck',roles:{architect:{mode:'subagent',model:'gpt-6.3-astra'}},
 }));
 const lockedArch=await recommendPlan({
  globalDir,projectRoot,nowMs,fxRate:7,task:'standard',roles:['manager','architect','executor','auditor'],budgetMode:'balanced',
  providers:paygProviders,
  probeQuotasImpl:noProbe,
 });
 assert.equal(lockedArch.closeCandidates.architect,undefined);

 // 7. Seed auto-upgrade over stale older cached authority snapshot
 const upgradeDir=temp(t);
 fs.writeFileSync(path.join(upgradeDir,'advisor-cache.json'),JSON.stringify({
  schemaVersion:1,
  authority:{schemaVersion:1,updatedAt:'2026-12-21T00:00:00.000Z',models:[{id:'old-only',scores:{code:50}}]},
 }));
 const upgraded=await loadAuthorityMatrix({globalDir:upgradeDir,nowMs});
 assert.equal(upgraded.source,'seed');
 assert.equal(upgraded.data.models.length,25);

 // 8. Flexible --roles subset + CLI --set-ttl / --set-currency / --set-fx-rate / --upsert-provider-file / unknown flag rejection
 const leanPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'light',roles:['manager','executor','bogusRole'],
  providers:paygProviders,
  probeQuotasImpl:noProbe,
 });
 assert.deepEqual(Object.keys(leanPlan.recommendations).sort(),['executor','manager']);
 assert.ok(leanPlan.warnings.some(w=>w.includes('bogusrole')));

 const cliDir=temp(t);
 const cliEnv={...process.env,NOEMATIC_HOME_DIR:cliDir,NOEMATIC_GLOBAL_DIR:cliDir,NOEMATIC_OFFLINE:'1'};
 const provFile=path.join(cliDir,'prov.json');
 fs.writeFileSync(provFile,JSON.stringify({id:'r1',name:'网关1',kind:'relay',allowModels:['gpt-6.2-sol'],multiplier:0.8,apiKey:'sk-drop-me'}));
 const listOut=JSON.parse(execFileSync(process.execPath,[
  path.join(REPO_ROOT,'scripts','config-cli.mjs'),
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
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','config-cli.mjs'),'--set-fx-rate','auto','--toggle-provider','r1','off','--status'],{env:cliEnv,encoding:'utf8'});
 const afterToggle=JSON.parse(fs.readFileSync(path.join(cliDir,'guard-config.json'),'utf8'));
 assert.equal(afterToggle.advisor.display.fxRate,null);
 assert.equal(afterToggle.advisor.providers.find(p=>p.id==='r1').enabled,false);
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','config-cli.mjs'),'--remove-provider','r1','--status'],{env:cliEnv,encoding:'utf8'});
 assert.equal(JSON.parse(fs.readFileSync(path.join(cliDir,'guard-config.json'),'utf8')).advisor.providers.some(p=>p.id==='r1'),false);
 assert.throws(()=>execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','config-cli.mjs'),'--unknown-flag-xyz'],{env:cliEnv,stdio:'pipe'}));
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


});

test('v1.6.0: subscription plan durability, low-quota safety rails, and sanitizeProvider plan/poolWeight',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 assert.equal(PLAN_POOL_WEIGHTS.ultra,4.0);
 assert.equal(PLAN_POOL_WEIGHTS.plus,1.0);

 // sanitizeProvider keeps valid plan/poolWeight on subscriptions only, clamps poolWeight, strips secrets
 const cleanSub=sanitizeProvider({id:'agy',kind:'subscription',plan:' Ultra ',poolWeight:12,apiKey:'secret'});
 assert.equal(cleanSub.plan,'ultra');
 assert.equal(cleanSub.poolWeight,10);
 assert.equal('apiKey' in cleanSub,false);
 const cleanPayg=sanitizeProvider({id:'ds',kind:'payg',plan:'ultra',poolWeight:4});
 assert.equal('plan' in cleanPayg,false);
 assert.equal('poolWeight' in cleanPayg,false);

 const subProviders=[
  {id:'antigravity',name:'Antigravity',kind:'subscription',enabled:true,quotaHost:'antigravity',plan:'ultra',allowModels:['google']},
  {id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']},
 ];

 // Antigravity Ultra at 78% beats Codex Plus (probed plan:'plus') at 98% for manager
 const durabilityPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:subProviders,
  probeQuotasImpl:()=>({
   hosts:{
    antigravity:{left5h:84.6,leftWeek:78},
    codex:{plan:'plus',left5h:98,leftWeek:98},
   },
   agyCliInstalled:true,available:true,warnings:[],
  }),
 });
 assert.equal(durabilityPlan.recommendations.manager.providerId,'antigravity');
 assert.equal(durabilityPlan.recommendations.manager.plan,'ultra');
 assert.equal(durabilityPlan.recommendations.manager.poolWeight,4);
 assert.equal(durabilityPlan.recommendations.manager.quotaLabel,'Ultra · 84.6/78%');
 const md=formatPlanMarkdown(durabilityPlan,{lang:'en'});
 assert.match(md,/antigravity\(Ultra\) 84\.6\/78%/);
 assert.match(md,/codex\(Plus\) 98\/98%/);

 // Ultra at 45% (headroom 1.8x) is NOT mid-quota throttled, whereas Plus at 45% IS mid-quota throttled
 const ultraMidCheck=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[subProviders[0]],
  probeQuotasImpl:()=>({hosts:{antigravity:{left5h:45,leftWeek:60}},agyCliInstalled:true,available:true,warnings:[]}),
 });
 assert.equal(ultraMidCheck.recommendations.manager.quotaLabel,'Ultra · 45/60%');

 const plusMidCheck=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[subProviders[1]],
  probeQuotasImpl:()=>({hosts:{codex:{plan:'plus',left5h:45,leftWeek:60}},available:true,warnings:[]}),
 });
 assert.match(plusMidCheck.recommendations.manager.quotaLabel,/^Plus · 45\/60%(?:（中水位节流）| \(mid-quota throttle\))$/);

 // Low-quota <20% and <10% hard safety rails still override Ultra
 const low20Plan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:subProviders,
  probeQuotasImpl:()=>({
   hosts:{antigravity:{left5h:15,leftWeek:60},codex:{plan:'plus',left5h:98,leftWeek:98}},
   agyCliInstalled:true,available:true,warnings:[],
  }),
 });
 assert.equal(low20Plan.recommendations.manager.providerId,'codex');
 assert.equal(low20Plan.recommendations.manager.plan,'plus');

 const low10Plan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:subProviders,
  probeQuotasImpl:()=>({
   hosts:{antigravity:{left5h:8,leftWeek:50},codex:{plan:'plus',left5h:98,leftWeek:98}},
   agyCliInstalled:true,available:true,warnings:[],
  }),
 });
 assert.equal(low10Plan.recommendations.manager.providerId,'codex');

 // Unprobed subscription with explicit plan still gets durability uplift
 const unprobedUltra=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[subProviders[0]],
  probeQuotasImpl:()=>({hosts:{},agyCliInstalled:false,available:false,warnings:[]}),
 });
 assert.ok(unprobedUltra.recommendations.manager.quotaAdj>0.8);
 assert.match(unprobedUltra.recommendations.manager.quotaLabel,/^Ultra · /);

 // 3P Antigravity (Claude) sub-pool scales down (0.2x -> 0.8 under Ultra) vs 1P Claude Code Pro (2.0),
 // and balanced mode keeps value workhorse (gpt-6.2-sol) as executor while reserving flagships for high-leverage roles
 assert.equal(HOST_PLAN_SCALE['antigravity-claude'],0.2);
 const fullQuotaProviders=[
  {id:'antigravity',name:'Antigravity',kind:'subscription',enabled:true,quotaHost:'antigravity',plan:'ultra',allowModels:['google']},
  {id:'antigravity-claude',name:'Antigravity (Claude)',kind:'subscription',enabled:true,quotaHost:'antigravity-claude',plan:'ultra',allowModels:['anthropic']},
  {id:'claude',name:'Claude Code',kind:'subscription',enabled:true,quotaHost:'claude',plan:'pro',allowModels:['anthropic']},
  {id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',plan:'plus',allowModels:['openai']},
 ];
 const fullHosts={
  antigravity:{left5h:100,leftWeek:100},
  'antigravity-claude':{left5h:100,leftWeek:100},
  claude:{plan:'pro',left5h:100,leftWeek:100},
  codex:{plan:'plus',left5h:100,leftWeek:100},
 };
 const balancedFull=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager','architect','executor','auditor'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:fullQuotaProviders,
  probeQuotasImpl:()=>({hosts:fullHosts,agyCliInstalled:true,available:true,warnings:[]}),
 });
 assert.equal(balancedFull.recommendations.executor.id,'gpt-6.2-sol');
 assert.equal(balancedFull.recommendations.auditor.id,'claude-opus-5-5');
 assert.equal(balancedFull.recommendations.auditor.providerId,'claude');
 assert.equal(balancedFull.recommendations.auditor.poolWeight,2);

 // Antigravity (Claude) alone under Ultra resolves to 0.8 poolWeight, overrideable via explicit poolWeight
 const agyClaudeOnly=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['architect'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[fullQuotaProviders[1]],
  probeQuotasImpl:()=>({hosts:fullHosts,agyCliInstalled:true,available:true,warnings:[]}),
 });
 assert.equal(agyClaudeOnly.recommendations.architect.poolWeight,0.8);
 const agyClaudeOverride=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['architect'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{...fullQuotaProviders[1],poolWeight:1.5}],
  probeQuotasImpl:()=>({hosts:fullHosts,agyCliInstalled:true,available:true,warnings:[]}),
 });
 assert.equal(agyClaudeOverride.recommendations.architect.poolWeight,1.5);

 // Quality mode still picks flagship for executor
 const qualityFull=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['executor'],budgetMode:'quality',forceRefreshQuotas:true,
  providers:fullQuotaProviders,
  probeQuotasImpl:()=>({hosts:fullHosts,agyCliInstalled:true,available:true,warnings:[]}),
 });
 assert.equal(qualityFull.recommendations.executor.costTier,'flagship');
});

test('v1.6.0: Manager host-model affinity keeps close rivals, yields on heavy gaps, and disables on low quota',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 const noProbe=()=>({hosts:{},available:false,warnings:[]});

 // 1. --current-model "Gemini Neon (High)" keeps gemini-4-neon over close rival gemini-4-carbon (even under quality/heavy)
 const keepNeon=await recommendPlan({
  globalDir,nowMs,fxRate:7,lang:'en',task:'heavy',roles:['manager'],budgetMode:'quality',
  currentModel:'Gemini Neon (High)',
  providers:[{id:'antigravity',name:'Antigravity',kind:'payg',enabled:true,allowModels:['google'],multiplier:1}],
  probeQuotasImpl:noProbe,
 });
 assert.equal(keepNeon.currentModel,'gemini-4-neon');
 assert.equal(keepNeon.recommendations.manager.id,'gemini-4-neon');
 assert.equal(keepNeon.recommendations.manager.hostAffinityBonus,3.5);
 assert.match(keepNeon.recommendations.manager.reason,/Current chat model affinity \(\+3\.5\)/);

 // When closeCandidates triggers on manager (>=3 within 1.0pt), active chat badge renders in both en & zh
 const closeAffinity=await recommendPlan({
  globalDir,nowMs,fxRate:7,lang:'zh',task:'heavy',roles:['manager'],budgetMode:'quality',
  currentModel:'Gemini Neon (High)',managerHostAffinityBonus:0.5,
  providers:[
   {id:'antigravity',name:'Antigravity',kind:'payg',enabled:true,allowModels:['gemini-4-neon','gemini-4-carbon'],multiplier:1},
   {id:'claude',name:'Claude',kind:'payg',enabled:true,allowModels:['claude-opus-5-5'],multiplier:1},
  ],
  probeQuotasImpl:noProbe,
 });
 assert.equal(closeAffinity.closeCandidates.manager?.length,3);
 const neonClose=closeAffinity.closeCandidates.manager.find(c=>c.id==='gemini-4-neon');
 assert.ok(neonClose);
 assert.equal(neonClose.rank,1);
 assert.equal(neonClose.hostAffinityBonus,0.5);
 assert.match(formatPlanMarkdown(closeAffinity,{lang:'zh'}),/\+0\.5\(当前对话\)/);
 assert.match(formatPlanMarkdown(closeAffinity,{lang:'en'}),/\+0\.5\(active chat\)/);

 // 2. Weak current model claude-sonnet-5-5 on heavy still switches to significantly stronger gpt-6.3-astra
 const switchStronger=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'heavy',roles:['manager'],budgetMode:'balanced',
  currentModel:'claude-sonnet-5-5',
  providers:paygProviders,
  probeQuotasImpl:noProbe,
 });
 assert.equal(switchStronger.currentModel,'claude-sonnet-5-5');
 assert.equal(switchStronger.recommendations.manager.id,'gpt-6.3-astra');
 assert.equal(switchStronger.recommendations.manager.hostAffinityBonus,0);

 // 3. Low quota disables host affinity bonus
 const lowQuotaAffinity=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  currentModel:'Gemini Neon (High)',
  providers:[
   {id:'antigravity',name:'Antigravity',kind:'subscription',enabled:true,quotaHost:'antigravity',allowModels:['google']},
   {id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']},
  ],
  probeQuotasImpl:()=>({
   hosts:{antigravity:{left5h:12,leftWeek:50},codex:{left5h:90,leftWeek:90}},
   agyCliInstalled:true,available:true,warnings:[],
  }),
 });
 assert.equal(lowQuotaAffinity.recommendations.manager.providerId,'codex');
 assert.equal(lowQuotaAffinity.recommendations.manager.hostAffinityBonus,0);

 // 4. CLI --current-model works end-to-end
 const cliEnv={...process.env,NOEMATIC_HOME_DIR:globalDir,NOEMATIC_GLOBAL_DIR:globalDir,NOEMATIC_OFFLINE:'1'};
 const cliOut=JSON.parse(execFileSync(process.execPath,[
  path.join(REPO_ROOT,'scripts','model-advisor.mjs'),
  'recommend','--task','light','--current-model','Gemini Neon (High)','--json',
 ],{env:cliEnv,encoding:'utf8'}));
 assert.equal(cliOut.currentModel,'gemini-4-neon');
 assert.deepEqual(Object.keys(cliOut.recommendations),['manager']);
});

test('v1.6.0: dynamic role archetypes, customRole:archetype syntax, task-aware defaults, and P2-1/P2-3 regressions',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 const noProbe=()=>({hosts:{},available:false,warnings:[]});

 // 1. Task-aware defaults when roles is omitted
 const lightDefault=await recommendPlan({globalDir,nowMs,fxRate:7,task:'light',providers:paygProviders,probeQuotasImpl:noProbe});
 assert.deepEqual(Object.keys(lightDefault.recommendations),['manager']);
 assert.match(formatPlanMarkdown(lightDefault,{lang:'en'}),/light, bounded changes directly after the applicable project checks/);
 assert.match(formatPlanMarkdown(lightDefault,{lang:'zh'}),/轻量且范围明确的改动通过适用的项目检查后/);

 const stdDefault=await recommendPlan({globalDir,nowMs,fxRate:7,task:'standard',providers:paygProviders,probeQuotasImpl:noProbe});
 assert.deepEqual(Object.keys(stdDefault.recommendations),['manager','executor','auditor']);

 const heavyDefault=await recommendPlan({globalDir,nowMs,fxRate:7,task:'heavy',providers:paygProviders,probeQuotasImpl:noProbe});
 assert.deepEqual(Object.keys(heavyDefault.recommendations),['manager','architect','executor','auditor']);

 // 2. Non-coding archetypes & customRole:archetype syntax (ASCII & CJK) + auditor archetype independence
 const customPlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',
  roles:['researcher','designer','gameplay-researcher:researcher','玩法调研员:researcher','sec-auditor:auditor','bad:nope'],
  providers:paygProviders,probeQuotasImpl:noProbe,
 });
 assert.deepEqual(
  Object.keys(customPlan.recommendations),
  ['researcher','designer','gameplay-researcher','玩法调研员','sec-auditor'],
 );
 assert.equal(customPlan.recommendations['gameplay-researcher'].archetype,'researcher');
 assert.equal(customPlan.recommendations['玩法调研员'].archetype,'researcher');
 assert.equal(customPlan.recommendations['gameplay-researcher'].id,customPlan.recommendations.researcher.id);
 assert.equal(customPlan.recommendations['sec-auditor'].archetype,'auditor');
 assert.ok(customPlan.warnings.some(w=>w.includes('bad:nope')));

 // CLI supports customRole:archetype tokens
 const cliEnv={...process.env,NOEMATIC_HOME_DIR:globalDir,NOEMATIC_GLOBAL_DIR:globalDir,NOEMATIC_OFFLINE:'1'};
 const cliCustom=JSON.parse(execFileSync(process.execPath,[
  path.join(REPO_ROOT,'scripts','model-advisor.mjs'),
  'recommend','--task','standard','--roles','gameplay-researcher:researcher,玩法调研员:researcher','--json',
 ],{env:cliEnv,encoding:'utf8'}));
 assert.deepEqual(Object.keys(cliCustom.recommendations),['gameplay-researcher','玩法调研员']);

 // 3. P2-1: authority.mjs CLI entry defaults to DEFAULT_AUTHORITY_FEED_URL
 const authoritySrc=fs.readFileSync(path.join(REPO_ROOT,'scripts','authority.mjs'),'utf8');
 assert.match(authoritySrc,/feedUrl:\s*arg\('--feed'\)\s*\|\|\s*DEFAULT_AUTHORITY_FEED_URL/);
 const cliAuth=JSON.parse(execFileSync(process.execPath,[
  path.join(REPO_ROOT,'scripts','authority.mjs'),'--refresh',
 ],{env:cliEnv,encoding:'utf8'}));
 assert.equal(cliAuth.source,'seed');

 // 4. P2-3: install-local.mjs no longer includes deleted 'presets' in allowed list
 const installSrc=fs.readFileSync(path.join(REPO_ROOT,'scripts','install-local.mjs'),'utf8');
 assert.doesNotMatch(installSrc,/'presets'/);
 const srcDir=temp(t),dstDir=path.join(temp(t),'installed');
 fs.writeFileSync(path.join(srcDir,'plugin.json'),JSON.stringify({name:'demo'}));
 fs.mkdirSync(path.join(srcDir,'presets'),{recursive:true});
 fs.writeFileSync(path.join(srcDir,'presets','legacy.md'),'old');
 const dry=installLocal({source:srcDir,target:dstDir,dryRun:true});
 assert.equal(dry.files.some(f=>f.includes('presets')),false);
});

test('v1.6.0 audit rework: block built-in role override, provider/model prefix, codex edu/unknown plan, legacy unknown plan neutrality',async t=>{
 const globalDir=temp(t),nowMs=Date.parse('2026-12-23T06:00:00.000Z');
 const noProbe=()=>({hosts:{},available:false,warnings:[]});

 // 1. P1-2: built-in role archetype override (e.g. auditor:executor) is rejected into warnings
 const overridePlan=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',
  roles:['executor','auditor:executor','auditor:auditor','sec-auditor:auditor'],
  providers:paygProviders,probeQuotasImpl:noProbe,
 });
 assert.equal('auditor:executor' in overridePlan.recommendations,false);
 assert.ok(overridePlan.warnings.some(w=>w.includes('auditor:executor')));
 assert.equal(overridePlan.recommendations.auditor.archetype,'auditor');
 assert.notEqual(overridePlan.recommendations.auditor.id,overridePlan.recommendations.executor.id);
 assert.equal(overridePlan.recommendations['sec-auditor'].archetype,'auditor');

 // 2. P2-3: normalizeModelId handles provider/model prefix and still rejects group keys
 const models=[
  {id:'claude-sonnet-5-5',officialProvider:'claude',family:'anthropic',scores:{code:90}},
  {id:'gpt-6.3-astra',officialProvider:'codex',family:'openai',scores:{code:96}},
 ];
 assert.equal(normalizeModelId('anthropic/claude-sonnet-5-5',models),'claude-sonnet-5-5');
 assert.equal(normalizeModelId('openai/gpt-6.3-astra',models),'gpt-6.3-astra');
 assert.equal(normalizeModelId('openrouter/anthropic/Claude Sonnet 5.5 (High)',models),'claude-sonnet-5-5');
 assert.equal(normalizeModelId('openai/gpt',models),null);

 // 3. P2-1: readCodexLocalQuota maps plan_type:"unknown" to null and recognizes "edu"
 assert.equal(PLAN_POOL_WEIGHTS.edu,1.0);
 const dirUnknown=temp(t);
 fs.writeFileSync(path.join(dirUnknown,'u.jsonl'),JSON.stringify({payload:{rate_limits:{primary:{used_percent:15},plan_type:'unknown'}}}));
 const qUnknown=readCodexLocalQuota({sessionsDir:dirUnknown});
 assert.equal(qUnknown.plan,null);
 assert.equal(qUnknown.label,'Codex');

 const dirEdu=temp(t);
 fs.writeFileSync(path.join(dirEdu,'e.jsonl'),JSON.stringify({payload:{rate_limits:{primary:{used_percent:20},plan_type:'edu'}}}));
 const qEdu=readCodexLocalQuota({sessionsDir:dirEdu});
 assert.equal(qEdu.plan,'edu');
 assert.equal(qEdu.label,'Codex Edu');

 // 4. P1-5: unknown legacy plan string does not distort subscription quotaAdj vs unset plan
 const baseSub=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:60,leftWeek:60}},available:true,warnings:[]}),
 });
 const legacyPlanSub=await recommendPlan({
  globalDir,nowMs,fxRate:7,task:'standard',roles:['manager'],budgetMode:'balanced',forceRefreshQuotas:true,
  providers:[{id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',plan:'legacy_weird',allowModels:['openai']}],
  probeQuotasImpl:()=>({hosts:{codex:{left5h:60,leftWeek:60}},available:true,warnings:[]}),
 });
 assert.equal(legacyPlanSub.recommendations.manager.quotaAdj,baseSub.recommendations.manager.quotaAdj);
});
