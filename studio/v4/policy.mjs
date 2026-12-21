import fs from 'node:fs';
import path from 'node:path';
import {assertLocalPath,check,contentHash,homes,now,transaction,within,defaultGuards,getSetting,setSetting} from './db.mjs';

function fingerprint(file) {
  assertLocalPath(file);
  const st=fs.lstatSync(file,{bigint:true});
  return [String(st.dev),String(st.ino),String(st.birthtimeNs)];
}
export function resolveProjectIdentity(projectDir) {
  const root=assertLocalPath(projectDir);
  check(fs.statSync(root).isDirectory(),'UNSAFE_PATH');
  const git=path.join(root,'.git');
  const worktreeFp=contentHash([fingerprint(root),fs.lstatSync(git,{throwIfNoEntry:false})?fingerprint(git):null]);
  const projectId=contentHash(process.platform==='win32'?root.toLowerCase():root);
  return {root,projectId,worktreeFp};
}
function checkOverlap(db,root) {
  const home=homes.get(db);
  check(home&&!within(home,root)&&!within(root,home),'STORAGE_PROJECT_OVERLAP');
}
export function requireBoundProject(db,projectDir) {
  check(typeof projectDir==='string','UNBOUND_PROJECT');
  const identity=resolveProjectIdentity(projectDir);
  const project=db.prepare('SELECT * FROM projects WHERE id=?').get(identity.projectId);
  check(project?.root_path,'UNBOUND_PROJECT');
  checkOverlap(db,identity.root);
  check(project.worktree_fp===identity.worktreeFp && project.root_path===identity.root,'BINDING_CHANGED');
  return project;
}
export function bindProject(db,projectDir,{confirm=false,name,teamMode='auto',lockedRoles={}}={}) {
  check(confirm===true,'BIND_CONFIRMATION_REQUIRED');
  const {root,projectId,worktreeFp}=resolveProjectIdentity(projectDir);
  checkOverlap(db,root);
  check(['auto','locked'].includes(teamMode));
  return transaction(db,()=>{
    const previous=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
    if(previous) {
      check(previous.worktree_fp===worktreeFp,'BINDING_CHANGED');
      if(!previous.root_path) db.prepare('UPDATE projects SET root_path=?,name=?,bound_at=?,updated_at=? WHERE id=?').run(root,name??path.basename(root),now(),now(),projectId);
    } else db.prepare('INSERT INTO projects(id,root_path,worktree_fp,name,bound_at,team_mode,locked_roles_json,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(projectId,root,worktreeFp,name??path.basename(root),now(),teamMode,JSON.stringify(lockedRoles),now());
    return requireBoundProject(db,root);
  });
}
export function setProjectPrivacy(db,projectId,{privacyMode,collectPerf,collectPref}={}) {
  check([collectPerf,collectPref].every(x=>x===undefined||typeof x==='boolean'||x===0||x===1));
  return transaction(db,()=>{
    const p=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
    check(p?.root_path,'UNBOUND_PROJECT');
    requireBoundProject(db,p.root_path);
    const mode=privacyMode??p.privacy_mode;
    check(['standard','private','silent'].includes(mode));
    let perf=Number(collectPerf??(p.privacy_mode==='silent'?p.saved_perf:p.collect_perf));
    let pref=Number(collectPref??(p.privacy_mode==='silent'?p.saved_pref:p.collect_pref));
    let savedPerf=perf,savedPref=pref;
    if(mode==='silent') {
      savedPerf=p.privacy_mode==='silent'?p.saved_perf:p.collect_perf;
      savedPref=p.privacy_mode==='silent'?p.saved_pref:p.collect_pref;
      perf=pref=0;
    }
    db.prepare('UPDATE projects SET privacy_mode=?,collect_perf=?,collect_pref=?,saved_perf=?,saved_pref=?,updated_at=? WHERE id=?')
      .run(mode,perf,pref,savedPerf,savedPref,now(),projectId);
    // Once private, existing preferences from this project must also stay scoped.
    if(mode==='private') db.prepare("UPDATE preferences SET privacy_class='project_only' WHERE source_project=?").run(projectId);
    setSetting(db,'policyRev',(getSetting(db,'policyRev')??1)+1);
    return db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  });
}
export function collectionPolicy(project) {
  if(project.privacy_mode==='silent') return {perf:false,pref:false,channel:null,allowedChannels:[],privacyClass:null};
  const privateMode=project.privacy_mode==='private';
  return {perf:!!project.collect_perf,pref:!!project.collect_pref,
    channel:privateMode?'private_backup':'primary',allowedChannels:privateMode?['private_backup']:['primary','private_backup'],
    privacyClass:privateMode?'project_only':'standard'};
}
export function readContract(projectDir) {
  const file=path.join(projectDir,'.agents','agy-studio','contract.json');
  if(!fs.existsSync(file)) return {};
  assertLocalPath(file);
  check(fs.statSync(file).isFile(),'UNSAFE_PATH');
  try {
    const contract=JSON.parse(fs.readFileSync(file,'utf8'));
    check(contract&&typeof contract==='object'&&!Array.isArray(contract),'INVALID_CONTRACT');
    return contract;
  }
  catch {check(false,'INVALID_CONTRACT');}
}
export function evaluatePolicy({projectDir,globalGuards={},userPrefs={},stageApproval={},hostPolicy={},corePolicy={}}) {
  const {root}=resolveProjectIdentity(projectDir);
  const contract=readContract(root);
  const layers=[hostPolicy,corePolicy,contract,stageApproval,globalGuards,userPrefs];
  const globalReadonly=String(globalGuards.safety?.globalReadonly??'').split(',').map(root=>root.trim()).filter(Boolean);
  const forbiddenWriteRoots=[...new Set(['work/s0-baseline',...globalReadonly,...layers.flatMap(p=>p.boundaries?.forbiddenWriteRoots??p.forbiddenWriteRoots??[])])];
  const protectedPaths=[...new Set(layers.flatMap(p=>p.lanes?.protectedPaths??p.protectedPaths??[]))];
  const gitSetting=(key,fallback)=>layers.map(layer=>layer.git?.[key]??layer.safety?.[key]).find(value=>typeof value==='boolean')??fallback;
  const git={allowPush:gitSetting('allowPush',false),blockDestructiveReset:gitSetting('blockDestructiveReset',true)};
  const roles=Object.assign({},...layers.slice().reverse().map(p=>p.roles??{}));
  const guards={};
  for(const category of Object.keys(defaultGuards)) {
    guards[category]=Object.assign({},defaultGuards[category],...layers.slice().reverse().map(p=>p[category]??{}));
  }
  Object.assign(guards.safety,git);
  return {root,contract,forbiddenWriteRoots,protectedPaths,git,roles,guards,stageApproval};
}
export function checkWriteBoundary(policy,targetPath) {
  const deny=reason=>({allowed:false,reason});
  let target;
  try {
    check(typeof targetPath==='string'&&!targetPath.split(/[\\/]/).includes('..'),'UNSAFE_PATH');
    target=assertLocalPath(path.resolve(policy.root,targetPath),{missing:true});
  }
  catch {return deny('UNSAFE_PATH');}
  if(!within(policy.root,target)) return deny('OUTSIDE_PROJECT');
  for(const root of policy.forbiddenWriteRoots) {
    const forbidden=path.resolve(policy.root,root);
    if(within(forbidden,target)||within(target,forbidden)) return deny('FORBIDDEN_WRITE_ROOT');
  }
  for(const entry of policy.protectedPaths) {
    const protectedPath=path.resolve(policy.root,entry);
    if(within(protectedPath,target)||within(target,protectedPath)) return deny('PROTECTED_PATH');
  }
  return {allowed:true};
}
export function checkGitAction(policy,action) {
  const command=String(action).trim();
  if(/(?:^|\s)push(?:\s|$)/i.test(command)&&!policy.git.allowPush) return {allowed:false,reason:'PUSH_FORBIDDEN'};
  if(policy.git.blockDestructiveReset&&/(?:^|\s)(?:reset\s+.*--hard|clean\s+.*(?:-[a-z]*f|--force)|checkout\s+(?:--\s+)?\.|restore\s+|branch\s+.*(?:-[a-z]*D|--delete\s+.*--force))/i.test(command)) return {allowed:false,reason:'DESTRUCTIVE_GIT_FORBIDDEN'};
  return {allowed:true};
}
