import path from 'node:path';
import {readJsonSafe,writeJsonAtomic,loadProjectContract} from './contract.mjs';
import {root,globalPath,loadGuardConfig,direct,arg} from './runtime-config.mjs';
import {loadAuthorityMatrix,validModels} from './authority.mjs';
import {probeLocalQuotas} from './quotas.mjs';
const weights={manager:{arch:.45,chat:.35,agent:.2},architect:{arch:.55,code:.25,fix:.2},frontend:{ui:.6,edit:.25,chat:.15},executor:{code:.4,edit:.3,agent:.3},tester:{fix:.45,code:.35,agent:.2},auditor:{fix:.45,arch:.3,code:.25}};
const DEFAULT_CHANNELS={antigravity:'subscription',codex:'subscription',claude:'subscription',deepseek:'payg'};
const VALID_CHANNEL_MODES=new Set(['subscription','payg','disabled']);
const VALID_BUDGET_MODES=new Set(['saver','balanced','quality']);
const BLEND_BY_BUDGET={
  saver:{light:.35,standard:.55,heavy:.8},
  balanced:{light:.55,standard:.75,heavy:.9},
  quality:{light:.8,standard:.9,heavy:.95},
};
const resolveBudgetMode=v=>{
  const s=String(v||'').trim().toLowerCase();
  return VALID_BUDGET_MODES.has(s)?s:'balanced';
};
const resolveChannels=(base={},override={})=>{
  const merged={...DEFAULT_CHANNELS};
  for(const src of [base,override]){
    if(!src||typeof src!=='object'||Array.isArray(src))continue;
    for(const [k,v] of Object.entries(src)){
      const host=String(k||'').trim().toLowerCase();
      const mode=String(v||'').trim().toLowerCase();
      if(host&&VALID_CHANNEL_MODES.has(mode))merged[host]=mode;
    }
  }
  return merged;
};
const cacheFile=dir=>path.join(dir,'advisor-cache.json');
const seed=()=>readJsonSafe(path.join(root,'defaults','authority-models.json'));
const age=(now,time,unit)=>time?(now-Date.parse(time))/unit:Infinity;
export function getAdvisorCacheStatus({globalDir=globalPath(),authorityTtlDays=7,quotaTtlMinutes=30,budgetMode,channels,nowMs=Date.now()}={}) {
  const cfg=loadGuardConfig({globalDir}).advisor||{};
  const resolvedBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const resolvedChannels=resolveChannels(cfg.channels,channels);
  const cache=readJsonSafe(cacheFile(globalDir),{});
  const authority=validModels(cache?.authority?.models)?cache.authority:seed();
  const updatedAt=authority.fetchedAt||authority.updatedAt;
  const ageDays=age(nowMs,updatedAt,86400000);
  const fetchedAt=cache?.quotas?.fetchedAt||null;
  const ageMinutes=age(nowMs,fetchedAt,60000);
  const hasSubscription=Object.values(resolvedChannels).includes('subscription');
  return {
    budgetMode:resolvedBudget,
    channels:resolvedChannels,
    authority:{updatedAt,ageDays,stale:!Number.isFinite(ageDays)||ageDays>=authorityTtlDays},
    quotas:{
      fetchedAt,
      ageMinutes,
      stale:hasSubscription?(!Number.isFinite(ageMinutes)||ageMinutes>=quotaTtlMinutes):false,
      summary:Object.entries(resolvedChannels).map(([host,mode])=>{
        if(mode==='disabled')return host+': 已禁用';
        if(mode==='payg')return host+': 按量计费';
        const q=cache?.quotas?.hosts?.[host];
        return host+': '+(q?[q.left5h,q.leftWeek].filter(Number.isFinite).join('/')+'%':'未探测');
      }).join('，'),
    },
  };
}
export async function recommendPlan({task='standard',roles=['manager','architect','executor','auditor'],includeFrontend=false,includeTester=false,projectRoot='',forceRefresh=false,forceRefreshAuthority=false,forceRefreshQuotas=false,globalDir=globalPath(),authorityTtlDays,quotaTtlMinutes,lowQuotaWarnPercent,budgetMode,channels,feedUrl,probeQuotasImpl=probeLocalQuotas,fetchAuthorityImpl,nowMs=Date.now()}={}) {
  const cfg={authorityTtlDays:7,quotaTtlMinutes:30,lowQuotaWarnPercent:20,networkTimeoutMs:5000,quotaTimeoutMs:4000,budgetMode:'balanced',channels:DEFAULT_CHANNELS,...loadGuardConfig({globalDir}).advisor};
  authorityTtlDays??=cfg.authorityTtlDays;quotaTtlMinutes??=cfg.quotaTtlMinutes;lowQuotaWarnPercent??=cfg.lowQuotaWarnPercent;
  const activeBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const activeChannels=resolveChannels(cfg.channels,channels);
  task=/简单|轻|light/i.test(task)?'light':/复杂|重|大型|heavy/i.test(task)?'heavy':'standard';
  const requested=[...new Set([...roles,...(includeFrontend?['frontend']:[]),...(includeTester?['tester']:[])])];
  const status=getAdvisorCacheStatus({globalDir,authorityTtlDays,quotaTtlMinutes,budgetMode:activeBudget,channels:activeChannels,nowMs});
  const {data,...authorityMeta}=await loadAuthorityMatrix({globalDir,ttlDays:authorityTtlDays,forceRefresh:forceRefresh||forceRefreshAuthority,feedUrl:feedUrl??cfg.authorityFeedUrl,timeoutMs:cfg.networkTimeoutMs,fetchImpl:fetchAuthorityImpl??globalThis.fetch,nowMs});
  const hasSubscriptionChannel=Object.values(activeChannels).includes('subscription');
  let quotas=readJsonSafe(cacheFile(globalDir),{})?.quotas;
  const warnings=[];
  if(!hasSubscriptionChannel){
    quotas={fetchedAt:new Date(nowMs).toISOString(),hosts:{},available:false,skipped:true,warnings:[]};
  }else if(!quotas||status.quotas.stale||forceRefresh||forceRefreshQuotas){
    try{quotas=await probeQuotasImpl({timeoutMs:cfg.quotaTimeoutMs});quotas={...quotas,fetchedAt:new Date(nowMs).toISOString()};}
    catch{quotas={fetchedAt:new Date(nowMs).toISOString(),hosts:{},available:false,warnings:['配额探测失败']};}
    try{writeJsonAtomic(cacheFile(globalDir),{...readJsonSafe(cacheFile(globalDir),{}),schemaVersion:1,quotas});}catch{warnings.push('配额缓存写入失败');}
  }
  if(Array.isArray(quotas?.warnings)){
    for(const w of quotas.warnings){
      const m=String(w||'').match(/^([a-z0-9_-]+)\s+配额未探测$/i);
      if(m&&activeChannels[m[1].toLowerCase()]&&activeChannels[m[1].toLowerCase()]!=='subscription')continue;
      warnings.push(w);
    }
  }
  if(authorityMeta.fallbackReason)warnings.push(authorityMeta.fallbackReason);
  let contract;
  try{if(projectRoot)contract=loadProjectContract(projectRoot);}catch{warnings.push('项目契约无效');}
  const recommendations={};
  const blend=BLEND_BY_BUDGET[activeBudget][task];
  let executor;
  for(const role of [...(requested.includes('executor')||requested.includes('auditor')?['executor']:[]),...requested.filter(r=>r!=='executor'&&r!=='auditor'),...(requested.includes('auditor')?['auditor']:[])]){
    if(!weights[role])continue;
    const spec=contract?.roles?.[role];
    const lock=spec?.model&&spec.model!=='inherit'?spec.model:spec?.hostModel&&spec.hostModel!=='inherit'?spec.hostModel:null;
    const candidates=data.models.filter(m=>{
      if(role==='auditor'&&m.id===executor?.id)return false;
      const mode=activeChannels[String(m.host||'').toLowerCase()]||'payg';
      return mode!=='disabled';
    }).map(m=>{
      const roleScore=Object.entries(weights[role]).reduce((n,[k,w])=>n+w*(Number(m.scores?.[k])||0),0);
      const billingMode=activeChannels[String(m.host||'').toLowerCase()]||'payg';
      let penalty=0;
      let quotaLabel;
      if(billingMode==='payg'){
        quotaLabel=m.costHint?'按量计费 · '+m.costHint:'按量计费';
      }else{
        const quota=quotas?.hosts?.[m.host];
        const values=[quota?.left5h,quota?.leftWeek].filter(Number.isFinite);
        const minLeft=values.length?Math.min(...values):Infinity;
        penalty=minLeft<10?18:minLeft<lowQuotaWarnPercent?10:0;
        quotaLabel=values.length?values.join('/')+'%'+(penalty?'（额度偏低）':''):'订阅未探测（按权威+性价比）';
      }
      let tierPenalty=0;
      if(activeBudget==='saver'){
        if(m.costTier==='flagship')tierPenalty=task==='light'?10:task==='standard'?6:0;
        else if(m.costTier==='balanced'&&task==='light')tierPenalty=2;
      }else if(activeBudget==='balanced'&&billingMode==='payg'&&m.costTier==='flagship'&&task==='light'){
        tierPenalty=3;
      }
      const score=blend*roleScore+(1-blend)*(Number(m.scores?.value)||0)-penalty-tierPenalty+(role==='auditor'&&executor&&m.family!==executor.family?3:0);
      return {...m,role,billingMode,score,roleScore,penalty,tierPenalty,quotaLabel,locked:false,reason:'能力与性价比综合评分 '+score.toFixed(1)};
    }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
    let chosen;
    if(lock){
      if(role==='auditor'&&lock===executor?.id){warnings.push('审计角色锁定与执行角色冲突，无法独立审计');chosen=null;}
      else{
        const known=data.models.find(m=>m.id===lock);
        const hit=candidates.find(m=>m.id===lock);
        if(!hit&&known&&activeChannels[String(known.host||'').toLowerCase()]==='disabled'){
          warnings.push(role+' 锁定模型 '+lock+' 所属渠道 '+known.host+' 已禁用（仍按契约保留）');
        }
        const hostKey=String(hit?.host||known?.host||spec.cli||'').toLowerCase();
        const lockBilling=activeChannels[hostKey]||'payg';
        const fallbackLabel=lockBilling==='payg'?(known?.costHint?'按量计费 · '+known.costHint:'按量计费'):'订阅未探测（按权威+性价比）';
        chosen={...(hit||known||{id:lock,host:spec.cli||'contract'}),quotaLabel:hit?.quotaLabel||fallbackLabel,billingMode:lockBilling,role,locked:true,reason:'项目契约锁定'};
      }
    }else chosen=candidates[0]||null;
    if(role==='executor')executor=chosen;
    if(requested.includes(role))recommendations[role]=chosen;
    if(chosen?.penalty)warnings.push(role+' '+chosen.id+' 额度偏低');
  }
  return {task,budgetMode:activeBudget,channels:activeChannels,authorityMeta,quotaMeta:quotas,recommendations,warnings};
}
export function formatPlanMarkdown(result) {
  return ['| 角色 | 推荐模型 | 渠道/档位 | 计费/额度状态 | 推荐理由 |','| --- | --- | --- | --- | --- |',...Object.entries(result.recommendations).map(([role,r])=>'| '+[role,r?.id||'无可用模型',r?[r.host,r.costTier].filter(Boolean).join('/'):'—',r?.quotaLabel||'—',r?.reason||'需解决契约冲突'].join(' | ')+' |'),...result.warnings.map(w=>'- '+w)].join('\n');
}
if(direct(import.meta.url)){
  const has=x=>process.argv.includes(x);
  const result=process.argv[2]==='status'?getAdvisorCacheStatus(loadGuardConfig().advisor):await recommendPlan({task:arg('--task'),budgetMode:arg('--budget'),projectRoot:arg('--project'),includeFrontend:has('--frontend'),includeTester:has('--tester'),forceRefresh:has('--refresh'),forceRefreshAuthority:has('--refresh-authority'),forceRefreshQuotas:has('--refresh-quotas')});
  console.log(has('--json')||process.argv[2]==='status'?JSON.stringify(result,null,2):formatPlanMarkdown(result));
}

