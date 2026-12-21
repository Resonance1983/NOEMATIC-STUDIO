import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {check,homes,openV4Db,withIdempotentTx} from './db.mjs';
import {bindProject,requireBoundProject,setProjectPrivacy} from './policy.mjs';
import {getGuards,setGuards} from './guards.mjs';
import {applyConnection,previewConnection,uninstallConnection} from './global-connect.mjs';
import {modelScores,recommendTeam,recordRatingEvent,revokeRatingEvent,summarizeProjectRoles} from './scoring.mjs';
import {decidePreference,listPreferences,MAX_MESSAGE,saveHandoff,serveLines} from './mcp.mjs';

function projectId(db,args,{optional=false}={}) {
  if(args.projectRoot) return requireBoundProject(db,args.projectRoot).id;
  if(!args.projectId&&optional) return null;
  const row=db.prepare('SELECT root_path FROM projects WHERE id=?').get(args.projectId??null);
  check(row?.root_path,'UNBOUND_PROJECT');
  return requireBoundProject(db,row.root_path).id;
}
export function createDispatcher(db) {
  const previews=new Map();
  return (method,args={})=>{
    switch(method) {
      case 'health': return {healthy:true,protocolVersion:1,schemaVersion:db.prepare('PRAGMA user_version').get().user_version};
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
      case 'guards.set': return setGuards(db,args.guards??args);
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
    await serveLines(process.stdin,line=>{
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
        const result=idempotent?withIdempotentTx(db,method,requestId,args,()=>dispatch(method,args),{redactResult:value=>value}):dispatch(method,args);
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
