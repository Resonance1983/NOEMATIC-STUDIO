import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {check,defaultGuards,dimensionNames,sourceNames,getSetting,setSetting,homes,now,openV4Db,safeText,transaction,withIdempotentTx} from './db.mjs';
import {bindProject,requireBoundProject,setProjectPrivacy} from './policy.mjs';
import {getGuards,setGuards} from './guards.mjs';
import {applyConnection,previewConnection,uninstallConnection} from './global-connect.mjs';
import {computeModelScore,modelScores,recommendTeam,recordRatingEvent,revokeRatingEvent,roles,summarizeProjectRoles} from './scoring.mjs';
import {decidePreference,listPreferences,MAX_MESSAGE,resume,saveHandoff,serveLines} from './mcp.mjs';
import {arbiterStatus,enqueueJob,drainQueue,purgeQueue} from './arbiter.mjs';
import {previewUsageImport,importUsageBatch,previewExtraction,runExtractionBatch,quickCalibrate,listImportBatches,revertImportBatch} from './coldstart.mjs';

function projectId(db,args,{optional=false}={}) {
  if(args.projectRoot) return requireBoundProject(db,args.projectRoot).id;
  if(!args.projectId&&optional) return null;
  const row=db.prepare('SELECT root_path FROM projects WHERE id=?').get(args.projectId??null);
  check(row?.root_path,'UNBOUND_PROJECT');
  return requireBoundProject(db,row.root_path).id;
}

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const nonempty=value=>{safeText(value);check(value.trim().length>0,'INVALID_INPUT');return value;};
const optionalText=value=>value==null?null:safeText(value);
const boolean=value=>{check(typeof value==='boolean','INVALID_INPUT');return value;};
const percentage=value=>Number.isFinite(value)&&value>=0&&value<=100;
// Explicit column projections below keep internal storage fields out of desktop responses.
function camel(row) {
  return Object.fromEntries(Object.entries(row).map(([key,value])=>[key.replace(/_([a-z0-9])/g,(_,c)=>c.toUpperCase()),value]));
}
const defaultApis={
  primary:{name:'常规采集 API',provider:'未配置',endpoint:'',status:'down'},
  privateBackup:{name:'私密专用 API（兼备用）',provider:'未配置',endpoint:'',status:'down'}
};
const defaultBudget={currency:'USD',limit:40};
function settings(db) {
  const stored=getSetting(db,'apis')??{};
  return {
    appearance:getSetting(db,'appearance')??'system',paused:!!getSetting(db,'paused'),
    weights:getSetting(db,'weights'),effortWeights:getSetting(db,'effortWeights'),
    apis:Object.fromEntries(Object.entries(defaultApis).map(([key,defaults])=>[key,Object.fromEntries(Object.entries(defaults).map(([field,fallback])=>[field,stored[key]?.[field]??fallback]))])),
    apiBudget:getSetting(db,'apiBudget')??defaultBudget
  };
}
function validateWeights(value,keys,predicate) {
  check(object(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)&&predicate(value[key])),'INVALID_WEIGHTS');
}
function updateSettings(db,args) {
  return transaction(db,()=>{
    const current=settings(db),patch={};
    if(args.appearance!==undefined) {
      check(['frost','obsidian','system'].includes(args.appearance),'INVALID_APPEARANCE');
      patch.appearance=args.appearance;
    }
    if(args.paused!==undefined) patch.paused=boolean(args.paused);
    if(args.weights!==undefined) {
      validateWeights(args.weights,['authority','recent','history'],value=>percentage(value)&&value>0);
      check(Math.abs(Object.values(args.weights).reduce((a,b)=>a+b,0)-100)<1e-8,'INVALID_WEIGHTS');
      patch.weights=args.weights;
    }
    if(args.effortWeights!==undefined) {
      validateWeights(args.effortWeights,['High','Medium','Low','unknown'],percentage);
      patch.effortWeights=args.effortWeights;
    }
    if(args.apis!==undefined) {
      check(object(args.apis),'INVALID_APIS');
      patch.apis=structuredClone(current.apis);
      for(const [channel,metadata] of Object.entries(args.apis)) {
        check(Object.hasOwn(defaultApis,channel)&&object(metadata),'INVALID_APIS');
        for(const [key,value] of Object.entries(metadata)) {
          check(Object.hasOwn(defaultApis[channel],key),'INVALID_APIS');
          if(key==='status') check(['online','down'].includes(value),'INVALID_APIS');
          safeText(value);
          if(key==='endpoint'&&value!=='') {
            let url,decodedPath;
            try {url=new URL(value);decodedPath=decodeURIComponent(url.pathname);} catch {check(false,'INVALID_APIS');}
            check(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash,'INVALID_APIS');
            safeText(decodedPath);
          }
          patch.apis[channel][key]=value;
        }
        check(patch.apis[channel].status!=='online'||patch.apis[channel].endpoint.trim().length>0,'INVALID_APIS');
      }
      if(JSON.stringify(patch.apis)!==JSON.stringify(current.apis)) setSetting(db,'endpointRev',(getSetting(db,'endpointRev')??1)+1);
    }
    if(args.apiBudget!==undefined) {
      check(object(args.apiBudget)&&Object.keys(args.apiBudget).every(key=>Object.hasOwn(defaultBudget,key)),'INVALID_BUDGET');
      const budget={...current.apiBudget,...args.apiBudget};
      check(budget.currency==='USD'&&Number.isFinite(budget.limit)&&budget.limit>0,'INVALID_BUDGET');
      patch.apiBudget=budget;
    }
    for(const [key,value] of Object.entries(patch)) setSetting(db,key,value);
    return settings(db);
  });
}
function dimension(row) {
  return {id:row.id,name:row.name===row.id?(dimensionNames[row.id]??row.name):row.name,sources:JSON.parse(row.sources_json),builtin:!!row.builtin,archived:!!row.archived};
}
function authSource(row) {
  return {...camel(row),name:row.name===row.id?(sourceNames[row.id]??row.name):row.name};
}
function addDimension(db,{name,sources=[]}) {
  nonempty(name);
  check(Array.isArray(sources)&&new Set(sources).size===sources.length,'INVALID_SOURCES');
  for(const source of sources) {
    safeText(source);
    check(db.prepare('SELECT 1 FROM auth_sources WHERE id=?').get(source),'UNKNOWN_SOURCE');
  }
  const slug=name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,40)||'dimension';
  const id=`custom_${slug}_${randomUUID().slice(0,8)}`;
  return transaction(db,()=>{
    const order=db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM dimensions').get().next;
    db.prepare('INSERT INTO dimensions VALUES(?,?,?,?,?,?)').run(id,name,JSON.stringify(sources),0,0,order);
    return dimension(db.prepare('SELECT * FROM dimensions WHERE id=?').get(id));
  });
}
function projectView(db,p) {
  let gitChanged=false;
  try {if(fs.existsSync(path.join(p.root_path,'.git'))) gitChanged=resume(db,{projectRoot:p.root_path}).gitChanged;} catch { /* missing or changed binding */ }
  return {
    id:p.id,name:p.name,rootPath:p.root_path,privacyMode:p.privacy_mode,collectPerf:!!p.collect_perf,collectPref:!!p.collect_pref,
    savedPerf:!!p.saved_perf,savedPref:!!p.saved_pref,teamMode:p.team_mode,lockedRoles:JSON.parse(p.locked_roles_json),stage:p.stage,lane:p.lane,gitChanged,
    handoffs:db.prepare('SELECT id,version,from_host,goal,architecture,done,open_items,next_step,created_at FROM handoffs WHERE project_id=? ORDER BY version DESC').all(p.id).map(camel),
    roles:desktopRoles(db,p.id)
  };
}
function desktopRoles(db,id) {
  const summary=summarizeProjectRoles(db,id);
  // Preserve the scorer's role/run evidence and supply the presentation fields used by v4 desktop.
  return {...summary,recordedRoles:summary.recordedRoles.map(role=>({...role,count:role.runs.length,breakdown:role.breakdown.map(item=>{
    const runs=role.runs.filter(run=>(run.actual_model??run.requested_model??'unknown')===item.modelName);
    const hosts=[...new Set(runs.map(run=>run.host).filter(Boolean))];
    return {...item,model:item.modelName,host:hosts.length===1?hosts[0]:null,labels:[...new Set(runs.map(run=>run.agent_label).filter(Boolean))]};
  })}))};
}
function updateTeam(db,args) {
  const id=projectId(db,args);
  return transaction(db,()=>{
    const p=db.prepare('SELECT * FROM projects WHERE id=?').get(id);
    const mode=args.teamMode===undefined?p.team_mode:args.teamMode;
    check(['auto','locked'].includes(mode),'INVALID_TEAM_MODE');
    const locks=args.lockedRoles===undefined?JSON.parse(p.locked_roles_json):args.lockedRoles;
    check(object(locks),'INVALID_LOCKED_ROLES');
    for(const [role,lock] of Object.entries(locks)) {
      check(roles.includes(role),'INVALID_ROLE');
      if(typeof lock==='string') safeText(lock);
      else {
        check(object(lock),'INVALID_LOCKED_ROLES');
        for(const [key,value] of Object.entries(lock)) {safeText(key);safeText(value);}
      }
    }
    db.prepare('UPDATE projects SET team_mode=?,locked_roles_json=?,updated_at=? WHERE id=?').run(mode,JSON.stringify(locks),now(),id);
    return projectView(db,db.prepare('SELECT * FROM projects WHERE id=?').get(id));
  });
}
function recordRole(db,args) {
  const pid=projectId(db,args),id=randomUUID();
  check(roles.includes(args.role),'INVALID_ROLE');
  nonempty(args.actualModel);
  db.prepare('INSERT INTO role_runs(id,project_id,role,agent_label,host,requested_model,actual_model,mode,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,pid,args.role,optionalText(args.agentLabel),optionalText(args.host),optionalText(args.requestedModel),args.actualModel,optionalText(args.mode),optionalText(args.status),now());
  return {id,summary:desktopRoles(db,pid)};
}
function quotaView(row) {return {...camel(row),connected:!!row.connected,stale:!!row.stale};}
function quotas(db) {return db.prepare('SELECT * FROM quota_snapshots ORDER BY host').all().map(quotaView);}
function upsertQuota(db,args) {
  nonempty(args.host);
  return transaction(db,()=>{
    const previous=db.prepare('SELECT * FROM quota_snapshots WHERE host=?').get(args.host);
    const q={connected:false,billingKind:'unknown',groupLabel:null,left5h:null,reset5h:null,leftWeek:null,resetWeek:null,stale:true,errorCode:null,...(previous?quotaView(previous):{})};
    for(const key of Object.keys(q)) if(args[key]!==undefined) q[key]=args[key];
    check(['subscription','payg','unknown'].includes(q.billingKind),'INVALID_BILLING_KIND');
    boolean(q.connected);boolean(q.stale);
    check([q.left5h,q.leftWeek].every(value=>value===null||percentage(value)),'INVALID_QUOTA');
    db.prepare(`INSERT INTO quota_snapshots VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(host) DO UPDATE SET
      connected=excluded.connected,billing_kind=excluded.billing_kind,group_label=excluded.group_label,left_5h=excluded.left_5h,reset_5h=excluded.reset_5h,left_week=excluded.left_week,reset_week=excluded.reset_week,stale=excluded.stale,error_code=excluded.error_code,fetched_at=excluded.fetched_at`)
      .run(args.host,+q.connected,q.billingKind,optionalText(q.groupLabel),q.left5h,optionalText(q.reset5h),q.leftWeek,optionalText(q.resetWeek),+q.stale,optionalText(q.errorCode),now());
    return quotaView(db.prepare('SELECT * FROM quota_snapshots WHERE host=?').get(args.host));
  });
}
function usage(db,{host=null,source=null}={}) {
  optionalText(host);optionalText(source);
  return db.prepare('SELECT id,host,source,project_id,label,tokens,observed_at,batch_id FROM usage_entries WHERE (? IS NULL OR host=?) AND (? IS NULL OR source=?) ORDER BY observed_at DESC,id').all(host,host,source,source).map(camel);
}
function preferenceView(db,row) {
  const {batch_id,...fields}=row;
  return {...camel(fields),revisions:db.prepare('SELECT id,revision,text,reason,created_at FROM preference_revisions WHERE preference_id=? ORDER BY revision DESC').all(row.id).map(camel)};
}
function preferences(db) {
  const rows=db.prepare('SELECT * FROM preferences ORDER BY updated_at DESC,id').all();
  return {pending:rows.filter(p=>p.status==='pending').map(({id,category,text,rationale,source_project,privacy_class,created_at})=>camel({id,category,text,rationale,source_project,privacy_class,created_at})),
    history:rows.filter(p=>p.status!=='pending').map(p=>preferenceView(db,p))};
}
function changePreference(db,args,action) {
  nonempty(args.id);
  return transaction(db,()=>{
    const previous=db.prepare('SELECT * FROM preferences WHERE id=?').get(args.id);
    check(previous,'NOT_FOUND');
    if(action==='remove') {
      db.prepare('DELETE FROM preference_revisions WHERE preference_id=?').run(args.id);
      db.prepare('DELETE FROM preferences WHERE id=?').run(args.id);
      return {id:args.id,removed:true};
    }
    const at=now();
    if(action==='revise') {
      nonempty(args.text);
      const reason=optionalText(args.reason);
      const revision=db.prepare('SELECT COALESCE(MAX(revision),0)+1 AS next FROM preference_revisions WHERE preference_id=?').get(args.id).next;
      db.prepare('INSERT INTO preference_revisions VALUES(?,?,?,?,?,?)').run(randomUUID(),args.id,revision,args.text,reason,at);
      db.prepare('UPDATE preferences SET text=?,updated_at=?,verified_at=? WHERE id=?').run(args.text,at,at,args.id);
    } else db.prepare('UPDATE preferences SET verified_at=? WHERE id=?').run(at,args.id);
    return preferenceView(db,db.prepare('SELECT * FROM preferences WHERE id=?').get(args.id));
  });
}
function guardView(db) {
  const stored=getSetting(db,'guards')??{},s=stored.safety??{},e=stored.efficiency??{},q=stored.quality??{};
  return {config:{
    safety:{enabled:s.enabled??true,blockHighRiskGit:s.blockDestructiveReset??s.blockHighRiskGit??true,requirePlanOnBigChange:s.requirePlanOnBigChange??true,greenMaxFiles:s.greenMaxFiles??3,onProtected:s.onProtected??'ask',globalReadonly:s.globalReadonly??'work/s0-baseline'},
    efficiency:{enabled:e.enabled??true,contextPreset:e.contextPreset??'B',softK:e.softK??150,hardK:e.hardK??220,imageGuard:e.imageGuard??true,imageThresholdK:e.imageThresholdK??0,imageAutoCleanup:e.imageAutoCleanup??true},
    quality:{enabled:q.enabled??true,noSelfAudit:true,requireTestEvidence:q.requireTestEvidence??true}},
    capabilities:db.prepare('SELECT * FROM guard_capabilities ORDER BY host,guard_id').all().map(camel)};
}
function updateGuards(db,patch) {
  // Existing clients keep the legacy setter contract. The desktop also sends its full config.
  const config=guardView(db).config;
  check(object(patch),'INVALID_GUARDS');
  if(Object.entries(patch).every(([category,values])=>Object.hasOwn(defaultGuards,category)&&object(values)&&Object.keys(values).every(key=>Object.hasOwn(defaultGuards[category],key)))) return setGuards(db,patch);
  return transaction(db,()=>{
    const stored=getSetting(db,'guards');
    for(const [category,values] of Object.entries(patch)) {
      check(Object.hasOwn(config,category)&&object(values),'INVALID_GUARDS');
      for(const [key,value] of Object.entries(values)) {
        check(Object.hasOwn(config[category],key),'INVALID_GUARDS');
        const expected=config[category][key];
        check(typeof value===typeof expected,'INVALID_GUARDS');
        if(typeof value==='string') safeText(value);
        if(typeof value==='number') check(Number.isFinite(value)&&value>=0,'INVALID_GUARDS');
        stored[category][key]=key==='noSelfAudit'?true:value;
      }
    }
    if(Object.hasOwn(patch.safety??{},'blockHighRiskGit')) stored.safety.blockDestructiveReset=patch.safety.blockHighRiskGit;
    setSetting(db,'guards',stored);
    const normalized=guardView(db).config;
    check(Number.isInteger(normalized.safety.greenMaxFiles)&&normalized.safety.greenMaxFiles>0&&normalized.efficiency.softK>0&&normalized.efficiency.hardK>=normalized.efficiency.softK,'INVALID_GUARDS');
    return getGuards(db);
  });
}
function workspaceSnapshot(db) {
  // One SQLite read snapshot keeps the aggregation consistent with concurrent MCP writes.
  db.exec('BEGIN');
  try {
    const dimensions=db.prepare('SELECT * FROM dimensions WHERE archived=0 ORDER BY sort_order,id').all().map(dimension);
    const models=db.prepare('SELECT model_id FROM rating_events UNION SELECT model_id FROM auth_scores UNION SELECT actual_model FROM role_runs WHERE actual_model IS NOT NULL ORDER BY model_id').all().filter(row=>row.model_id!==null).map(({model_id:id})=>{
      const host=db.prepare(`SELECT host FROM (SELECT host,created_at AS at FROM rating_events WHERE model_id=? UNION ALL SELECT host,created_at AS at FROM role_runs WHERE actual_model=?) WHERE host IS NOT NULL AND host<>'' ORDER BY at DESC LIMIT 1`).get(id,id)?.host??'Unknown';
      const authScores=Object.fromEntries(db.prepare('SELECT source_id,score,verified,raw_metric,unit FROM auth_scores WHERE model_id=?').all(id).map(({source_id,...row})=>[source_id,{...camel(row),verified:!!row.verified}]));
      const ratings=db.prepare(`SELECT r.id,r.event_id,r.dim_id,r.score,e.effort,r.split_weight,r.confidence,e.origin,e.recent_eligible,e.observed_at,e.project_id,r.reason FROM model_ratings r JOIN rating_events e ON e.event_id=r.event_id WHERE e.model_id=? AND e.revoked=0 AND r.revoked=0 ORDER BY e.observed_at DESC,e.created_at DESC,r.id`).all(id).map(row=>({...camel(row),recentEligible:!!row.recent_eligible}));
      return {id,name:id,host,authScores,overall:computeModelScore(db,id,'all'),byDim:Object.fromEntries(dimensions.map(d=>[d.id,computeModelScore(db,id,d.id)])),ratings};
    });
    const result={projects:db.prepare('SELECT * FROM projects WHERE root_path IS NOT NULL ORDER BY name,id').all().map(p=>projectView(db,p)),dimensions,
      authSources:db.prepare('SELECT * FROM auth_sources ORDER BY id').all().map(authSource),models,preferences:preferences(db),quotas:quotas(db),usage:usage(db),guards:guardView(db),settings:settings(db),
      arbiter:arbiterStatus(db),importBatches:listImportBatches(db),
      diagnostics:{protocolVersion:1,schemaVersion:db.prepare('PRAGMA user_version').get().user_version,dbPath:path.join(homes.get(db),'studio-v4.sqlite'),pid:process.pid,nodeVersion:process.version}};
    db.exec('COMMIT');
    return result;
  } catch(error) {db.exec('ROLLBACK');throw error;}
}
export function createDispatcher(db) {
  const previews=new Map();
  return (method,args={})=>{
    switch(method) {
      case 'health': return {healthy:true,protocolVersion:1,schemaVersion:db.prepare('PRAGMA user_version').get().user_version};
      case 'workspace.snapshot': return workspaceSnapshot(db);
      case 'arbiter.status': return arbiterStatus(db);
      case 'arbiter.enqueue': return enqueueJob(db,args);
      case 'arbiter.drain': return drainQueue(db,{limit:args.limit});
      case 'arbiter.purge': return purgeQueue(db,args);
      case 'coldstart.preview_usage': return previewUsageImport(db,args);
      case 'coldstart.import_usage': return importUsageBatch(db,args);
      case 'coldstart.preview_extract': return previewExtraction(db,args);
      case 'coldstart.run_extract': return runExtractionBatch(db,{...args,transport:undefined});
      case 'coldstart.quick_calibrate': return quickCalibrate(db,args);
      case 'coldstart.batches': return listImportBatches(db);
      case 'coldstart.revert': return revertImportBatch(db,args);
      case 'settings.set': return updateSettings(db,args);
      case 'dimensions.add': return addDimension(db,args);
      case 'auth_sources.toggle': {
        check(['online','down','unknown'].includes(args.status),'INVALID_SOURCE_STATUS');
        check(db.prepare('UPDATE auth_sources SET status=?,updated_at=? WHERE id=?').run(args.status,now(),args.id).changes,'NOT_FOUND');
        return authSource(db.prepare('SELECT * FROM auth_sources WHERE id=?').get(args.id));
      }
      case 'project.team.set': return updateTeam(db,args);
      case 'role_runs.record': return recordRole(db,args);
      case 'quotas.list': return quotas(db);
      case 'quotas.upsert': return upsertQuota(db,args);
      case 'usage.list': return usage(db,args);
      case 'preferences.revise': return changePreference(db,args,'revise');
      case 'preferences.verify': return changePreference(db,args,'verify');
      case 'preferences.remove': return changePreference(db,args,'remove');
      case 'project.list': return db.prepare('SELECT * FROM projects ORDER BY name,id').all();
      case 'project.bind': return bindProject(db,args.projectRoot,args);
      case 'project.privacy.set': return setProjectPrivacy(db,projectId(db,args),args);
      case 'handoff.list': return db.prepare('SELECT * FROM handoffs WHERE project_id=? ORDER BY version DESC').all(projectId(db,args));
      case 'handoff.save': return saveHandoff(db,args,args.fromHost);
      case 'roles.summary': return summarizeProjectRoles(db,projectId(db,args));
      case 'roles.recommend': return recommendTeam(db,projectId(db,args),args);
      case 'models.scores': return modelScores(db,args.dimId??'all');
      case 'ratings.record': return recordRatingEvent(db,args);
      case 'ratings.revoke': return revokeRatingEvent(db,args.eventId);
      case 'preferences.list': return listPreferences(db,projectId(db,args,{optional:true}));
      case 'preferences.decide': return decidePreference(db,args);
      case 'guards.get': return getGuards(db,{projectDir:args.projectRoot});
      case 'guards.set': return updateGuards(db,args.guards??args);
      case 'connect.preview': {
        const preview=previewConnection(args.host,{...args,homeDir:homes.get(db)});
        if(preview.state!=='previewed') return preview;
        const previewId=randomUUID();
        if(previews.size>=32) previews.delete(previews.keys().next().value);
        previews.set(previewId,preview);
        return {state:preview.state,previewId,diff:preview.diff,hashes:preview.hashes};
      }
      case 'connect.apply': {
        const preview=previews.get(args.previewId);
        check(preview,'PREVIEW_REQUIRED');
        const result=applyConnection(preview,args);
        if(result.state==='installed'||result.state==='unlinked') previews.delete(args.previewId);
        return result;
      }
      case 'connect.uninstall': return uninstallConnection(args.host,{...args,homeDir:homes.get(db)});
      case 'shutdown': return {shutdown:true};
      default:check(false,'METHOD_NOT_FOUND');
    }
  };
}
function acquireInstance(db) {
  // SQLite's OS file lock releases on process death, including an ungraceful exit.
  // The separate lock file contains no application data and never blocks MCP writes.
  const mask=process.umask(0o077);
  let lock;
  try {
    lock=new DatabaseSync(path.join(homes.get(db),'schema.lock'));
    lock.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
    return ()=>lock.close();
  } catch(error) {
    lock?.close();
    if([5,6].includes(error.errcode&255)) check(false,'DAEMON_ALREADY_RUNNING');
    throw error;
  } finally {process.umask(mask);}
}
export async function runDaemon(homeDir) {
  const db=openV4Db(homeDir);
  let release;
  try {
    release=acquireInstance(db);
    const dispatch=createDispatcher(db);
    await serveLines(process.stdin,async line=>{
      let requestId=null,shutdown=false;
      let reply;
      try {
        check(line!==null,'MESSAGE_TOO_LARGE');
        let request;
        try {request=JSON.parse(line);} catch {check(false,'PARSE_ERROR');}
        requestId=request?.requestId??null;
        check(typeof requestId==='string'&&/^[\w.-]{1,128}$/.test(requestId),'INVALID_REQUEST');
        check(request.protocolVersion===1,'UNSUPPORTED_PROTOCOL');
        check(typeof request.method==='string','INVALID_REQUEST');
        const args=request.params??request.data??{};
        check(args&&typeof args==='object'&&!Array.isArray(args),'INVALID_REQUEST');
        const method=request.method;
        const idempotent=['handoff.save','ratings.revoke','preferences.decide'].includes(method);
        const result=idempotent?withIdempotentTx(db,method,requestId,args,()=>dispatch(method,args),{redactResult:value=>value}):await dispatch(method,args);
        reply={protocolVersion:1,requestId,ok:true,result};
        shutdown=method==='shutdown';
      } catch(error) {
        reply={protocolVersion:1,requestId,ok:false,error:{code:error.studioCode??'STUDIO_ERROR'}};
      }
      const output=JSON.stringify(reply);
      process.stdout.write((Buffer.byteLength(output)<=MAX_MESSAGE?output:JSON.stringify({protocolVersion:1,requestId,ok:false,error:{code:'MESSAGE_TOO_LARGE'}}))+'\n');
      return !shutdown;
    });
  } finally {release?.();db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {await runDaemon(process.argv[2]);}
  catch(error) {process.stderr.write((error.studioCode??'DAEMON_START_FAILED')+'\n');process.exitCode=1;}
}
