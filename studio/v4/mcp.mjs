import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {assertLocalPath,check,contentHash,getSetting,now,openV4Db,safeText,sha,transaction,within} from './db.mjs';
import {collectionPolicy,requireBoundProject} from './policy.mjs';
import {getGuards} from './guards.mjs';
import {canonicalHostKey,modelScores,recommendTeam,recordRatingEvent,summarizeProjectRoles} from './scoring.mjs';

export const MAX_MESSAGE=512*1024;
export {safeText};
function checkTextTree(value) {
  if(typeof value==='string') safeText(value);
  else if(value&&typeof value==='object') Object.values(value).forEach(checkTextTree);
}
function fileHashes(root,files) {
  check(Array.isArray(files)&&files.length<=64&&new Set(files).size===files.length);
  return files.map(rel=>{
    check(typeof rel==='string'&&!path.isAbsolute(rel)&&!rel.includes(':')&&rel.split(/[\\/]/).every(part=>part&&part!=='.'&&part!=='..'&&part.toLowerCase()!=='.git'),'UNSAFE_PATH');
    const file=assertLocalPath(path.resolve(root,rel),{missing:true});
    check(within(root,file),'UNSAFE_PATH');
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat) return [rel,null];
    check(stat.isFile()&&stat.nlink===1&&stat.size<=2e6,'UNSAFE_PATH');
    return [rel,sha(fs.readFileSync(file))];
  });
}
function gitState(root) {
  const entry=path.join(root,'.git');
  if(!fs.existsSync(entry)) return null;
  const read=(file,limit)=>{
    if(!fs.existsSync(file)) return null;
    const canonical=assertLocalPath(file);
    const stat=fs.statSync(canonical);
    check(stat.isFile()&&stat.nlink===1&&stat.size<=limit,'GIT_UNVERIFIED');
    return fs.readFileSync(canonical);
  };
  try {
    // Inspect Git metadata directly. This avoids invoking configured filters,
    // hooks, credential helpers, or any external command during a handoff.
    let gitDir=assertLocalPath(entry);
    if(fs.statSync(gitDir).isFile()) {
      const pointer=read(gitDir,4096).toString('utf8').trim();
      check(pointer.startsWith('gitdir: '),'GIT_UNVERIFIED');
      gitDir=assertLocalPath(path.resolve(root,pointer.slice(8)));
    }
    const head=read(path.join(gitDir,'HEAD'),4096);
    check(head,'GIT_UNVERIFIED');
    const commonPointer=read(path.join(gitDir,'commondir'),4096);
    const common=commonPointer?assertLocalPath(path.resolve(gitDir,commonPointer.toString('utf8').trim())):gitDir;
    const ref=head.toString('utf8').trim();
    let refHash=null;
    if(ref.startsWith('ref: ')) {
      const name=ref.slice(5);
      check(name.startsWith('refs/')&&!name.split('/').includes('..'),'GIT_UNVERIFIED');
      const target=path.resolve(common,name);
      check(within(common,target),'GIT_UNVERIFIED');
      const bytes=read(target,4096)??read(path.join(common,'packed-refs'),4*1024*1024);
      refHash=bytes?sha(bytes):null;
    }
    const index=read(path.join(gitDir,'index'),32*1024*1024);
    return {headHash:sha(head),refHash,indexHash:index?sha(index):null,coverage:'HEAD, refs and index'};
  } catch {return {unverified:true};}
}
export function saveHandoff(db,args,host) {
  const project=requireBoundProject(db,args.projectRoot);
  const {parentVersion,goal,architecture='',done='',openItems='',nextStep='',files=[],fromHost=host??null}=args;
  check(Number.isSafeInteger(parentVersion)&&parentVersion>=0);
  check(typeof goal==='string'&&goal.trim());
  [goal,architecture,done,openItems,nextStep].forEach(safeText);
  if(fromHost!==null) safeText(fromHost);
  const hashes=fileHashes(project.root_path,files);
  check(hashes.every(row=>row[1]!==null),'MISSING_FILE');
  const git=gitState(project.root_path);
  return transaction(db,()=>{
    const latest=db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM handoffs WHERE project_id=?').get(project.id).version;
    check(latest===parentVersion,'PARENT_CONFLICT');
    const id=randomUUID(),version=latest+1;
    db.prepare('INSERT INTO handoffs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,project.id,version,latest,fromHost,goal,architecture,done,openItems,nextStep,JSON.stringify(hashes),JSON.stringify(git),now());
    return {id,version};
  });
}
export function listPreferences(db,projectId,{activeOnly=false}={}) {
  return db.prepare(`SELECT * FROM preferences WHERE (privacy_class='standard' OR (privacy_class='project_only' AND source_project=?)) AND (?=0 OR status='active') ORDER BY updated_at DESC,id`).all(projectId??null,+activeOnly);
}
export function decidePreference(db,{id,status,text,reason=''}) {
  check(['active','paused','ignored','pending'].includes(status));
  if(text!==undefined) safeText(text);
  safeText(reason);
  return transaction(db,()=>{
    const previous=db.prepare('SELECT * FROM preferences WHERE id=?').get(id);
    check(previous,'NOT_FOUND');
    const updated=text??previous.text;
    if(updated!==previous.text) {
      const revision=db.prepare('SELECT COALESCE(MAX(revision),0)+1 AS next FROM preference_revisions WHERE preference_id=?').get(id).next;
      db.prepare('INSERT INTO preference_revisions VALUES(?,?,?,?,?,?)').run(randomUUID(),id,revision,updated,reason,now());
    }
    db.prepare('UPDATE preferences SET status=?,text=?,verified_at=?,updated_at=? WHERE id=?').run(status,updated,status==='active'?now():previous.verified_at,now(),id);
    return {id,status};
  });
}
export function resume(db,args) {
  const project=args.projectRoot==null?null:requireBoundProject(db,args.projectRoot);
  const pendingPreferencesCount=db.prepare("SELECT count(*) n FROM preferences WHERE status='pending' AND (privacy_class='standard' OR (privacy_class='project_only' AND source_project=?))").get(project?.id??null).n;
  const preferences=listPreferences(db,project?.id??null,{activeOnly:true});
  const pending=args.includePending?{pendingPreferences:listPreferences(db,project?.id??null).filter(p=>p.status==='pending')}:{};
  if(!project) return {project:null,latest:0,record:null,changed:[],gitChanged:false,
    boundProjects:db.prepare('SELECT id,name,root_path,privacy_mode FROM projects WHERE root_path IS NOT NULL ORDER BY name,id').all(),
    preferences,pendingPreferencesCount,...pending,guards:getGuards(db),roles:null};
  const latest=db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM handoffs WHERE project_id=?').get(project.id).version;
  const version=args.version??latest;
  const record=db.prepare('SELECT * FROM handoffs WHERE project_id=? AND version=?').get(project.id,version)??null;
  if(args.version!==undefined) check(record,'NO_VERSION');
  const previous=record?JSON.parse(record.files_hash_json??'[]'):[];
  const current=fileHashes(project.root_path,previous.map(row=>row[0]));
  return {project,latest,record,changed:current.filter((row,i)=>row[1]!==previous[i][1]).map(row=>row[0]),
    gitChanged:record?contentHash(gitState(project.root_path))!==contentHash(JSON.parse(record.git_state_json??'null')):false,
    preferences,pendingPreferencesCount,...pending,guards:getGuards(db,{projectDir:project.root_path}),roles:summarizeProjectRoles(db,project.id)};
}
export function saveNote(db,args) {
  const project=requireBoundProject(db,args.projectRoot);
  const {id=randomUUID(),revision,title,body,deleted=false}=args;
  check(typeof id==='string'&&/^[\w.-]{1,128}$/.test(id),'INVALID_INPUT');
  check(Number.isSafeInteger(revision)&&revision>=0&&typeof deleted==='boolean');
  safeText(title);safeText(body);
  return transaction(db,()=>{
    const previous=db.prepare('SELECT * FROM notes WHERE id=?').get(id);
    check(previous?previous.project_id===project.id&&previous.revision===revision:revision===0&&!deleted,'STALE_REVISION');
    db.prepare('INSERT INTO notes VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,title=excluded.title,body=excluded.body,deleted=excluded.deleted,updated_at=excluded.updated_at')
      .run(id,project.id,revision+1,title,body,+deleted,now());
    return {id,revision:revision+1,deleted};
  });
}
export function capture(db,args,host) {
  return transaction(db,()=>{
    const project=requireBoundProject(db,args.projectRoot);
    check(!getSetting(db,'paused'),'COLLECTION_PAUSED');
    const policy=collectionPolicy(project);
    check(policy.perf||policy.pref,'COLLECTION_DISABLED');
    checkTextTree(args);
    const {items,preferenceCandidate,eventId}=args;
    check(typeof eventId==='string'&&eventId.length>0);
    check((items?.length&&policy.perf)||(preferenceCandidate&&policy.pref),'COLLECTION_DISABLED');
    let rating=null;
    if(items?.length&&policy.perf) {
      const {preferenceCandidate:ignored,projectRoot,...ratingArgs}=args;
      rating=recordRatingEvent(db,{...ratingArgs,host:host??null,projectId:project.id});
    }
    let preferenceId=null;
    if(preferenceCandidate&&policy.pref) {
      const pref=typeof preferenceCandidate==='string'?{text:preferenceCandidate}:preferenceCandidate;
      check(typeof pref.text==='string'&&pref.text.trim());
      preferenceId=contentHash([project.id,eventId,'preference']);
      const old=db.prepare('SELECT text,category,rationale FROM preferences WHERE id=?').get(preferenceId);
      const category=pref.category??'general',rationale=pref.rationale??'';
      if(old) check(old.text===pref.text&&old.category===category&&old.rationale===rationale,'REQUEST_CONFLICT');
      else db.prepare('INSERT INTO preferences VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(preferenceId,'pending',policy.privacyClass,category,pref.text,rationale,project.id,null,null,now(),now());
    }
    return {rating,preferenceId,privacyClass:policy.privacyClass,allowedChannels:policy.allowedChannels,localOnly:true};
  });
}
export function callTool(db,name,args={},host) {
  check(args&&typeof args==='object'&&!Array.isArray(args));
  switch(name) {
    case 'studio_resume': return resume(db,args);
    case 'studio_handoff_save': return saveHandoff(db,args,host);
    case 'studio_notes': {
      const project=requireBoundProject(db,args.projectRoot);
      const query=args.query??'';
      check(typeof query==='string');
      return db.prepare('SELECT * FROM notes WHERE project_id=? AND deleted=0 ORDER BY updated_at DESC').all(project.id)
        .filter(note=>(note.title+' '+note.body).toLowerCase().includes(query.toLowerCase()));
    }
    case 'studio_note_save': return saveNote(db,args);
    case 'studio_models': {
      const project=args.projectRoot?requireBoundProject(db,args.projectRoot):null;
      const scores=modelScores(db,args.dimId??'all');
      if(!args.recommend) return {scores};
      check(project,'UNBOUND_PROJECT');
      const hosts=db.prepare('SELECT * FROM quota_snapshots').all().map(h=>({...h,host:canonicalHostKey(h.host),connected:!!h.connected}));
      const observed=db.prepare('SELECT DISTINCT model_id AS modelId,host FROM rating_events WHERE host IS NOT NULL AND revoked=0 UNION SELECT DISTINCT actual_model AS modelId,host FROM role_runs WHERE actual_model IS NOT NULL').all().map(m=>({...m,host:canonicalHostKey(m.host)}));
      const models=[...new Map(observed.map(m=>[JSON.stringify([m.modelId,m.host]),m])).values()];
      return {scores,team:recommendTeam(db,project.id,{models,hosts})};
    }
    case 'studio_capture': return capture(db,args,host);
    default: check(false,'METHOD_NOT_FOUND');
  }
}
const definitions={
  studio_resume:{required:[],optional:['projectRoot','version','includePending'],description:'Returns the handoff when projectRoot is provided, active personal preferences, pending preference count, and engineering guards (guards). Optionally include pending preferences.'},
  studio_handoff_save:{required:['projectRoot','parentVersion','goal'],optional:['architecture','done','openItems','nextStep','files','fromHost']},
  studio_notes:{required:['projectRoot'],optional:['query']},
  studio_note_save:{required:['projectRoot','revision','title','body'],optional:['id','deleted']},
  studio_models:{required:[],optional:['projectRoot','dimId','task','recommend']},
  studio_capture:{required:['projectRoot','eventId','modelId'],optional:['origin','effort','items','preferenceCandidate','observedAt','normalizeWeights','recentEligible']}
};
export const tools=Object.entries(definitions).map(([name,{required,optional,description}])=>({
  name,description:description??name+' — explicit Studio operation on a previously bound project.',
  inputSchema:{type:'object',required,additionalProperties:false,properties:Object.fromEntries([...required,...optional].map(key=>[key,
    ['version','parentVersion','revision'].includes(key)?{type:'integer'}:['deleted','recommend','normalizeWeights','recentEligible','includePending'].includes(key)?{type:'boolean'}:['files','items'].includes(key)?{type:'array'}:key==='preferenceCandidate'?{}:{type:'string'}]))}
}));
// Frame limits are enforced before parsing and oversized lines are discarded through LF.
export async function serveLines(input,handler) {
  let parts=[],length=0,oversized=false;
  for await(const raw of input) {
    const chunk=Buffer.from(raw);
    let start=0;
    while(start<chunk.length) {
      const end=chunk.indexOf(10,start);
      const segment=chunk.subarray(start,end===-1?chunk.length:end);
      length+=segment.length;
      if(length>MAX_MESSAGE) {oversized=true;parts=[];}
      if(!oversized) parts.push(segment);
      if(end===-1) break;
      const text=oversized?null:Buffer.concat(parts).toString('utf8');
      parts=[];length=0;oversized=false;start=end+1;
      if(await handler(text)===false) return;
    }
  }
  if(length) await handler(oversized?null:Buffer.concat(parts).toString('utf8'));
}
export async function runMcp(homeDir,host) {
  const db=openV4Db(homeDir);
  try {
    await serveLines(process.stdin,line=>{
      let id=null;
      const send=reply=>{
        const wellFormed=(_,v)=>typeof v==='string'?v.toWellFormed():v;
        const value=JSON.stringify({jsonrpc:'2.0',id,...reply},wellFormed);
        process.stdout.write((Buffer.byteLength(value)<=MAX_MESSAGE?value:JSON.stringify({jsonrpc:'2.0',id,error:{code:-32603,message:'MESSAGE_TOO_LARGE'}},wellFormed))+'\n');
      };
      try {
        if(line===null) {send({error:{code:-32600,message:'MESSAGE_TOO_LARGE'}});return;}
        const m=JSON.parse(line);
        id=m?.id??null;
        if(m?.jsonrpc!=='2.0'||typeof m.method!=='string') {send({error:{code:-32600,message:'INVALID_REQUEST'}});return;}
        if(!Object.hasOwn(m,'id')) return;
        let result;
        if(m.method==='initialize') result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'noematic-studio',version:'4.6.0'}};
        else if(m.method==='ping') result={};
        else if(m.method==='tools/list') result={tools};
        else if(m.method==='tools/call') {
          const {name,arguments:args={}}=m.params??{};
          try {
            check(Object.hasOwn(definitions,name),'METHOD_NOT_FOUND');
            const def=definitions[name];
            check(args&&typeof args==='object'&&Object.keys(args).every(k=>[...def.required,...def.optional].includes(k))&&def.required.every(k=>Object.hasOwn(args,k)));
            result={content:[{type:'text',text:JSON.stringify(callTool(db,name,args,host),(_,v)=>typeof v==='string'?v.toWellFormed():v)}]};
          } catch(error) {result={isError:true,content:[{type:'text',text:JSON.stringify({code:error.studioCode??'STUDIO_ERROR'})}]};}
        } else {send({error:{code:-32601,message:'METHOD_NOT_FOUND'}});return;}
        send({result});
      } catch {send({error:{code:-32700,message:'PARSE_ERROR'}});}
    });
  } finally {db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) await runMcp(process.argv[2],process.argv[3]);
