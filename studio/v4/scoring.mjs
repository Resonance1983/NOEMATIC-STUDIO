import {randomUUID} from 'node:crypto';
import {check,getSetting,now,safeText,transaction,withIdempotentTx} from './db.mjs';
import {collectionPolicy,readContract,requireBoundProject} from './policy.mjs';

export const roles=['manager','architect','frontend','executor','tester','auditor'];
const roleDimensions={manager:'agent',architect:'arch',frontend:'ui',executor:'code',tester:'fix',auditor:'code'};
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
function bucket(rows,effortWeights,threshold) {
  let sum=0,weighted=0;
  const eventWeights=new Map();
  for(const row of rows) {
    const w=(effortWeights[row.effort]/100)*row.split_weight*row.confidence;
    sum+=w; weighted+=w*row.score;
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
  const rows=db.prepare(`SELECT r.*,e.effort,e.recent_eligible FROM model_ratings r JOIN rating_events e ON e.event_id=r.event_id
   WHERE e.model_id=? AND e.revoked=0 AND r.revoked=0 AND (?='all' OR r.dim_id=?)
   ORDER BY e.observed_at DESC,e.created_at DESC,e.event_id DESC`).all(modelId,dimId,dimId);
  const recentIds=new Set([...new Set(rows.filter(r=>r.recent_eligible).map(r=>r.event_id))].slice(0,5));
  const effortWeights=getSetting(db,'effortWeights'),weights=getSetting(db,'weights');
  const recent=bucket(rows.filter(r=>recentIds.has(r.event_id)),effortWeights,3);
  const history=bucket(rows.filter(r=>!recentIds.has(r.event_id)),effortWeights,5);
  const buckets={authority:auth,recent,history};
  const active=Object.fromEntries(Object.entries(buckets).map(([key,b])=>[key,weights[key]*b.confidence]));
  const denominator=Object.values(active).reduce((a,b)=>a+b,0);
  const normalized=Object.fromEntries(Object.entries(active).map(([key,value])=>[key,denominator?value/denominator:0]));
  const total=denominator?Object.entries(buckets).reduce((sum,[key,b])=>sum+(b.score??0)*normalized[key],0):null;
  const nEff=recent.nEff+history.nEff;
  return {total,buckets,preliminary:nEff<3,normalized,missingBuckets:Object.keys(buckets).filter(key=>buckets[key].score===null),totalSamples:recent.samples+history.samples,nEff};
}
export function modelScores(db,dimId='all') {
  const ids=db.prepare('SELECT model_id FROM rating_events UNION SELECT model_id FROM auth_scores UNION SELECT actual_model AS model_id FROM role_runs WHERE actual_model IS NOT NULL ORDER BY model_id').all();
  return ids.map(({model_id})=>({modelId:model_id,...computeModelScore(db,model_id,dimId)}));
}
export function recommendTeam(db,projectId,{models=[],hosts=[],contract}={}) {
  const project=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  check(project?.root_path,'UNBOUND_PROJECT');
  requireBoundProject(db,project.root_path);
  const actual=readContract(project.root_path);
  // The on-disk locks take precedence over supplied advisory contract data.
  const locks={...JSON.parse(project.locked_roles_json)};
  for(const source of [contract?.roles,actual.roles]) for(const [role,lock] of Object.entries(source??{})) {
    if(typeof lock==='string'||lock.model||lock.modelId||(lock.hostModel&&lock.hostModel!=='inherit')) locks[role]=lock;
  }
  // Core hardline: independent audit never permits self-audit regardless of global UI toggles.
  const noSelfAudit=true;
  const hostRows=Array.isArray(hosts)?hosts:Object.entries(hosts).map(([host,data])=>({host,...data}));
  const available=models.map(model=>({...model,modelId:model.modelId??model.id??model.name})).filter(model=>{
    const host=hostRows.find(h=>(h.host??h.id)===model.host);
    return typeof model.modelId==='string'&&model.available!==false&&model.authorized!==false&&model.connected!==false&&!!host?.connected&&host.authorized!==false;
  });
  const result={};
  const executorModels=new Set(db.prepare("SELECT COALESCE(actual_model,requested_model) AS model FROM role_runs WHERE project_id=? AND role='executor'").all(projectId).map(r=>r.model));
  for(const role of ['executor',...roles.filter(r=>r!=='executor')]) {
    const lock=locks[role];
    const lockedModel=typeof lock==='string'?lock:lock?.model??lock?.modelId??(lock?.hostModel!=='inherit'?lock?.hostModel:null);
    const lockedHost=typeof lock==='object'?(lock.host??lock.cli):null;
    const isLocked=!!lockedModel||project.team_mode==='locked';
    let candidates=available.filter(m=>!m.roles||m.roles.includes(role));
    if(isLocked) candidates=candidates.filter(m=>m.modelId===lockedModel&&(!lockedHost||m.host===lockedHost));
    if(role==='auditor'&&noSelfAudit) candidates=candidates.filter(m=>m.modelId!==result.executor?.modelId&&!executorModels.has(m.modelId));
    const ranked=candidates.map(m=>{
      const score=computeModelScore(db,m.modelId,roleDimensions[role]);
      const host=hostRows.find(h=>(h.host??h.id)===m.host);
      const penalty=(score.preliminary?15:0)+['left_5h','left_week'].reduce((p,key)=>p+(Number.isFinite(host[key])&&host[key]<25?15:0),0);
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
