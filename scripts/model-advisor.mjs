import path from 'node:path';
import {readJsonSafe,writeJsonAtomic,loadProjectContract} from './contract.mjs';
import {root,globalPath,loadGuardConfig,direct,arg} from './runtime-config.mjs';
import {loadAuthorityMatrix,resolveBestAuthority} from './authority.mjs';
import {probeLocalQuotas} from './quotas.mjs';
const weights={manager:{arch:.45,chat:.35,agent:.2},architect:{arch:.55,code:.25,fix:.2},frontend:{ui:.6,edit:.25,chat:.15},executor:{code:.4,edit:.3,agent:.3},tester:{fix:.45,code:.35,agent:.2},auditor:{fix:.45,arch:.3,code:.25}};
const CORE_HOSTS=new Set(['antigravity','codex','claude','deepseek']);
const DEFAULT_CHANNELS={antigravity:'subscription',codex:'subscription',claude:'subscription',deepseek:'payg',kimi:'disabled',qwen:'disabled',glm:'disabled',minimax:'disabled',hunyuan:'disabled'};
const VALID_CHANNEL_MODES=new Set(['subscription','payg','disabled']);
const VALID_BUDGET_MODES=new Set(['saver','balanced','quality']);
const BLEND_BY_BUDGET={
  saver:{light:.35,standard:.55,heavy:.8},
  balanced:{light:.55,standard:.78,heavy:.9},
  quality:{light:.8,standard:.9,heavy:.95},
};
const HIGH_LEVERAGE_ROLES=new Set(['architect','auditor']);
const FLAGSHIP_PENALTY={
  saver:{light:{workhorse:12,leverage:12},standard:{workhorse:8,leverage:5},heavy:{workhorse:4,leverage:0}},
  balanced:{light:{workhorse:7,leverage:7},standard:{workhorse:4.5,leverage:.5},heavy:{workhorse:.5,leverage:0}},
  quality:{light:{workhorse:1,leverage:1},standard:{workhorse:0,leverage:0},heavy:{workhorse:0,leverage:0}},
};
const resolveCostScale=m=>{
  const rc=Number(m?.relativeCost);
  if(!Number.isFinite(rc)||rc<=0)return 1;
  return Math.max(0.65,Math.min(1.55,0.45+0.275*rc));
};
const resolveTierPenalty=(m,role,task,activeBudget,mult=1)=>{
  const multScale=Math.min(1.5,mult);
  const roleBucket=HIGH_LEVERAGE_ROLES.has(role)?'leverage':'workhorse';
  if(m.costTier==='flagship'){
    const base=FLAGSHIP_PENALTY[activeBudget]?.[task]?.[roleBucket]??0;
    return base>0?base*resolveCostScale(m)*multScale:0;
  }
  if(activeBudget==='saver'&&m.costTier==='balanced'&&task==='light')return 3*multScale;
  return 0;
};
const RELAY_PRICE_WEIGHT={saver:5,balanced:3,quality:1};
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
const sanitizeRelays=list=>{
  if(!Array.isArray(list))return [];
  const out=[];
  for(const raw of list){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))continue;
    const id=String(raw.id||raw.name||'').trim();
    if(!id)continue;
    const name=String(raw.name||id).trim();
    const enabled=raw.enabled!==false;
    const allowModels=Array.isArray(raw.allowModels)?raw.allowModels.map(x=>String(x||'').trim()).filter(Boolean):[];
    const multipliers={};
    if(raw.multipliers&&typeof raw.multipliers==='object'&&!Array.isArray(raw.multipliers)){
      for(const [k,v] of Object.entries(raw.multipliers)){
        const n=Number(v);
        if(k&&Number.isFinite(n)&&n>0)multipliers[String(k).trim().toLowerCase()]=Math.round(Math.max(0.05,Math.min(10,n))*1000)/1000;
      }
    }
    const aliases={};
    if(raw.aliases&&typeof raw.aliases==='object'&&!Array.isArray(raw.aliases)){
      for(const [k,v] of Object.entries(raw.aliases)){
        const kk=String(k||'').trim();const vv=String(v||'').trim();
        if(kk&&vv)aliases[kk]=vv;
      }
    }
    out.push({id,name,enabled,allowModels,multipliers,aliases});
  }
  return out;
};
const FAMILY_ALIASES={gemini:'google',gpt:'openai',claude:'anthropic',deepseek:'deepseek',kimi:'moonshot',qwen:'alibaba',glm:'zhipu',minimax:'minimax',hunyuan:'tencent',hy:'tencent'};
const GROUP_KEYS=new Set(['default','antigravity','codex','claude','deepseek','openai','anthropic','google','gemini','gpt','kimi','moonshot','qwen','alibaba','glm','zhipu','minimax','hunyuan','tencent','hy']);
const canonicalSlug=raw=>String(raw||'')
  .trim()
  .toLowerCase()
  .replace(/\((?:x?high|medium|low|fast|thinking|reasoning|preview|latest)\)/g,' ')
  .replace(/[_\s.]+/g,'-')
  .replace(/-+/g,'-')
  .replace(/-(?:x?high|medium|low|fast|thinking)$/,'')
  .replace(/^-|-$/g,'');
const stripVersionDigits=slug=>slug.replace(/-(?:\d+)(?=-|$)/g,'');
export function normalizeModelId(input,models=[],relays=[]){
  const raw=String(input||'').trim();
  if(!raw)return null;
  const low=raw.toLowerCase();
  const exact=models.find(m=>m.id.toLowerCase()===low);
  if(exact)return exact.id;
  for(const relay of relays){
    for(const [stdId,aliasVal] of Object.entries(relay.aliases||{})){
      if(aliasVal.toLowerCase()===low){
        const hit=models.find(m=>m.id.toLowerCase()===stdId.toLowerCase());
        if(hit)return hit.id;
      }
    }
  }
  const slug=canonicalSlug(raw);
  if(!slug||GROUP_KEYS.has(slug))return null;
  const slugHits=models.filter(m=>canonicalSlug(m.id)===slug);
  if(slugHits.length===1)return slugHits[0].id;
  const bare=stripVersionDigits(slug);
  if(bare&&!GROUP_KEYS.has(bare)){
    const bareHits=models.filter(m=>stripVersionDigits(canonicalSlug(m.id))===bare);
    if(bareHits.length===1)return bareHits[0].id;
  }
  const suffixHits=models.filter(m=>slug.startsWith(canonicalSlug(m.id)+'-'));
  return suffixHits.length===1?suffixHits[0].id:null;
}
const resolveRelayMultiplier=(relay,model,models)=>{
  const map=relay.multipliers||{};
  if(Number.isFinite(map[model.id.toLowerCase()]))return map[model.id.toLowerCase()];
  for(const [k,v] of Object.entries(map)){
    if(GROUP_KEYS.has(k))continue;
    if(normalizeModelId(k,models,[relay])===model.id)return v;
  }
  const fam=String(model.family||'').toLowerCase();
  const host=String(model.host||'').toLowerCase();
  if(fam&&Number.isFinite(map[fam]))return map[fam];
  if(host&&Number.isFinite(map[host]))return map[host];
  for(const [brand,targetFam] of Object.entries(FAMILY_ALIASES)){
    if(targetFam===fam&&Number.isFinite(map[brand]))return map[brand];
  }
  if(Number.isFinite(map.default))return map.default;
  return 1;
};
const resolveRelayAlias=(relay,model,models)=>{
  for(const [k,v] of Object.entries(relay.aliases||{})){
    if(k.toLowerCase()===model.id.toLowerCase()||normalizeModelId(k,models,[relay])===model.id)return v;
  }
  return model.id;
};
const relayAllowsModel=(relay,model,models)=>{
  if(!relay.allowModels||relay.allowModels.length===0)return true;
  const fam=String(model.family||'').toLowerCase();
  const host=String(model.host||'').toLowerCase();
  for(const entry of relay.allowModels){
    const low=entry.toLowerCase();
    if(low==='*'||low==='all')return true;
    if(low===model.id.toLowerCase()||low===fam||low===host||FAMILY_ALIASES[low]===fam)return true;
    if(normalizeModelId(entry,models,[relay])===model.id)return true;
  }
  return false;
};
const cacheFile=dir=>path.join(dir,'advisor-cache.json');
const seed=()=>readJsonSafe(path.join(root,'defaults','authority-models.json'));
const age=(now,time,unit)=>time?(now-Date.parse(time))/unit:Infinity;
export function getAdvisorCacheStatus({globalDir=globalPath(),authorityTtlDays=7,quotaTtlMinutes=30,budgetMode,channels,relays,nowMs=Date.now()}={}) {
  const cfg=loadGuardConfig({globalDir}).advisor||{};
  const resolvedBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const resolvedChannels=resolveChannels(cfg.channels,channels);
  const resolvedRelays=sanitizeRelays(relays??cfg.relays);
  const cache=readJsonSafe(cacheFile(globalDir),{});
  const {authority}=resolveBestAuthority(cache?.authority,seed());
  const updatedAt=authority.fetchedAt||authority.updatedAt;
  const ageDays=age(nowMs,updatedAt,86400000);
  const fetchedAt=cache?.quotas?.fetchedAt||null;
  const ageMinutes=age(nowMs,fetchedAt,60000);
  const hasSubscription=Object.values(resolvedChannels).includes('subscription');
  const relaySummary=resolvedRelays.filter(r=>r.enabled).map(r=>`中转:${r.name}(${r.allowModels.length?r.allowModels.length+'模型':'全模型'})`);
  return {
    budgetMode:resolvedBudget,
    channels:resolvedChannels,
    relays:resolvedRelays,
    authority:{updatedAt,ageDays,stale:!Number.isFinite(ageDays)||ageDays>=authorityTtlDays},
    quotas:{
      fetchedAt,
      ageMinutes,
      stale:hasSubscription?(!Number.isFinite(ageMinutes)||ageMinutes>=quotaTtlMinutes):false,
      summary:[...Object.entries(resolvedChannels).filter(([host,mode])=>CORE_HOSTS.has(host)||mode!=='disabled').map(([host,mode])=>{
        if(mode==='disabled')return host+': 已禁用';
        if(mode==='payg')return host+': 按量计费';
        const q=cache?.quotas?.hosts?.[host];
        return host+': '+(q?[q.left5h,q.leftWeek].filter(Number.isFinite).join('/')+'%':'未探测');
      }),...relaySummary].join('，'),
    },
  };
}
export async function recommendPlan({task='standard',roles=['manager','architect','executor','auditor'],includeFrontend=false,includeTester=false,projectRoot='',forceRefresh=false,forceRefreshAuthority=false,forceRefreshQuotas=false,globalDir=globalPath(),authorityTtlDays,quotaTtlMinutes,lowQuotaWarnPercent,budgetMode,channels,relays,feedUrl,probeQuotasImpl=probeLocalQuotas,fetchAuthorityImpl,nowMs=Date.now()}={}) {
  const cfg={authorityTtlDays:7,quotaTtlMinutes:30,lowQuotaWarnPercent:20,networkTimeoutMs:5000,quotaTimeoutMs:4000,budgetMode:'balanced',channels:DEFAULT_CHANNELS,relays:[],...loadGuardConfig({globalDir}).advisor};
  authorityTtlDays??=cfg.authorityTtlDays;quotaTtlMinutes??=cfg.quotaTtlMinutes;lowQuotaWarnPercent??=cfg.lowQuotaWarnPercent;
  const activeBudget=resolveBudgetMode(budgetMode??cfg.budgetMode);
  const activeChannels=resolveChannels(cfg.channels,channels);
  const activeRelays=sanitizeRelays(relays??cfg.relays).filter(r=>r.enabled);
  task=/简单|轻|light/i.test(task)?'light':/复杂|重|大型|heavy/i.test(task)?'heavy':'standard';
  const rawRequested=[...new Set([...(Array.isArray(roles)?roles:[]).map(r=>String(r||'').trim().toLowerCase()).filter(Boolean),...(includeFrontend?['frontend']:[]),...(includeTester?['tester']:[])])];
  const requested=rawRequested.filter(r=>Boolean(weights[r]));
  const unknownRoles=rawRequested.filter(r=>!weights[r]);
  const status=getAdvisorCacheStatus({globalDir,authorityTtlDays,quotaTtlMinutes,budgetMode:activeBudget,channels:activeChannels,relays:activeRelays,nowMs});
  const {data,...authorityMeta}=await loadAuthorityMatrix({globalDir,ttlDays:authorityTtlDays,forceRefresh:forceRefresh||forceRefreshAuthority,feedUrl:feedUrl??cfg.authorityFeedUrl,timeoutMs:cfg.networkTimeoutMs,fetchImpl:fetchAuthorityImpl??globalThis.fetch,nowMs});
  const hasSubscriptionChannel=Object.values(activeChannels).includes('subscription');
  let quotas=readJsonSafe(cacheFile(globalDir),{})?.quotas;
  const warnings=[];
  if(unknownRoles.length)warnings.push('忽略未知角色: '+unknownRoles.join(', '));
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
  const scoreRouteForModel=(m,role,route)=>{
    const roleScore=Object.entries(weights[role]).reduce((n,[k,w])=>n+w*(Number(m.scores?.[k])||0),0);
    let penalty=0;
    let tierPenalty=0;
    let priceAdj=0;
    let quotaKnown=false;
    let quotaLabel='';
    if(route.type==='relay'){
      const mult=route.multiplier;
      const rawAdj=Math.log2(1/mult)*RELAY_PRICE_WEIGHT[activeBudget];
      priceAdj=Math.max(-12,Math.min(10,rawAdj));
      tierPenalty=resolveTierPenalty(m,role,task,activeBudget,mult);
      const multText=mult===1?'1×':`${mult}×`;
      quotaLabel=`中转按量 · ${multText}`+(m.costHint?` (${m.costHint})`:'');
    }else if(route.type==='payg'){
      tierPenalty=resolveTierPenalty(m,role,task,activeBudget,1);
      quotaLabel=m.costHint?'按量计费 · '+m.costHint:'按量计费';
    }else{
      const quota=quotas?.hosts?.[m.host];
      const values=[quota?.left5h,quota?.leftWeek].filter(Number.isFinite);
      quotaKnown=values.length>0;
      const minLeft=quotaKnown?Math.min(...values):Infinity;
      penalty=minLeft<10?18:minLeft<lowQuotaWarnPercent?10:0;
      if(quotaKnown&&penalty===0)priceAdj=1.5;
      const midQuota=quotaKnown&&minLeft<50;
      const subFactor=activeBudget==='saver'?(midQuota?1.0:0.75):(midQuota?0.65:0.35);
      tierPenalty=resolveTierPenalty(m,role,task,activeBudget,1)*subFactor;
      quotaLabel=quotaKnown?values.join('/')+'%'+(penalty?'（额度偏低）':midQuota?'（中水位节流）':''):'订阅未探测（按权威+性价比）';
    }
    const execFamily=executor?.family||null;
    const crossFamilyBonus=role==='auditor'&&execFamily&&m.family!==execFamily?3:0;
    const valueScore=Number(m.scores?.value)||0;
    const score=blend*roleScore+(1-blend)*valueScore-penalty-tierPenalty+priceAdj+crossFamilyBonus;
    return {
      ...m,
      canonicalId:m.id,
      displayId:route.displayId||m.id,
      channelLabel:route.channelLabel,
      relayId:route.relayId||null,
      relayName:route.relayName||null,
      multiplier:route.multiplier??null,
      role,
      billingMode:route.type,
      quotaKnown,
      score,
      roleScore,
      valueScore,
      crossFamilyBonus,
      penalty,
      tierPenalty,
      priceAdj,
      quotaLabel,
      locked:false,
      reason:route.type==='relay'
        ?`中转(${route.relayName})综合评分 ${score.toFixed(1)}`
        :`能力与性价比综合评分 ${score.toFixed(1)}`,
    };
  };
  const closeCandidates={};
  for(const role of [...(requested.includes('executor')||requested.includes('auditor')?['executor']:[]),...requested.filter(r=>r!=='executor'&&r!=='auditor'),...(requested.includes('auditor')?['auditor']:[])]){
    if(!weights[role])continue;
    const spec=contract?.roles?.[role];
    const lock=spec?.model&&spec.model!=='inherit'?spec.model:spec?.hostModel&&spec.hostModel!=='inherit'?spec.hostModel:null;
    const execIds=new Set([executor?.id,executor?.canonicalId].filter(Boolean).map(s=>s.toLowerCase()));
    const bestForModel=(m)=>{
      const routes=[];
      const hostMode=activeChannels[String(m.host||'').toLowerCase()]||'disabled';
      if(hostMode!=='disabled'){
        routes.push({type:hostMode,channelLabel:m.host,displayId:m.id});
      }
      for(const relay of activeRelays){
        if(!relayAllowsModel(relay,m,data.models))continue;
        routes.push({
          type:'relay',
          relayId:relay.id,
          relayName:relay.name,
          multiplier:resolveRelayMultiplier(relay,m,data.models),
          channelLabel:`中转:${relay.name}`,
          displayId:resolveRelayAlias(relay,m,data.models),
        });
      }
      if(!routes.length)return null;
      const isHealthySub=r=>r.billingMode==='subscription'&&r.quotaKnown&&r.penalty===0;
      const scored=routes.map(r=>scoreRouteForModel(m,role,r)).sort((a,b)=>{
        const ah=isHealthySub(a),bh=isHealthySub(b);
        if(ah!==bh)return ah?-1:1;
        return b.score-a.score||(a.billingMode==='subscription'?-1:b.billingMode==='subscription'?1:0)||(a.multiplier??99)-(b.multiplier??99)||String(a.relayId||'').localeCompare(String(b.relayId||''));
      });
      return scored[0];
    };
    const candidates=data.models
      .filter(m=>role!=='auditor'||!execIds.has(m.id.toLowerCase()))
      .map(bestForModel)
      .filter(Boolean)
      .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
    let chosen;
    if(lock){
      const mappedId=normalizeModelId(lock,data.models,activeRelays);
      const isSelfAudit=role==='auditor'&&(execIds.has(lock.toLowerCase())||(mappedId&&execIds.has(mappedId.toLowerCase())));
      if(isSelfAudit){warnings.push('审计角色锁定与执行角色冲突，无法独立审计');chosen=null;}
      else{
        const known=mappedId?data.models.find(m=>m.id===mappedId):null;
        const hit=known?candidates.find(m=>m.id===known.id):null;
        const hostKey=String(hit?.host||known?.host||spec.cli||'').toLowerCase();
        if(!hit&&known&&activeChannels[hostKey]==='disabled'&&activeRelays.every(r=>!relayAllowsModel(r,known,data.models))){
          warnings.push(role+' 锁定模型 '+lock+' 所属渠道 '+known.host+' 已禁用（仍按契约保留）');
        }
        const lockBilling=hit?.billingMode||activeChannels[hostKey]||'payg';
        let fallbackLabel='订阅未探测（按权威+性价比）';
        if(lockBilling==='disabled')fallbackLabel='渠道已禁用（契约保留）';
        else if(lockBilling==='payg')fallbackLabel=known?.costHint?'按量计费 · '+known.costHint:'按量计费';
        else if(lockBilling==='subscription'){
          const quota=quotas?.hosts?.[hostKey];
          const values=[quota?.left5h,quota?.leftWeek].filter(Number.isFinite);
          if(values.length)fallbackLabel=values.join('/')+'%';
        }
        const aliasNote=known&&lock.toLowerCase()!==known.id.toLowerCase()?`（映射 ${known.id}）`:'';
        chosen={
          ...(hit||known||{id:lock,host:spec.cli||'contract'}),
          id:lock,
          displayId:lock,
          canonicalId:known?.id||lock,
          channelLabel:hit?.channelLabel||known?.host||spec.cli||'contract',
          quotaLabel:hit?.quotaLabel||fallbackLabel,
          billingMode:lockBilling,
          role,
          locked:true,
          reason:'项目契约锁定'+aliasNote,
        };
      }
    }else chosen=candidates[0]||null;
    if(role==='executor')executor=chosen;
    if(requested.includes(role)){
      recommendations[role]=chosen;
      if(!lock&&candidates.length>=3){
        const topScore=candidates[0].score;
        const close=candidates.filter(c=>topScore-c.score<=1+1e-9);
        if(close.length>=3){
          closeCandidates[role]=close.map((c,idx)=>({
            rank:idx+1,
            id:c.id,
            displayId:c.displayId||c.id,
            canonicalId:c.canonicalId||c.id,
            channelLabel:c.channelLabel||c.host,
            costTier:c.costTier||'',
            roleScore:Number(c.roleScore.toFixed(2)),
            valueScore:c.valueScore??(Number(c.scores?.value)||0),
            priceAdj:Number((c.priceAdj||0).toFixed(2)),
            crossFamilyBonus:c.crossFamilyBonus||0,
            penalty:Number((c.penalty||0).toFixed(2)),
            tierPenalty:Number((c.tierPenalty||0).toFixed(2)),
            score:Number(c.score.toFixed(2)),
            delta:Number((c.score-topScore).toFixed(2)),
            costHint:c.quotaLabel||c.costHint||'',
          }));
        }
      }
    }
    if(chosen?.penalty)warnings.push(role+' '+chosen.id+' 额度偏低');
  }
  return {task,budgetMode:activeBudget,channels:activeChannels,relays:activeRelays,authorityMeta,quotaMeta:quotas,recommendations,closeCandidates,warnings};
}
export function formatPlanMarkdown(result) {
  const lines=['| 角色 | 推荐模型 | 渠道/档位 | 计费/额度状态 | 推荐理由 |','| --- | --- | --- | --- | --- |',...Object.entries(result.recommendations).map(([role,r])=>{
    const modelText=r?(r.displayId&&r.displayId!==r.canonicalId&&!r.locked?`${r.displayId} (${r.canonicalId})`:r.displayId||r.id):'无可用模型';
    const chanText=r?[r.channelLabel||r.host,r.costTier].filter(Boolean).join('/'):'—';
    return '| '+[role,modelText,chanText,r?.quotaLabel||'—',r?.reason||'需解决契约冲突'].join(' | ')+' |';
  })];
  const closeMap=result.closeCandidates||{};
  for(const [role,list] of Object.entries(closeMap)){
    if(!Array.isArray(list)||list.length<3)continue;
    lines.push('','',`#### \`${role}\` 候选实测算分表（与第一名相差 ≤ 1.0 分，共 ${list.length} 个）`);
    lines.push('| 排名 | 模型 | 渠道/档位 | 角色分 | 性价比 | 调价/加分 | 惩罚 | 最终分 | 差值 | 计费参考 |');
    lines.push('| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');
    for(const c of list){
      const modelText=c.displayId&&c.displayId!==c.canonicalId?`${c.displayId} (${c.canonicalId})`:c.displayId||c.id;
      const chanText=[c.channelLabel,c.costTier].filter(Boolean).join('/');
      const bonusParts=[];
      if(c.priceAdj)bonusParts.push((c.priceAdj>0?'+':'')+c.priceAdj.toFixed(2));
      if(c.crossFamilyBonus)bonusParts.push(`+${c.crossFamilyBonus}(跨家族)`);
      const bonusText=bonusParts.length?bonusParts.join(' / '):'0';
      const totalPen=Number((c.tierPenalty+c.penalty).toFixed(2));
      const penText=totalPen>0?`-${totalPen.toFixed(2)}`:'0';
      const deltaText=c.rank===1?'0.00':c.delta.toFixed(2);
      lines.push('| '+[c.rank,`\`${modelText}\``,chanText,c.roleScore.toFixed(2),c.valueScore,bonusText,penText,`**${c.score.toFixed(2)}**`,deltaText,c.costHint||'—'].join(' | ')+' |');
    }
  }
  for(const w of result.warnings||[])lines.push('- '+w);
  return lines.join('\n');
}
const parseRolesArg=raw=>raw?String(raw).split(/[,\s]+/).map(s=>s.trim().toLowerCase()).filter(Boolean):undefined;
if(direct(import.meta.url)){
  const has=x=>process.argv.includes(x);
  const sub=process.argv[2];
  if(!sub||sub==='--help'||sub==='-h'){
    console.log('用法: node scripts/model-advisor.mjs <recommend|status> [--task light|standard|heavy] [--budget saver|balanced|quality] [--roles manager,executor,...] [--project "<dir>"] [--frontend] [--tester] [--refresh] [--json]');
  }else if(sub!=='status'&&sub!=='recommend'){
    console.error('未知子命令: '+sub+'（支持 recommend | status）');
    process.exitCode=1;
  }else{
    const parsedRoles=parseRolesArg(arg('--roles'));
    const result=sub==='status'?getAdvisorCacheStatus(loadGuardConfig().advisor):await recommendPlan({task:arg('--task'),budgetMode:arg('--budget'),...(parsedRoles?{roles:parsedRoles}:{}),projectRoot:arg('--project'),includeFrontend:has('--frontend'),includeTester:has('--tester'),forceRefresh:has('--refresh'),forceRefreshAuthority:has('--refresh-authority'),forceRefreshQuotas:has('--refresh-quotas')});
    console.log(has('--json')||sub==='status'?JSON.stringify(result,null,2):formatPlanMarkdown(result));
  }
}

