import {randomUUID} from 'node:crypto';
import {check,getSetting,now,safeText,transaction,withIdempotentTx} from './db.mjs';
import {collectionPolicy,readContract,requireBoundProject} from './policy.mjs';

export const roles=['manager','architect','frontend','executor','tester','auditor'];
export function canonicalHostKey(value) {
  const key=typeof value==='string'?value.trim().toLowerCase():'';
  return key==='claude code'?'claude':key;
}
export function displayHostName(value) {
  const names={antigravity:'Antigravity',codex:'Codex',claude:'Claude Code'};
  const key=canonicalHostKey(value);
  return Object.hasOwn(names,key)?names[key]:value;
}
const roleDimensions={manager:'agent',architect:'arch',frontend:'ui',executor:'code',tester:'fix',auditor:'code'};

// December 2026 offline curation. Scores are comparable 0–100 Studio values.
// Published measurements are recorded separately from estimates for missing entries.
// Arena ranks: https://arena.ai/leaderboard/code/webdev and https://arena.ai/leaderboard/chat/text (Dec 21).
// AA index and cost per task: https://artificialanalysis.ai/models/releases (Dec 21).
// Terminal-Bench results: https://openai.com/index/introducing-gpt-6-3-astra/,
// https://deepmind.google/models/model-cards/gemini-4-neon/ and /gemini-helium/.
// DeepSeek published evaluations: https://huggingface.co/deepseek-ai/DeepSeek-V4-Pro.
// Published benchmark versions/efforts vary. The curated estimates fill coverage gaps.
const authoritySources={
  webdev_arena:'网页开发与视觉实现',swebench:'真实软件缺陷修复',livecode:'编程解题与代码生成',
  aider:'多语言代码编辑',gpqa:'高难度科学推理',termbench:'终端操作与代理执行',
  arena_overall:'综合对话与人类偏好',aa_index:'综合智能与成本效率'
};
const authorityProfiles={
  'gpt-6.2-sol':       [87,94,94,93,88,91,87,90],
  'gpt-6.3-astra':     [97,93,95,93,96,96,97,89],
  'gemini-4-neon':     [90,88,89,86,95,88,94,87],
  'gemini-4-hydrogen': [81,82,85,81,87,82,85,94],
  'gemini-helium':     [88,85,87,84,89,86,88,95],
  'gemini-4-carbon':   [89,89,91,88,94,89,96,81],
  'claude-opus-5-5':   [96,96,92,96,94,95,92,82],
  'claude-sonnet-5-5': [92,91,90,92,89,92,86,86],
  'deepseek-v4-pro':   [79,84,91,84,90,81,81,89],
  'deepseek-flash':    [74,81,89,76,88,77,77,95]
};
const publishedMetrics={
  webdev_arena:{
    'gpt-6.3-astra':['1940','rating'],'claude-opus-5-5':['2','rank'],
    'claude-sonnet-5-5':['5','rank'],'gemini-4-neon':['7','rank'],
    'gemini-4-carbon':['8','rank'],'gemini-helium':['9','rank'],'gpt-6.2-sol':['10','rank']
  },
  arena_overall:{
    'gpt-6.3-astra':['1552','rating'],'gemini-4-carbon':['1528','rating'],
    'gemini-4-neon':['4','rank'],'claude-opus-5-5':['8','rank'],'gemini-helium':['14','rank'],
    'deepseek-v4-pro':['1459','rating'],'deepseek-flash':['1436','rating']
  },
  swebench:{'deepseek-v4-pro':['80.6','% resolved (max)'],'deepseek-flash':['79.0','% resolved (max)']},
  livecode:{'deepseek-v4-pro':['93.5','% pass@1 (max)'],'deepseek-flash':['91.6','% pass@1 (max)']},
  gpqa:{'deepseek-v4-pro':['90.1','% pass@1 (max)'],'deepseek-flash':['88.1','% pass@1 (max)']},
  termbench:{
    'gpt-6.3-astra':['67.3','% v4.1'],'gpt-6.2-sol':['61.5','% v4.1'],
    'gemini-4-neon':['65.2','% v4.1 cheating adjusted'],'claude-opus-5-5':['65.8','% v4.1'],
    'gemini-helium':['60.0','% v4.1 cheating adjusted'],'gemini-4-hydrogen':['59.7','% v4.1 cheating adjusted'],
    'claude-sonnet-5-5':['63.9','% v4.1 cheating adjusted'],
    'deepseek-v4-pro':['67.9','% v2.0 (max)'],'deepseek-flash':['56.9','% v2.0 (max)']
  },
  aa_index:{
    'gpt-6.2-sol':['54; $0.22–1.14/task','index + cost'],
    'gpt-6.3-astra':['61; $0.41–8.06/task','index + cost'],
    'gemini-4-neon':['59; $1.02–7.52/task','index + cost'],
    'gemini-4-hydrogen':['50; $0.41–3.61/task','index + cost'],
    'gemini-helium':['55; $0.15–3.80/task','index + cost'],
    'gemini-4-carbon':['55; $7.53–8.80/task','index + cost'],
    'claude-opus-5-5':['55; $1.16–12.22/task','index + cost'],
    'claude-sonnet-5-5':['52; $12.25/task','index + cost'],
    'deepseek-flash':['122 tok/s; $0.14/$0.28 per M tokens','speed + input/output price (0731)']
  }
};
export function syncAuthoritySources(db) {
  const snapshotVersion='curated-2026-12',syncedAt=now(),sourceIds=Object.keys(authoritySources);
  return transaction(db,()=>{
    const upsert=db.prepare(`INSERT INTO auth_scores(model_id,source_id,score,raw_metric,unit,norm_method,model_version,verified,fetched_at)
      VALUES(?,?,?,?,?,?,?,1,?) ON CONFLICT(model_id,source_id) DO UPDATE SET
      score=excluded.score,raw_metric=excluded.raw_metric,unit=excluded.unit,norm_method=excluded.norm_method,
      model_version=excluded.model_version,verified=excluded.verified,fetched_at=excluded.fetched_at`);
    const update=db.prepare("UPDATE auth_sources SET status='online',focus=CASE WHEN focus='benchmark' THEN ? ELSE focus END,updated_at=? WHERE id=?");
    let syncedScores=0;
    for(const [index,sourceId] of sourceIds.entries()) {
      check(update.run(authoritySources[sourceId],syncedAt,sourceId).changes,'NOT_FOUND');
      for(const [modelId,profile] of Object.entries(authorityProfiles)) {
        const score=profile[index];
        const [rawMetric,unit]=publishedMetrics[sourceId]?.[modelId]??[String(score),'curated estimate / 100'];
        syncedScores+=upsert.run(modelId,sourceId,score,rawMetric,unit,snapshotVersion,'2026-12',syncedAt).changes;
      }
    }
    return {syncedSources:sourceIds.length,syncedScores,snapshotVersion,syncedAt};
  });
}
export function recordRatingEvent(db,payload) {
  const {eventId,modelId,host=null,projectId=null,origin='live',items,summary=null,batchId=null}=payload;
  const effort=payload.effort??'unknown';
  check(typeof eventId==='string'&&/^[\w.-]{1,128}$/.test(eventId)&&typeof modelId==='string'&&modelId.length>0);
  [eventId,modelId,...[host,summary,batchId].filter(value=>value!==null)].forEach(safeText);
  check(!getSetting(db,'paused'),'COLLECTION_PAUSED');
  let storedSummary=summary;
  if(projectId!==null) {
    const p=db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId);
    check(p?.root_path,'UNBOUND_PROJECT');
    const policy=collectionPolicy(requireBoundProject(db,p.root_path));
    check(policy.perf,'COLLECTION_DISABLED');
    storedSummary=JSON.stringify({privacyClass:policy.privacyClass,allowedChannels:policy.allowedChannels,localOnly:true,summary});
  }
  check(['High','Medium','Low','unknown'].includes(effort)&&['live','import','manual'].includes(origin));
  check(Array.isArray(items)&&items.length>0&&items.length<=128);
  const normalized=items.map(item=>({...item,dimId:item.dimId??item.dimension,splitWeight:item.splitWeight??item.split_weight??1/items.length,confidence:item.confidence??1}));
  const sum=normalized.reduce((total,item)=>total+item.splitWeight,0);
  check(Number.isFinite(sum)&&sum>0,'INVALID_SPLIT_WEIGHT');
  for(const item of normalized) {
    check(Number.isFinite(item.score)&&item.score>=0&&item.score<=100&&Number.isFinite(item.splitWeight)&&item.splitWeight>0&&Number.isFinite(item.confidence)&&item.confidence>=0&&item.confidence<=1,'INVALID_RATING');
    check(db.prepare('SELECT 1 FROM dimensions WHERE id=? AND archived=0').get(item.dimId),'UNKNOWN_DIMENSION');
    if(item.reason!==undefined&&item.reason!==null) safeText(item.reason);
  }
  check(payload.normalizeWeights===true||Math.abs(sum-1)<=1e-6,'INVALID_SPLIT_WEIGHT');
  const observedAt=payload.observedAt??payload.observed_at??now();
  const recentEligible=payload.recentEligible??payload.recent_eligible??true;
  check([true,false,0,1].includes(recentEligible),'INVALID_RATING');
  check(Number.isFinite(Date.parse(observedAt)),'INVALID_TIMESTAMP');
  return withIdempotentTx(db,'rating',eventId,payload,()=>{
    db.prepare('INSERT INTO rating_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(eventId,modelId,host,projectId,origin,effort,new Date(observedAt).toISOString(),origin==='import'?0:Number(recentEligible),0,batchId,storedSummary,now());
    for(const item of normalized) db.prepare('INSERT INTO model_ratings VALUES(?,?,?,?,?,?,?,?,0)').run(randomUUID(),eventId,modelId,item.dimId,item.score,item.splitWeight/sum,item.confidence,item.reason??null);
    return {eventId,count:normalized.length};
  },{redactResult:value=>value});
}
export function revokeRatingEvent(db,eventId) {
  return transaction(db,()=>{
    check(db.prepare('UPDATE rating_events SET revoked=1 WHERE event_id=?').run(eventId).changes,'NOT_FOUND');
    db.prepare('UPDATE model_ratings SET revoked=1 WHERE event_id=?').run(eventId);
    return {eventId,revoked:true};
  });
}
export const ratingVerdicts=['praise','smooth','minor_fix','rework','fail'];
// New extractor responses use the nearest canonical verdict score.
export function inferExtractorVerdict(score) {
  if(score>=90) return 'praise';
  if(score>=83) return 'smooth';
  if(score>=73) return 'minor_fix';
  if(score>=59) return 'rework';
  return 'fail';
}
export function inferRatingVerdict(score,confidence) {
  if(score>=88&&confidence>=0.85) return 'praise';
  if(score>=78) return 'smooth';
  if(score>=71) return 'minor_fix';
  if(score>=58) return 'rework';
  return 'fail';
}
export function resolveRatingVerdict(row) {
  const parse=value=>typeof value==='string'?JSON.parse(value):value;
  let parsed;
  try {
    parsed=parse(row.summary);
    if(parsed?.localOnly===true) parsed=parse(parsed.summary);
  } catch {return null;}
  if(parsed?.v!==2) return null;
  if(ratingVerdicts.includes(parsed.verdict)) return parsed.verdict;
  return row.origin==='import'?inferRatingVerdict(row.score,row.confidence):null;
}
export function resolveEffectiveScore(row,authorityScore) {
  if(row.origin==='manual') return row.score;
  const B=Number.isFinite(authorityScore)?authorityScore:null;
  switch(resolveRatingVerdict(row)) {
    case 'praise': return B!==null?Math.min(99,Math.max(95,B+4)):Math.max(94,row.score);
    case 'smooth': return B!==null?Math.min(98,Math.max(86,B+1.5)):Math.max(86,row.score);
    case 'minor_fix': return B!==null?Math.min(92,Math.max(78,B-2.5)):80;
    case 'rework': return Math.max(58,Math.min(72,Number.isFinite(row.score)?row.score:66));
    case 'fail': return Math.max(45,Math.min(58,Number.isFinite(row.score)?row.score:52));
    default: return row.score;
  }
}
function bucket(rows,effortWeights,threshold,baselineFor) {
  let sum=0,weighted=0;
  const eventWeights=new Map();
  for(const row of rows) {
    const w=(effortWeights[row.effort]/100)*row.split_weight*row.confidence;
    sum+=w; weighted+=w*resolveEffectiveScore(row,baselineFor(row));
    eventWeights.set(row.event_id,(eventWeights.get(row.event_id)??0)+w);
  }
  let eventSquares=0;
  for(const ew of eventWeights.values()) eventSquares+=ew*ew;
  const nEff=eventSquares?sum*sum/eventSquares:0;
  return {score:sum?weighted/sum:null,nEff,confidence:Math.min(1,nEff/threshold),samples:eventWeights.size};
}
function authority(db,modelId,dimId) {
  const dims=db.prepare('SELECT * FROM dimensions WHERE archived=0').all();
  check(dimId==='all'||dims.some(d=>d.id===dimId),'UNKNOWN_DIMENSION');
  const mapped=[...new Set(dims.filter(d=>dimId==='all'||d.id===dimId).flatMap(d=>JSON.parse(d.sources_json)))];
  const get=db.prepare('SELECT s.status,a.score,a.verified FROM auth_sources s LEFT JOIN auth_scores a ON a.source_id=s.id AND a.model_id=? WHERE s.id=?');
  const values=[],skippedSources=[];
  for(const source of mapped) {
    const row=get.get(modelId,source);
    if(row&&['healthy','online','ok','available'].includes(row.status)&&row.verified&&Number.isFinite(row.score)) values.push(row.score);
    else skippedSources.push({source,reason:row?.status??'missing'});
  }
  const authConf=values.length?Math.max(0.6,values.length/mapped.length):0;
  return {score:values.length?values.reduce((a,b)=>a+b,0)/values.length:null,confidence:authConf,authConf,healthyCount:values.length,mappedSources:mapped,skippedSources,samples:values.length};
}
export function computeModelScore(db,modelId,dimId='all') {
  const auth=authority(db,modelId,dimId);
  const rows=db.prepare(`SELECT r.*,e.effort,e.recent_eligible,e.origin,e.summary FROM model_ratings r JOIN rating_events e ON e.event_id=r.event_id
   WHERE e.model_id=? AND e.revoked=0 AND r.revoked=0 AND (?='all' OR r.dim_id=?)
   ORDER BY e.observed_at DESC,e.created_at DESC,e.event_id DESC`).all(modelId,dimId,dimId);
  const recentIds=new Set([...new Set(rows.filter(r=>r.recent_eligible).map(r=>r.event_id))].slice(0,5));
  const effortWeights=getSetting(db,'effortWeights'),weights=getSetting(db,'weights');
  const dimAuth=new Map();
  if(dimId==='all') {
    const referenced=new Set(rows.map(row=>row.dim_id));
    for(const {id} of db.prepare('SELECT id FROM dimensions WHERE archived=0').all()) {
      if(referenced.has(id)) dimAuth.set(id,authority(db,modelId,id).score);
    }
  }
  const baselineFor=row=>dimId==='all'?(dimAuth.get(row.dim_id)??null):auth.score;
  const recent=bucket(rows.filter(r=>recentIds.has(r.event_id)),effortWeights,3,baselineFor);
  const history=bucket(rows.filter(r=>!recentIds.has(r.event_id)),effortWeights,5,baselineFor);
  const buckets={authority:auth,recent,history};
  const active=Object.fromEntries(Object.entries(buckets).map(([key,b])=>[key,weights[key]*b.confidence]));
  const denominator=Object.values(active).reduce((a,b)=>a+b,0);
  const normalized=Object.fromEntries(Object.entries(active).map(([key,value])=>[key,denominator?value/denominator:0]));
  const total=denominator?Object.entries(buckets).reduce((sum,[key,b])=>sum+(b.score??0)*normalized[key],0):null;
  const nEff=recent.nEff+history.nEff;
  return {total,buckets,preliminary:nEff<3,normalized,missingBuckets:Object.keys(buckets).filter(key=>buckets[key].score===null),totalSamples:recent.samples+history.samples,nEff};
}
export function modelScores(db,dimId='all') {
  const ids=db.prepare('SELECT model_id FROM rating_events WHERE revoked=0 UNION SELECT model_id FROM auth_scores UNION SELECT actual_model AS model_id FROM role_runs WHERE actual_model IS NOT NULL ORDER BY model_id').all();
  return ids.map(({model_id})=>({modelId:model_id,...computeModelScore(db,model_id,dimId)}));
}
export function recommendTeam(db,projectId,{models=[],hosts=[],contract}={}) {
  const project=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  check(project?.root_path,'UNBOUND_PROJECT');
  requireBoundProject(db,project.root_path);
  const actual=readContract(project.root_path);
  // The on-disk locks take precedence over supplied advisory contract data.
  const locks=project.team_mode==='locked'?{...JSON.parse(project.locked_roles_json)}:{};
  for(const source of [contract?.roles,actual.roles]) for(const [role,lock] of Object.entries(source??{})) {
    if(typeof lock==='string'||(lock&&typeof lock==='object'&&(lock.model||lock.modelId||(lock.hostModel&&lock.hostModel!=='inherit')))) locks[role]=lock;
  }
  // Core hardline: independent audit never permits self-audit regardless of global UI toggles.
  const noSelfAudit=true;
  const hostRows=Array.isArray(hosts)?hosts:Object.entries(hosts).map(([host,data])=>({host,...data}));
  const available=models.map(model=>({...model,modelId:model.modelId??model.id??model.name})).filter(model=>{
    const host=hostRows.find(h=>canonicalHostKey(h.host??h.id)===canonicalHostKey(model.host));
    return typeof model.modelId==='string'&&model.available!==false&&model.authorized!==false&&model.connected!==false&&!!host?.connected&&host.authorized!==false;
  });
  const result={};
  const executorModels=new Set(db.prepare("SELECT COALESCE(actual_model,requested_model) AS model FROM role_runs WHERE project_id=? AND role='executor'").all(projectId).map(r=>r.model));
  for(const role of ['executor',...roles.filter(r=>r!=='executor')]) {
    const lock=locks[role];
    const lockedModel=typeof lock==='string'?lock:lock?.model??lock?.modelId??(lock?.hostModel!=='inherit'?lock?.hostModel:null);
    const lockedHost=lock&&typeof lock==='object'?(lock.host??lock.cli):null;
    const isLocked=!!lockedModel;
    let candidates=available.filter(m=>!m.roles||m.roles.includes(role));
    if(isLocked) candidates=candidates.filter(m=>m.modelId===lockedModel&&(!lockedHost||canonicalHostKey(m.host)===canonicalHostKey(lockedHost)));
    if(role==='auditor'&&noSelfAudit) candidates=candidates.filter(m=>m.modelId!==result.executor?.modelId&&!executorModels.has(m.modelId));
    const ranked=candidates.map(m=>{
      const score=computeModelScore(db,m.modelId,roleDimensions[role]);
      const host=hostRows.find(h=>canonicalHostKey(h.host??h.id)===canonicalHostKey(m.host));
      const penalty=(score.preliminary?15:0)+[host.left_5h??host.left5h,host.left_week??host.leftWeek].reduce((p,left)=>p+(Number.isFinite(left)&&left<25?15:0),0);
      return {...m,score:score.total,preliminary:score.preliminary,rank:(score.total??0)-penalty};
    }).sort((a,b)=>b.rank-a.rank||a.modelId.localeCompare(b.modelId)||String(a.host).localeCompare(String(b.host)));
    result[role]=ranked.length?{...ranked[0],alternatives:ranked.slice(1,3),locked:isLocked}:{unavailable:true,reason:isLocked?'LOCKED_MODEL_UNAVAILABLE':'NO_ELIGIBLE_MODEL'};
  }
  return result;
}
export function summarizeProjectRoles(db,projectId) {
  const rows=db.prepare('SELECT * FROM role_runs WHERE project_id=? ORDER BY created_at,id').all(projectId);
  const recordedRoles=[],unrecordedRoles=[];
  for(const role of roles) {
    const runs=rows.filter(row=>row.role===role);
    if(!runs.length) {unrecordedRoles.push(role);continue;}
    const counts=new Map();
    for(const run of runs) {
      const model=run.actual_model??run.requested_model??'unknown';
      counts.set(model,(counts.get(model)??0)+1);
    }
    const breakdown=[...counts].map(([modelName,count])=>({modelName,count}));
    const heterogeneous=counts.size>1,multi=runs.length>1;
    recordedRoles.push({role,multi,heterogeneous,displayName:heterogeneous?'多个子Agent':breakdown[0].modelName+(multi?' × '+runs.length:''),breakdown,runs});
  }
  return {recordedRoles,unrecordedRoles};
}
