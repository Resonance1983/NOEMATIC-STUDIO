import path from 'node:path';
import {readJsonSafe,writeJsonAtomic,loadProjectContract} from './contract.mjs';
import {root,globalPath,loadGuardConfig,direct,arg} from './runtime-config.mjs';
import {
  DEFAULT_AUTHORITY_TTL_HOURS,
  DEFAULT_AUTHORITY_FEED_URL,
  DEFAULT_FX_TTL_HOURS,
  DEFAULT_FX_FEED_URL,
  loadAuthorityMatrix,
  resolveBestAuthority,
  getCachedFxStatus,
  loadFxRate,
} from './authority.mjs';
import {probeLocalQuotas} from './quotas.mjs';
import {resolveLang,resolveDefaultCurrency,t} from './i18n.mjs';

const weights={
  manager:{arch:.45,chat:.35,agent:.2},
  architect:{arch:.55,code:.25,fix:.2},
  frontend:{ui:.6,edit:.25,chat:.15},
  executor:{code:.4,edit:.3,agent:.3},
  tester:{fix:.45,code:.35,agent:.2},
  auditor:{fix:.45,arch:.3,code:.25},
  researcher:{arch:.4,chat:.35,fix:.25},
  designer:{chat:.45,arch:.35,ui:.2},
};
const HIGH_LEVERAGE_ROLES=new Set(['architect','auditor']);
const WORKHORSE_CODING_ROLES=new Set(['executor','frontend','tester']);
const VALID_BUDGET_MODES=new Set(['saver','balanced','quality']);
const VALID_PROVIDER_KINDS=new Set(['subscription','payg','relay']);
const VALID_CURRENCIES=new Set(['CNY','USD']);
const DEFAULT_BASELINE_BLENDED_USD=8.0;
const DEFAULT_OUTPUT_WEIGHT=0.75;
const DEFAULT_MANAGER_HOST_AFFINITY_BONUS=3.5;

export const PLAN_POOL_WEIGHTS={
  free:0.4,
  starter:0.8,
  plus:1.0,
  edu:1.0,
  pro:2.0,
  team:2.2,
  business:2.5,
  max:4.0,
  ultra:4.0,
  enterprise:4.5,
};
// Third-party quota sub-pools inside a host plan (e.g. Antigravity's 3P Claude bucket is much tighter than its 1P Gemini pool).
export const HOST_PLAN_SCALE={
  'antigravity-claude':0.2,
};

export const DEFAULT_PROVIDERS=[
  {id:'antigravity',name:'Antigravity',kind:'subscription',enabled:true,quotaHost:'antigravity',allowModels:['google'],multiplier:1,multipliers:{},pricing:{},aliases:{}},
  {id:'antigravity-claude',name:'Antigravity (Claude)',kind:'subscription',enabled:true,quotaHost:'antigravity-claude',allowModels:['anthropic'],multiplier:1,multipliers:{},pricing:{},aliases:{}},
  {id:'codex',name:'Codex',kind:'subscription',enabled:true,quotaHost:'codex',allowModels:['openai'],multiplier:1,multipliers:{},pricing:{},aliases:{}},
  {id:'claude',name:'Claude Code',kind:'subscription',enabled:false,quotaHost:'claude',allowModels:['anthropic'],multiplier:1,multipliers:{},pricing:{},aliases:{}},
  {id:'deepseek',name:'DeepSeek',kind:'payg',enabled:true,allowModels:['deepseek'],multiplier:1,multipliers:{},pricing:{},aliases:{}},
];

// Single unified log-cost slopes relative to $8/1M blended workhorse baseline (gpt-6.2-sol / claude-sonnet-5-5).
const OVER_COST_WEIGHT={
  saver:{light:{workhorse:10,leverage:8},standard:{workhorse:7,leverage:3.5},heavy:{workhorse:4,leverage:.5}},
  balanced:{light:{workhorse:6,leverage:5},standard:{workhorse:4.5,leverage:1},heavy:{workhorse:1.5,leverage:0}},
  quality:{light:{workhorse:1.5,leverage:1},standard:{workhorse:.5,leverage:0},heavy:{workhorse:0,leverage:0}},
};
const UNDER_COST_BONUS={
  saver:{light:{workhorse:2.2,leverage:1.8},standard:{workhorse:1.2,leverage:.6},heavy:{workhorse:.4,leverage:.1}},
  balanced:{light:{workhorse:1.2,leverage:.8},standard:{workhorse:.5,leverage:.15},heavy:{workhorse:.1,leverage:0}},
  quality:{light:{workhorse:.2,leverage:.1},standard:{workhorse:0,leverage:0},heavy:{workhorse:0,leverage:0}},
};

const BRAND_FAMILY_ALIASES={
  gemini:'google',
  antigravity:'google',
  gpt:'openai',
  codex:'openai',
  claude:'anthropic',
  deepseek:'deepseek',
  kimi:'moonshot',
  qwen:'alibaba',
  glm:'zhipu',
  minimax:'minimax',
  hunyuan:'tencent',
  hy:'tencent',
};

const resolveBudgetMode=v=>{
  const s=String(v||'').trim().toLowerCase();
  return VALID_BUDGET_MODES.has(s)?s:'balanced';
};
const resolveCurrency=v=>{
  const s=String(v||'').trim().toUpperCase();
  return VALID_CURRENCIES.has(s)?s:'CNY';
};
const clampMult=v=>{
  const n=Number(v);
  if(!Number.isFinite(n)||n<=0)return null;
  return Math.round(Math.max(0.05,Math.min(10,n))*1000)/1000;
};
const sanitizePlan=raw=>{
  if(typeof raw!=='string')return undefined;
  const s=raw.trim().toLowerCase();
  return /^[a-z0-9_-]{1,24}$/.test(s)?s:undefined;
};
const sanitizePoolWeight=raw=>{
  if(raw===null||raw===undefined||raw==='')return undefined;
  const n=Number(raw);
  if(!Number.isFinite(n)||n<=0)return undefined;
  return Math.round(Math.max(0.2,Math.min(10,n))*100)/100;
};
const formatPlanName=plan=>plan?plan[0].toUpperCase()+plan.slice(1):'';
const defaultRolesForTask=task=>task==='light'?['manager']:task==='heavy'?['manager','architect','executor','auditor']:['manager','executor','auditor'];
const parseRoleToken=raw=>{
  const token=String(raw||'').trim();
  if(!token)return null;
  const colonIdx=token.lastIndexOf(':');
  if(colonIdx!==-1){
    const roleName=token.slice(0,colonIdx).trim();
    const archetype=token.slice(colonIdx+1).trim().toLowerCase();
    const lowRole=roleName.toLowerCase();
    if(Object.hasOwn(weights,lowRole)&&lowRole!==archetype){
      return {key:token.toLowerCase(),archetype:null};
    }
    if(roleName&&Object.hasOwn(weights,archetype)){
      const key=Object.hasOwn(weights,lowRole)?lowRole:roleName;
      return {key,archetype};
    }
    return {key:token.toLowerCase(),archetype:null};
  }
  const low=token.toLowerCase();
  return Object.hasOwn(weights,low)?{key:low,archetype:low}:{key:low,archetype:null};
};
const sanitizePricingEntry=raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const input=Number(raw.input);
  const output=Number(raw.output);
  if(!Number.isFinite(input)||!Number.isFinite(output)||input<0||output<0||(input===0&&output===0))return null;
  const currency=resolveCurrency(raw.currency||'USD');
  return {input,output,currency};
};
export function sanitizeProvider(raw,defaultKind='payg'){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const id=String(raw.id||raw.name||'').trim();
  if(!id)return null;
  const name=String(raw.name||id).trim();
  const rawKind=String(raw.kind||defaultKind).trim().toLowerCase();
  const kind=VALID_PROVIDER_KINDS.has(rawKind)?rawKind:defaultKind;
  const enabled=raw.enabled!==false;
  const quotaHost=kind==='subscription'?String(raw.quotaHost||id).trim().toLowerCase():undefined;
  const plan=kind==='subscription'?sanitizePlan(raw.plan):undefined;
  const poolWeight=kind==='subscription'?sanitizePoolWeight(raw.poolWeight):undefined;
  const allowModels=Array.isArray(raw.allowModels)?raw.allowModels.map(x=>String(x||'').trim()).filter(Boolean):[];
  const multiplier=clampMult(raw.multiplier)??1;
  const multipliers={};
  if(raw.multipliers&&typeof raw.multipliers==='object'&&!Array.isArray(raw.multipliers)){
    for(const [k,v] of Object.entries(raw.multipliers)){
      const m=clampMult(v);
      if(k&&m!==null)multipliers[String(k).trim().toLowerCase()]=m;
    }
  }
  const pricing={};
  if(raw.pricing&&typeof raw.pricing==='object'&&!Array.isArray(raw.pricing)){
    for(const [k,v] of Object.entries(raw.pricing)){
      const entry=sanitizePricingEntry(v);
      if(k&&entry)pricing[String(k).trim()]=entry;
    }
  }
  const aliases={};
  if(raw.aliases&&typeof raw.aliases==='object'&&!Array.isArray(raw.aliases)){
    for(const [k,v] of Object.entries(raw.aliases)){
      const kk=String(k||'').trim();const vv=String(v||'').trim();
      if(kk&&vv)aliases[kk]=vv;
    }
  }
  // Security: strictly whitelist non-secret fields; never persist apiKey/token/baseUrl/url/headers
  return {
    id,
    name,
    kind,
    enabled,
    ...(quotaHost?{quotaHost}:{}),
    ...(plan?{plan}:{}),
    ...(poolWeight!==undefined?{poolWeight}:{}),
    allowModels,
    multiplier,
    multipliers,
    pricing,
    aliases,
  };
}
export function resolveProviders({baseProviders,legacyChannels,legacyRelays,overrideProviders,overrideChannels,overrideRelays}={}){
  const seedList=Array.isArray(overrideProviders)
    ?overrideProviders
    :Array.isArray(baseProviders)&&baseProviders.length>0
      ?baseProviders
      :DEFAULT_PROVIDERS;
  const out=seedList.map(p=>sanitizeProvider(p,p?.kind||'payg')).filter(Boolean);
  const applyChannels=map=>{
    if(!map||typeof map!=='object'||Array.isArray(map))return;
    for(const [k,v] of Object.entries(map)){
      const host=String(k||'').trim().toLowerCase();
      const mode=String(v||'').trim().toLowerCase();
      if(!host||!['subscription','payg','disabled'].includes(mode))continue;
      const existing=out.find(p=>p.id.toLowerCase()===host||(p.kind==='subscription'&&p.quotaHost===host));
      const explicitAgyClaude=Object.prototype.hasOwnProperty.call(map,'antigravity-claude');
      if(host==='antigravity'&&!explicitAgyClaude&&(mode==='disabled'||mode==='payg')){
        const agyClaude=out.find(p=>p.id.toLowerCase()==='antigravity-claude');
        if(agyClaude)agyClaude.enabled=false;
      }
      if(host==='claude'&&!explicitAgyClaude&&(mode==='disabled'||mode==='payg')){
        const agyClaude=out.find(p=>p.id.toLowerCase()==='antigravity-claude');
        if(agyClaude)agyClaude.enabled=false;
      }
      if(mode==='disabled'){
        if(existing)existing.enabled=false;
      }else if(existing){
        existing.kind=mode;
        existing.enabled=true;
        if(mode==='subscription')existing.quotaHost=existing.quotaHost||host;
        else{
          delete existing.quotaHost;
          delete existing.plan;
          delete existing.poolWeight;
        }
      }else{
        const fam=BRAND_FAMILY_ALIASES[host]||host;
        out.push(sanitizeProvider({
          id:host,
          name:host,
          kind:mode,
          enabled:true,
          quotaHost:mode==='subscription'?host:undefined,
          allowModels:[fam],
          multiplier:1,
        },mode));
      }
    }
  };
  const applyRelays=list=>{
    if(!Array.isArray(list))return;
    for(const raw of list){
      const clean=sanitizeProvider({...raw,kind:'relay'},'relay');
      if(!clean)continue;
      const idx=out.findIndex(p=>p.id.toLowerCase()===clean.id.toLowerCase());
      if(idx>=0)out[idx]=clean;
      else out.push(clean);
    }
  };
  if(!Array.isArray(overrideProviders)){
    applyChannels(legacyChannels);
    applyRelays(legacyRelays);
  }
  applyChannels(overrideChannels);
  applyRelays(overrideRelays);
  return out;
}

const buildGroupKeys=models=>{
  const set=new Set(['default','all','*']);
  for(const [k,v] of Object.entries(BRAND_FAMILY_ALIASES)){
    set.add(k);set.add(v);
  }
  for(const m of models||[]){
    if(m?.family)set.add(String(m.family).toLowerCase());
    if(m?.officialProvider)set.add(String(m.officialProvider).toLowerCase());
    if(m?.host)set.add(String(m.host).toLowerCase());
  }
  return set;
};
const canonicalSlug=raw=>String(raw||'')
  .trim()
  .toLowerCase()
  .replace(/\((?:x?high|medium|low|fast|thinking|reasoning|preview|latest)\)/g,' ')
  .replace(/[_\s.]+/g,'-')
  .replace(/-+/g,'-')
  .replace(/-(?:x?high|medium|low|fast|thinking)$/,'')
  .replace(/^-|-$/g,'');
const stripVersionDigits=slug=>slug.replace(/-(?:\d+)(?=-|$)/g,'');
export function normalizeModelId(input,models=[],providers=[]){
  const raw=String(input||'').trim();
  if(!raw)return null;
  const low=raw.toLowerCase();
  const exact=models.find(m=>m.id.toLowerCase()===low);
  if(exact)return exact.id;
  for(const provider of providers||[]){
    for(const [stdId,aliasVal] of Object.entries(provider?.aliases||{})){
      if(String(aliasVal||'').toLowerCase()===low){
        const hit=models.find(m=>m.id.toLowerCase()===stdId.toLowerCase());
        if(hit)return hit.id;
      }
    }
  }
  const groupKeys=buildGroupKeys(models);
  const matchCandidate=candidate=>{
    const cLow=candidate.toLowerCase();
    const cExact=models.find(m=>m.id.toLowerCase()===cLow);
    if(cExact)return cExact.id;
    const slug=canonicalSlug(candidate);
    if(!slug||groupKeys.has(slug))return null;
    const slugHits=models.filter(m=>canonicalSlug(m.id)===slug);
    if(slugHits.length===1)return slugHits[0].id;
    const bare=stripVersionDigits(slug);
    if(bare&&!groupKeys.has(bare)){
      const bareHits=models.filter(m=>stripVersionDigits(canonicalSlug(m.id))===bare);
      if(bareHits.length===1)return bareHits[0].id;
    }
    const suffixHits=models.filter(m=>slug.startsWith(canonicalSlug(m.id)+'-'));
    return suffixHits.length===1?suffixHits[0].id:null;
  };
  const directHit=matchCandidate(raw);
  if(directHit)return directHit;
  const slashIdx=raw.lastIndexOf('/');
  if(slashIdx!==-1){
    const tail=raw.slice(slashIdx+1).trim();
    if(tail)return matchCandidate(tail);
  }
  return null;
}

const modelOfficialHost=m=>String(m?.officialProvider||m?.host||'').toLowerCase();
const providerAllowsModel=(provider,model,models)=>{
  if(!provider.allowModels||provider.allowModels.length===0)return true;
  const fam=String(model.family||'').toLowerCase();
  const host=modelOfficialHost(model);
  for(const entry of provider.allowModels){
    const low=entry.toLowerCase();
    if(low==='*'||low==='all')return true;
    if(low===model.id.toLowerCase()||low===fam||low===host||BRAND_FAMILY_ALIASES[low]===fam)return true;
    if(normalizeModelId(entry,models,[provider])===model.id)return true;
  }
  return false;
};
const resolveProviderMultiplier=(provider,model,models)=>{
  const map=provider.multipliers||{};
  const groupKeys=buildGroupKeys(models);
  if(Number.isFinite(map[model.id.toLowerCase()]))return map[model.id.toLowerCase()];
  for(const [k,v] of Object.entries(map)){
    if(groupKeys.has(k))continue;
    if(normalizeModelId(k,models,[provider])===model.id)return v;
  }
  const fam=String(model.family||'').toLowerCase();
  const host=modelOfficialHost(model);
  if(fam&&Number.isFinite(map[fam]))return map[fam];
  if(host&&Number.isFinite(map[host]))return map[host];
  for(const [brand,targetFam] of Object.entries(BRAND_FAMILY_ALIASES)){
    if(targetFam===fam&&Number.isFinite(map[brand]))return map[brand];
  }
  if(Number.isFinite(map.default))return map.default;
  return Number.isFinite(provider.multiplier)?provider.multiplier:1;
};
const resolveProviderPricingOverride=(provider,model,models)=>{
  const map=provider.pricing||{};
  const groupKeys=buildGroupKeys(models);
  for(const [k,v] of Object.entries(map)){
    if(k.toLowerCase()===model.id.toLowerCase())return v;
  }
  for(const [k,v] of Object.entries(map)){
    if(groupKeys.has(k.toLowerCase()))continue;
    if(normalizeModelId(k,models,[provider])===model.id)return v;
  }
  return null;
};
const resolveProviderAlias=(provider,model,models)=>{
  for(const [k,v] of Object.entries(provider.aliases||{})){
    if(k.toLowerCase()===model.id.toLowerCase()||normalizeModelId(k,models,[provider])===model.id)return v;
  }
  return model.id;
};

const getModelOfficialPricing=m=>{
  const p=sanitizePricingEntry(m?.officialPricing);
  if(p)return p;
  return {input:2,output:10,currency:'USD'};
};
const blendedUsd=(pricing,fxRate,outputWeight=DEFAULT_OUTPUT_WEIGHT)=>{
  const toUsd=pricing.currency==='CNY'?1/fxRate:1;
  return ((1-outputWeight)*pricing.input+outputWeight*pricing.output)*toUsd;
};
const formatNum=n=>{
  if(!Number.isFinite(n))return '0';
  const rounded=n>=10?Math.round(n*10)/10:Math.round(n*100)/100;
  return String(rounded);
};
const formatPriceHint=(pricing,displayCurrency,fxRate)=>{
  const conv=pricing.currency===displayCurrency
    ?1
    :displayCurrency==='CNY'
      ?fxRate
      :1/fxRate;
  const sym=displayCurrency==='CNY'?'¥':'$';
  return `${sym}${formatNum(pricing.input*conv)}/${sym}${formatNum(pricing.output*conv)} per 1M`;
};
const deriveCostTier=relCost=>relCost>=1.4?'flagship':relCost>=0.35?'balanced':'economy';
const calcCostAdj=(relCost,role,task,activeBudget,scale=1)=>{
  const bucket=HIGH_LEVERAGE_ROLES.has(role)?'leverage':'workhorse';
  const x=Math.log2(Math.max(0.05,relCost));
  if(x>=0)return -x*(OVER_COST_WEIGHT[activeBudget]?.[task]?.[bucket]??0)*scale;
  return -Math.max(-3,x)*(UNDER_COST_BONUS[activeBudget]?.[task]?.[bucket]??0)*scale;
};

const cacheFile=dir=>path.join(dir,'advisor-cache.json');
const seed=()=>readJsonSafe(path.join(root,'defaults','authority-models.json'));
const age=(now,time,unit)=>time?(now-Date.parse(time))/unit:Infinity;
const resolveAuthorityTtlHours=(overrideHours,overrideDays,cfg)=>{
  if(Number.isFinite(Number(overrideHours))&&Number(overrideHours)>0)return Number(overrideHours);
  if(Number.isFinite(Number(overrideDays))&&Number(overrideDays)>0)return Number(overrideDays)*24;
  if(Number.isFinite(Number(cfg?.authorityTtlHours))&&Number(cfg.authorityTtlHours)>0)return Number(cfg.authorityTtlHours);
  if(Number.isFinite(Number(cfg?.authorityTtlDays))&&Number(cfg.authorityTtlDays)>0)return Number(cfg.authorityTtlDays)*24;
  return DEFAULT_AUTHORITY_TTL_HOURS;
};
const resolveFxTtlHours=(overrideHours,cfg)=>{
  if(Number.isFinite(Number(overrideHours))&&Number(overrideHours)>0)return Number(overrideHours);
  if(Number.isFinite(Number(cfg?.fxTtlHours))&&Number(cfg.fxTtlHours)>0)return Number(cfg.fxTtlHours);
  return DEFAULT_FX_TTL_HOURS;
};

export function getAdvisorCacheStatus({globalDir=globalPath(),authorityTtlHours,authorityTtlDays,fxTtlHours,quotaTtlMinutes,budgetMode,currency,lang,fxRate,providers,channels,relays,nowMs=Date.now()}={}) {
  const cfg=loadGuardConfig({globalDir}).advisor||{};
  const activeLang=resolveLang({language:lang,globalDir});
  const msg=(key,vars)=>t('advisor.'+key,vars,activeLang);
  const effAuthHours=resolveAuthorityTtlHours(authorityTtlHours,authorityTtlDays,cfg);
  const effFxHours=resolveFxTtlHours(fxTtlHours,cfg);
  const effQuotaMins=Number.isFinite(Number(quotaTtlMinutes))&&Number(quotaTtlMinutes)>0
    ?Number(quotaTtlMinutes)
    :(Number.isFinite(Number(cfg.quotaTtlMinutes))&&Number(cfg.quotaTtlMinutes)>0?Number(cfg.quotaTtlMinutes):30);
  const resolvedBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const resolvedCurrency=resolveDefaultCurrency({currency:currency??cfg.display?.currency,lang:activeLang,globalDir});
  const lockedFx=fxRate!==undefined?fxRate:(cfg.display?.fxRate??null);
  const resolvedProviders=resolveProviders({
    baseProviders:cfg.providers,
    legacyChannels:cfg.channels,
    legacyRelays:cfg.relays,
    overrideProviders:providers,
    overrideChannels:channels,
    overrideRelays:relays,
  });
  const cache=readJsonSafe(cacheFile(globalDir),{});
  const seedData=seed();
  const {authority,source}=resolveBestAuthority(cache?.authority,seedData);
  const updatedAt=authority.fetchedAt||authority.updatedAt;
  const ageHours=age(nowMs,updatedAt,3600000);
  const ageDays=ageHours/24;
  const fx=getCachedFxStatus({globalDir,lockedRate:lockedFx,ttlHours:effFxHours,nowMs});
  const fetchedAt=cache?.quotas?.fetchedAt||null;
  const ageMinutes=age(nowMs,fetchedAt,60000);
  const activeProviders=resolvedProviders.filter(p=>p.enabled);
  const hasSubscription=activeProviders.some(p=>p.kind==='subscription');
  const summary=resolvedProviders.filter(p=>p.enabled||['antigravity','codex','claude','deepseek'].includes(p.id.toLowerCase())).map(p=>{
    if(!p.enabled)return msg('disabled',{id:p.id});
    if(p.kind==='relay')return msg('relaySummary',{name:p.name,rules:p.allowModels.length?msg('ruleCount',{count:p.allowModels.length}):msg('allModels')});
    if(p.kind==='payg')return msg('paygSummary',{name:p.name});
    const q=cache?.quotas?.hosts?.[p.quotaHost||p.id.toLowerCase()];
    const pPlan=p.plan||(q?.plan&&String(q.plan).toLowerCase()!=='unknown'?String(q.plan).toLowerCase():null);
    const label=pPlan?`${p.name}(${formatPlanName(pPlan)})`:p.name;
    return `${label}: `+(q?[q.left5h,q.leftWeek].filter(Number.isFinite).join('/')+'%':msg('unavailable'));
  }).join(msg('separator'));
  return {
    budgetMode:resolvedBudget,
    display:{language:activeLang,currency:resolvedCurrency,fxRate:fx.rate,fxSource:fx.source},
    ttl:{authorityHours:effAuthHours,fxHours:effFxHours,quotaMinutes:effQuotaMins},
    providers:resolvedProviders,
    authority:{source,seedAgeDays:age(nowMs,seedData.updatedAt,86400000),updatedAt,ageHours,ageDays,ttlHours:effAuthHours,stale:!Number.isFinite(ageHours)||ageHours>=effAuthHours},
    fx,
    quotas:{
      fetchedAt,
      ageMinutes,
      ttlMinutes:effQuotaMins,
      stale:hasSubscription?(!Number.isFinite(ageMinutes)||ageMinutes>=effQuotaMins):false,
      summary,
    },
  };
}

export async function recommendPlan({
  task='standard',
  roles,
  includeFrontend=false,
  includeTester=false,
  currentModel,
  managerHostAffinityBonus,
  projectRoot='',
  forceRefresh=false,
  forceRefreshAuthority=false,
  forceRefreshQuotas=false,
  forceRefreshFx=false,
  globalDir=globalPath(),
  authorityTtlHours,
  authorityTtlDays,
  fxTtlHours,
  quotaTtlMinutes,
  lowQuotaWarnPercent,
  budgetMode,
  currency,
  lang,
  fxRate,
  providers,
  channels,
  relays,
  feedUrl,
  fxFeedUrl,
  probeQuotasImpl=probeLocalQuotas,
  fetchAuthorityImpl,
  fetchFxImpl,
  nowMs=Date.now(),
}={}) {
  const cfg={
    authorityTtlHours:DEFAULT_AUTHORITY_TTL_HOURS,
    fxTtlHours:DEFAULT_FX_TTL_HOURS,
    quotaTtlMinutes:30,
    lowQuotaWarnPercent:20,
    networkTimeoutMs:5000,
    quotaTimeoutMs:12000,
    authorityFeedUrl:DEFAULT_AUTHORITY_FEED_URL,
    fxFeedUrl:DEFAULT_FX_FEED_URL,
    budgetMode:'balanced',
    managerHostAffinityBonus:DEFAULT_MANAGER_HOST_AFFINITY_BONUS,
    display:{language:'auto',currency:'auto',fxRate:null},
    ...loadGuardConfig({globalDir}).advisor,
  };
  const effAuthHours=resolveAuthorityTtlHours(authorityTtlHours,authorityTtlDays,cfg);
  const effFxHours=resolveFxTtlHours(fxTtlHours,cfg);
  const effQuotaMins=Number.isFinite(Number(quotaTtlMinutes))&&Number(quotaTtlMinutes)>0?Number(quotaTtlMinutes):cfg.quotaTtlMinutes;
  lowQuotaWarnPercent??=cfg.lowQuotaWarnPercent;
  const rawAffinity=managerHostAffinityBonus!==undefined?managerHostAffinityBonus:cfg.managerHostAffinityBonus;
  const effHostAffinityBonus=Number.isFinite(Number(rawAffinity))
    ?Math.round(Math.max(0,Math.min(10,Number(rawAffinity)))*100)/100
    :DEFAULT_MANAGER_HOST_AFFINITY_BONUS;
  const activeBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const activeLang=resolveLang({language:lang,globalDir});
  const msg=(key,vars)=>t('advisor.'+key,vars,activeLang);
  const activeCurrency=resolveDefaultCurrency({currency:currency??cfg.display?.currency,lang:activeLang,globalDir});
  const lockedFx=fxRate!==undefined?fxRate:(cfg.display?.fxRate??null);
  const resolvedProviders=resolveProviders({
    baseProviders:cfg.providers,
    legacyChannels:cfg.channels,
    legacyRelays:cfg.relays,
    overrideProviders:providers,
    overrideChannels:channels,
    overrideRelays:relays,
  });
  const activeProviders=resolvedProviders.filter(p=>p.enabled);
  const activeSubHosts=new Set(activeProviders.filter(p=>p.kind==='subscription').map(p=>(p.quotaHost||p.id).toLowerCase()));

  task=/简单|轻|light/i.test(task)?'light':/复杂|重|大型|heavy/i.test(task)?'heavy':'standard';
  const baseRoles=roles===undefined?defaultRolesForTask(task):(Array.isArray(roles)?roles:[]);
  const rawTokens=[...baseRoles,...(includeFrontend?['frontend']:[]),...(includeTester?['tester']:[])];
  const seenRoleKeys=new Set();
  const requestedEntries=[];
  const unknownRoles=[];
  for(const raw of rawTokens){
    const parsed=parseRoleToken(raw);
    if(!parsed)continue;
    if(!parsed.archetype){
      if(!unknownRoles.includes(parsed.key))unknownRoles.push(parsed.key);
      continue;
    }
    if(seenRoleKeys.has(parsed.key))continue;
    seenRoleKeys.add(parsed.key);
    requestedEntries.push(parsed);
  }

  const status=getAdvisorCacheStatus({
    globalDir,
    authorityTtlHours:effAuthHours,
    fxTtlHours:effFxHours,
    quotaTtlMinutes:effQuotaMins,
    budgetMode:activeBudget,
    currency:activeCurrency,
    lang:activeLang,
    fxRate:lockedFx,
    providers:resolvedProviders,
    nowMs,
  });
  const [{data,...authorityMeta},fxMeta]=await Promise.all([
    loadAuthorityMatrix({
      globalDir,
      ttlHours:effAuthHours,
      forceRefresh:forceRefresh||forceRefreshAuthority,
      feedUrl:feedUrl??cfg.authorityFeedUrl,
      timeoutMs:cfg.networkTimeoutMs,
      fetchImpl:fetchAuthorityImpl??globalThis.fetch,
      nowMs,
    }),
    loadFxRate({
      globalDir,
      lockedRate:lockedFx,
      feedUrl:fxFeedUrl??cfg.fxFeedUrl,
      ttlHours:effFxHours,
      forceRefresh:forceRefresh||forceRefreshFx,
      timeoutMs:cfg.networkTimeoutMs,
      fetchImpl:fetchFxImpl??globalThis.fetch,
      nowMs,
    }),
  ]);
  const activeFxRate=fxMeta.rate;
  const outputWeight=Number(data?.pricingBasis?.outputWeight)||DEFAULT_OUTPUT_WEIGHT;
  const baselineBlendedUsd=Number(data?.pricingBasis?.baselineBlendedUsd)||DEFAULT_BASELINE_BLENDED_USD;

  const hasSubscription=activeSubHosts.size>0;
  let quotas=readJsonSafe(cacheFile(globalDir),{})?.quotas;
  const warnings=[];
  if(unknownRoles.length)warnings.push(msg('unknownRoles',{roles:unknownRoles.join(', ')}));
  if(!hasSubscription){
    quotas={fetchedAt:new Date(nowMs).toISOString(),hosts:{},available:false,skipped:true,warnings:[]};
  }else if(!quotas||status.quotas.stale||forceRefresh||forceRefreshQuotas){
    try{quotas=await probeQuotasImpl({timeoutMs:cfg.quotaTimeoutMs,lang:activeLang,globalDir});quotas={...quotas,fetchedAt:new Date(nowMs).toISOString()};}
    catch{quotas={fetchedAt:new Date(nowMs).toISOString(),hosts:{},available:false,warnings:[msg('quotaFailed')]};}
    try{writeJsonAtomic(cacheFile(globalDir),{...readJsonSafe(cacheFile(globalDir),{}),schemaVersion:2,quotas});}catch{warnings.push(msg('quotaCacheFailed'));}
  }
  if(Array.isArray(quotas?.warnings)){
    for(const w of quotas.warnings){
      const m=String(w||'').match(/^([a-z0-9_-]+)\s+(?:配额未探测|quota unavailable)$/i);
      if(m&&!activeSubHosts.has(m[1].toLowerCase()))continue;
      warnings.push(m?t('quota.unavailable',{host:m[1]},activeLang):w===t('advisor.quotaFailed',{},'zh')||w===t('advisor.quotaFailed',{},'en')?msg('quotaFailed'):w);
    }
  }
  if(authorityMeta.fallbackReason){authorityMeta.fallbackReason=msg('authorityFallback');warnings.push(authorityMeta.fallbackReason);}
  authorityMeta.updatedAt=data.fetchedAt||data.updatedAt;
  authorityMeta.seedAgeDays=age(nowMs,seed()?.updatedAt,86400000);
  if(authorityMeta.source==='seed'&&authorityMeta.ageDays>90)warnings.push(msg('staleSeed',{days:Math.floor(authorityMeta.ageDays)}));
  if(fxMeta.fallbackReason){fxMeta.fallbackReason=msg('fxFallback');if(forceRefresh||forceRefreshFx)warnings.push(fxMeta.fallbackReason);}

  let contract;
  try{if(projectRoot)contract=loadProjectContract(projectRoot);}catch{warnings.push(msg('invalidContract'));}
  const normalizedCurrentModel=currentModel?normalizeModelId(currentModel,data.models,activeProviders):null;
  const recommendationsByKey=new Map();
  const closeCandidatesByKey=new Map();
  let executor;

  const scoreRouteForModel=(m,role,archetype,provider)=>{
    const roleScore=Object.entries(weights[archetype]).reduce((n,[k,w])=>n+w*(Number(m.scores?.[k])||0),0);
    const officialPricing=getModelOfficialPricing(m);
    const officialRelCost=blendedUsd(officialPricing,activeFxRate,outputWeight)/baselineBlendedUsd;
    const derivedTier=deriveCostTier(officialRelCost);
    const displayId=resolveProviderAlias(provider,m,data.models);
    const channelLabel=provider.kind==='relay'?msg('relay',{name:provider.name}):provider.name;
    let penalty=0;
    let quotaAdj=0;
    let costAdj=0;
    let effectiveRelCost=officialRelCost;
    let multiplier=null;
    let quotaKnown=false;
    let quotaLabel='';
    let priceHint='';
    let plan=null;
    let poolWeight=null;

    if(provider.kind==='subscription'){
      const hostKey=(provider.quotaHost||provider.id).toLowerCase();
      const quota=quotas?.hosts?.[hostKey];
      const values=[quota?.left5h,quota?.leftWeek].filter(Number.isFinite);
      quotaKnown=values.length>0;
      const minLeft=quotaKnown?Math.min(...values):Infinity;
      const probedPlan=quota?.plan&&String(quota.plan).toLowerCase()!=='unknown'?String(quota.plan).toLowerCase():null;
      const effectivePlan=provider.plan||probedPlan||null;
      const knownPlanWeight=effectivePlan&&Object.prototype.hasOwnProperty.call(PLAN_POOL_WEIGHTS,effectivePlan)?PLAN_POOL_WEIGHTS[effectivePlan]:undefined;
      const hostScale=Object.prototype.hasOwnProperty.call(HOST_PLAN_SCALE,hostKey)?HOST_PLAN_SCALE[hostKey]:1.0;
      const scaledPlanWeight=knownPlanWeight!==undefined?Math.round(Math.max(0.2,Math.min(10,knownPlanWeight*hostScale))*100)/100:undefined;
      const effectivePoolWeight=provider.poolWeight??scaledPlanWeight??1.0;
      const hasExplicitPlanOrWeight=Boolean(scaledPlanWeight!==undefined||provider.poolWeight!==undefined);
      plan=effectivePlan;
      poolWeight=effectivePoolWeight;
      penalty=minLeft<10?18:minLeft<lowQuotaWarnPercent?10:0;
      const isWorkhorseSub=WORKHORSE_CODING_ROLES.has(archetype);
      let midQuota=false;
      const calcSubScale=isMid=>{
        if(activeBudget==='saver')return isMid?1.0:0.75;
        if(activeBudget==='balanced'&&isWorkhorseSub)return isMid?0.95:0.75;
        return isMid?0.65:0.35;
      };
      let subScale=calcSubScale(false);
      if(penalty>0){
        quotaAdj=-penalty;
        midQuota=quotaKnown&&minLeft<50;
        subScale=calcSubScale(midQuota);
      }else if(quotaKnown){
        const effectiveHeadroom=(minLeft/100)*effectivePoolWeight;
        if(hasExplicitPlanOrWeight){
          // Gentle tie-breaker: favors more durable pools on comparable models without overriding quality/value.
          const durabilityDelta=Math.max(-0.8,Math.min(1.2,Math.log2(Math.max(0.15,effectiveHeadroom))*0.55));
          quotaAdj=Number((1.5+durabilityDelta).toFixed(2));
        }else{
          quotaAdj=1.5;
        }
        midQuota=minLeft<30||(minLeft<50&&effectiveHeadroom<0.85);
        subScale=calcSubScale(midQuota);
      }else{
        if(hasExplicitPlanOrWeight){
          quotaAdj=Number((0.8+Math.max(-0.35,Math.min(0.6,Math.log2(Math.max(0.2,effectivePoolWeight))*0.3))).toFixed(2));
        }else{
          quotaAdj=0.8;
        }
        subScale=calcSubScale(false);
      }
      costAdj=calcCostAdj(officialRelCost,archetype,task,activeBudget,subScale);
      const rawQuotaLabel=quotaKnown
        ?values.join('/')+'%'+(penalty?msg('lowQuota'):midQuota?msg('midQuota'):'')
        :(['antigravity','antigravity-claude'].includes(hostKey)&&quotas?.agyCliInstalled===false
          ?msg('subscriptionNeedsAgy'):msg('subscriptionUnknown'));
      quotaLabel=effectivePlan?`${formatPlanName(effectivePlan)} · ${rawQuotaLabel}`:rawQuotaLabel;
    }else{
      const customPrice=resolveProviderPricingOverride(provider,m,data.models);
      let effectivePricing;
      if(customPrice){
        effectivePricing=customPrice;
        multiplier=null;
      }else{
        multiplier=resolveProviderMultiplier(provider,m,data.models);
        effectivePricing={
          input:officialPricing.input*multiplier,
          output:officialPricing.output*multiplier,
          currency:officialPricing.currency,
        };
      }
      effectiveRelCost=blendedUsd(effectivePricing,activeFxRate,outputWeight)/baselineBlendedUsd;
      costAdj=calcCostAdj(effectiveRelCost,archetype,task,activeBudget,1);
      priceHint=formatPriceHint(effectivePricing,activeCurrency,activeFxRate);
      if(provider.kind==='relay'){
        quotaLabel=customPrice
          ?msg('relayActual',{price:priceHint})
          :msg('relayPayg',{multiplier,price:priceHint});
      }else{
        quotaLabel=customPrice
          ?msg('paygActual',{price:priceHint})
          :multiplier!==1
            ?msg('paygMultiplier',{multiplier,price:priceHint})
            :msg('payg',{price:priceHint});
      }
    }

    const execFamily=executor?.family||null;
    const crossFamilyBonus=archetype==='auditor'&&execFamily&&m.family!==execFamily?3:0;
    const hostAffinityBonus=archetype==='manager'&&normalizedCurrentModel&&m.id===normalizedCurrentModel&&penalty===0?effHostAffinityBonus:0;
    const score=roleScore+costAdj+quotaAdj+crossFamilyBonus+hostAffinityBonus;
    const reason=hostAffinityBonus>0
      ?(provider.kind==='relay'
        ?msg('relayReasonAffinity',{name:provider.name,score:score.toFixed(1),bonus:hostAffinityBonus})
        :msg('reasonAffinity',{score:score.toFixed(1),bonus:hostAffinityBonus}))
      :(provider.kind==='relay'
        ?msg('relayReason',{name:provider.name,score:score.toFixed(1)})
        :msg('reason',{score:score.toFixed(1)}));
    return {
      ...m,
      host:modelOfficialHost(m),
      costTier:derivedTier,
      canonicalId:m.id,
      displayId,
      providerId:provider.id,
      providerName:provider.name,
      channelLabel,
      relayId:provider.kind==='relay'?provider.id:null,
      relayName:provider.kind==='relay'?provider.name:null,
      multiplier,
      role,
      archetype,
      plan,
      poolWeight,
      billingMode:provider.kind,
      quotaKnown,
      effectiveRelCost:Number(effectiveRelCost.toFixed(3)),
      score,
      roleScore,
      costAdj,
      quotaAdj,
      crossFamilyBonus,
      hostAffinityBonus,
      penalty,
      quotaLabel,
      costHint:priceHint||quotaLabel,
      locked:false,
      reason,
    };
  };

  const execEntries=requestedEntries.filter(e=>e.archetype==='executor');
  const auditorEntries=requestedEntries.filter(e=>e.archetype==='auditor');
  const otherEntries=requestedEntries.filter(e=>e.archetype!=='executor'&&e.archetype!=='auditor');
  const syntheticExec=execEntries.length===0&&auditorEntries.length>0?[{key:'executor',archetype:'executor',synthetic:true}]:[];
  const evalOrder=[...execEntries,...syntheticExec,...otherEntries,...auditorEntries];

  for(const entry of evalOrder){
    const role=entry.key;
    const archetype=entry.archetype;
    if(!weights[archetype])continue;
    const spec=contract?.roles?.[role];
    const lock=spec?.model&&spec.model!=='inherit'?spec.model:spec?.hostModel&&spec.hostModel!=='inherit'?spec.hostModel:null;
    const execIds=new Set([executor?.id,executor?.canonicalId].filter(Boolean).map(s=>s.toLowerCase()));
    const bestForModel=m=>{
      const matched=activeProviders.filter(p=>providerAllowsModel(p,m,data.models));
      if(!matched.length)return null;
      // Same-model precedence: non-alert subscription always beats extra-spend payg/relay;
      // once subscription enters low-quota alert (penalty > 0), relay competes freely and takes over.
      const isUsableSub=r=>r.billingMode==='subscription'&&r.penalty===0;
      const scored=matched.map(p=>scoreRouteForModel(m,role,archetype,p)).sort((a,b)=>{
        const au=isUsableSub(a),bu=isUsableSub(b);
        if(au!==bu)return au?-1:1;
        if(au&&bu&&a.quotaKnown!==b.quotaKnown)return a.quotaKnown?-1:1;
        return b.score-a.score||a.effectiveRelCost-b.effectiveRelCost||String(a.providerId||'').localeCompare(String(b.providerId||''));
      });
      return scored[0];
    };
    const candidates=data.models
      .filter(m=>archetype!=='auditor'||!execIds.has(m.id.toLowerCase()))
      .map(bestForModel)
      .filter(Boolean)
      .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));

    let chosen;
    if(lock){
      const mappedId=normalizeModelId(lock,data.models,activeProviders);
      const isSelfAudit=archetype==='auditor'&&(execIds.has(lock.toLowerCase())||(mappedId&&execIds.has(mappedId.toLowerCase())));
      if(isSelfAudit){warnings.push(msg('conflict'));chosen=null;}
      else{
        const known=mappedId?data.models.find(m=>m.id===mappedId):null;
        const hit=known?candidates.find(m=>m.id===known.id):null;
        const offHost=known?modelOfficialHost(known):String(spec.cli||'').toLowerCase();
        const disabledMatch=known&&!hit&&resolvedProviders.some(p=>!p.enabled&&(p.id.toLowerCase()===offHost||providerAllowsModel(p,known,data.models)));
        if(!hit&&known){
          warnings.push(msg(disabledMatch?'lockedDisabled':'lockedUnavailable',{role,model:lock}));
        }
        const lockBilling=hit?.billingMode||(disabledMatch?'disabled':'unconfigured');
        let fallbackLabel=msg('fallbackUnavailable');
        if(disabledMatch)fallbackLabel=msg('fallbackDisabled');
        else if(known){
          const q=quotas?.hosts?.[offHost];
          const values=[q?.left5h,q?.leftWeek].filter(Number.isFinite);
          if(values.length)fallbackLabel=values.join('/')+'%';
        }
        const aliasNote=known&&lock.toLowerCase()!==known.id.toLowerCase()?msg('mapped',{model:known.id}):'';
        chosen={
          ...(hit||known||{id:lock,host:spec.cli||'contract'}),
          id:lock,
          displayId:lock,
          canonicalId:known?.id||lock,
          host:hit?.host||offHost||spec.cli||'contract',
          channelLabel:hit?.channelLabel||offHost||spec.cli||'contract',
          quotaLabel:hit?.quotaLabel||fallbackLabel,
          billingMode:lockBilling,
          role,
          archetype,
          locked:true,
          reason:msg('locked')+aliasNote,
        };
      }
    }else chosen=candidates[0]||null;
    if(!executor&&archetype==='executor')executor=chosen;
    if(!entry.synthetic){
      recommendationsByKey.set(role,chosen);
      if(!lock&&candidates.length>=3){
        const topScore=candidates[0].score;
        const close=candidates.filter(c=>topScore-c.score<=1+1e-9);
        if(close.length>=3){
          closeCandidatesByKey.set(role,close.map((c,idx)=>({
            rank:idx+1,
            id:c.id,
            displayId:c.displayId||c.id,
            canonicalId:c.canonicalId||c.id,
            channelLabel:c.channelLabel||c.host,
            costTier:c.costTier||'',
            roleScore:Number(c.roleScore.toFixed(2)),
            costAdj:Number(c.costAdj.toFixed(2)),
            quotaAdj:Number(c.quotaAdj.toFixed(2)),
            crossFamilyBonus:c.crossFamilyBonus||0,
            hostAffinityBonus:c.hostAffinityBonus||0,
            score:Number(c.score.toFixed(2)),
            delta:Number((c.score-topScore).toFixed(2)),
            costHint:c.quotaLabel||c.costHint||'',
          })));
        }
      }
      if(chosen?.penalty)warnings.push(msg('warningLowQuota',{role,model:chosen.id}));
    }
  }
  const recommendations={};
  const closeCandidates={};
  for(const entry of requestedEntries){
    recommendations[entry.key]=recommendationsByKey.get(entry.key)??null;
    if(closeCandidatesByKey.has(entry.key))closeCandidates[entry.key]=closeCandidatesByKey.get(entry.key);
  }
  return {
    task,
    budgetMode:activeBudget,
    currentModel:normalizedCurrentModel||null,
    display:{language:activeLang,currency:activeCurrency,fxRate:activeFxRate,fxSource:fxMeta.source},
    ttl:{authorityHours:effAuthHours,fxHours:effFxHours,quotaMinutes:effQuotaMins},
    providers:resolvedProviders,
    authorityMeta,
    fxMeta,
    quotaMeta:quotas,
    recommendations,
    closeCandidates,
    warnings,
  };
}

export function formatPlanMarkdown(result,{lang}={}) {
  const activeLang=resolveLang({language:lang??result?.display?.language});
  const msg=(key,vars)=>t('advisor.'+key,vars,activeLang);
  const authority=result.authorityMeta||{};
  const quota=result.quotaMeta||{};
  const subProviders=(result.providers||[]).filter(p=>p.enabled&&p.kind==='subscription');
  const pools=[...new Set(subProviders.map(p=>p.quotaHost||p.id))].map(host=>{
    const q=quota.hosts?.[host];
    const p=subProviders.find(sp=>(sp.quotaHost||sp.id)===host);
    const pPlan=p?.plan||(q?.plan&&String(q.plan).toLowerCase()!=='unknown'?String(q.plan).toLowerCase():null);
    const hostLabel=pPlan?`${host}(${formatPlanName(pPlan)})`:host;
    const values=[q?.left5h,q?.leftWeek].filter(Number.isFinite);
    return `${hostLabel} ${values.length?values.join('/')+'%':(['antigravity','antigravity-claude'].includes(host)&&quota.agyCliInstalled===false?msg('needsAgyShort'):msg('unavailable'))}`;
  });
  const recEntries=Object.entries(result.recommendations||{});
  const lines=[
    msg('statusBanner',{
      source:authority.source||msg('unknown'),
      date:authority.updatedAt?.slice(0,10)||msg('unknownDate'),
      age:Number.isFinite(authority.ageDays)?msg('days',{days:Math.floor(authority.ageDays)}):msg('unknownAge'),
      fxRate:result.display?.fxRate??msg('unknown'),
      fxSource:result.display?.fxSource||msg('unknown'),
      pools:pools.join(msg('separator'))||msg('none'),
      budget:result.budgetMode,
    }),
    '',
    msg('tableHeader'),
    '| --- | --- | --- | --- | --- |',
    ...recEntries.map(([role,r])=>{
      const modelText=r?(r.displayId&&r.displayId!==r.canonicalId&&!r.locked?`${r.displayId} (${r.canonicalId})`:r.displayId||r.id):msg('noModel');
      const routeText=r?[r.channelLabel||r.host,r.costTier].filter(Boolean).join('/'):'—';
      return '| '+[role,modelText,routeText,r?.quotaLabel||'—',r?.reason||msg('resolveConflict')].join(' | ')+' |';
    }),
  ];
  if(result.task==='light'&&recEntries.length===1&&recEntries[0][0]==='manager'){
    lines.push('',msg('lightDirectNote'));
  }
  const closeMap=result.closeCandidates||{};
  for(const [role,list] of Object.entries(closeMap)){
    if(!Array.isArray(list)||list.length<3)continue;
    lines.push('','',msg('closeTitle',{role,count:list.length}));
    lines.push(msg('closeHeader'));
    lines.push('| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |');
    for(const c of list){
      const modelText=c.displayId&&c.displayId!==c.canonicalId?`${c.displayId} (${c.canonicalId})`:c.displayId||c.id;
      const routeText=[c.channelLabel,c.costTier].filter(Boolean).join('/');
      const costText=c.costAdj===0?'0':(c.costAdj>0?'+':'')+c.costAdj.toFixed(2);
      const extraParts=[];
      if(c.quotaAdj)extraParts.push((c.quotaAdj>0?'+':'')+c.quotaAdj.toFixed(2));
      if(c.crossFamilyBonus)extraParts.push(`+${c.crossFamilyBonus}(${msg('crossFamily')})`);
      if(c.hostAffinityBonus)extraParts.push(`+${c.hostAffinityBonus}(${msg('activeChat')})`);
      const extraText=extraParts.length?extraParts.join(' / '):'0';
      const deltaText=c.rank===1?'0.00':c.delta.toFixed(2);
      lines.push('| '+[c.rank,`\`${modelText}\``,routeText,c.roleScore.toFixed(2),costText,extraText,`**${c.score.toFixed(2)}**`,deltaText,c.costHint||'—'].join(' | ')+' |');
    }
  }
  for(const w of result.warnings||[])lines.push('- '+w);
  return lines.join('\n');
}

const parseRolesArg=raw=>raw?String(raw).split(/[,\s]+/).map(s=>s.trim()).filter(Boolean):undefined;
if(direct(import.meta.url)){
  const has=x=>process.argv.includes(x);
  const sub=process.argv[2];
  const cliLang=resolveLang({language:arg('--lang')});
  if(!sub||sub==='--help'||sub==='-h'){
    console.log(t('advisor.help',{},cliLang));
  }else if(sub!=='status'&&sub!=='recommend'){
    console.error(t('advisor.unknownSubcommand',{sub},cliLang));
    process.exitCode=1;
  }else{
    const parsedRoles=parseRolesArg(arg('--roles'));
    const result=sub==='status'
      ?getAdvisorCacheStatus({currency:arg('--currency'),lang:arg('--lang')})
      :await recommendPlan({
        task:arg('--task'),
        budgetMode:arg('--budget'),
        currentModel:arg('--current-model'),
        currency:arg('--currency'),
        lang:arg('--lang'),
        ...(parsedRoles?{roles:parsedRoles}:{}),
        projectRoot:arg('--project'),
        includeFrontend:has('--frontend'),
        includeTester:has('--tester'),
        forceRefresh:has('--refresh'),
        forceRefreshAuthority:has('--refresh-authority'),
        forceRefreshQuotas:has('--refresh-quotas'),
        forceRefreshFx:has('--refresh-fx'),
      });
    console.log(has('--json')||sub==='status'?JSON.stringify(result,null,2):formatPlanMarkdown(result,{lang:arg('--lang')}));
  }
}
