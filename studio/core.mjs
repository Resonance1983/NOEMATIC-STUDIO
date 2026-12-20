import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {LIMIT,requireThat as check,object,contentHash,projectIdentity,localState} from '../work/s0-baseline/m3/core/protocol.mjs';

export {check,object};
export function fields(v,keys,optional=[]){
  check(object(v)&&Object.keys(v).every(k=>[...keys,...optional].includes(k))&&keys.every(k=>Object.hasOwn(v,k)));
}
export const token=s=>check(typeof s==='string'&&/^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(s));
export function text(s){
  check(typeof s==='string'&&s.trim()&&s.length<=3000&&!/[\x00-\x08]|(?:password|api[_-]?key|authorization|access_token)\s*[:=]|Bearer\s+\S+|-----BEGIN .*PRIVATE KEY|sk-[a-zA-Z0-9_-]{15,}/i.test(s));
}
function fingerprint(p){
  const i=fs.lstatSync(p,{bigint:true});
  check(!i.isSymbolicLink(),'UNSAFE_PATH');
  return [String(i.dev),String(i.ino),String(i.birthtimeNs)];
}
function snapshot(root,files){
  check(Array.isArray(files)&&files.length<=16&&new Set(files).size===files.length);
  const result=[];
  for(const rel of files){
    text(rel);
    check(rel.length<240&&rel.split('/').every(x=>/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(x)&&!/[ .]$/.test(x)&&! /^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(x)),'UNSAFE_PATH');
    let p=root;
    try{
      for(const name of rel.split('/')){
        p=path.join(p,name);
        fingerprint(p);
        check(fs.realpathSync.native(p)===p,'UNSAFE_PATH');
      }
      const stat=fs.statSync(p);
      check(stat.isFile()&&stat.nlink===1&&stat.size<=2e6,'UNSAFE_PATH');
      result.push([rel,createHash('sha256').update(fs.readFileSync(p)).digest('hex')]);
    }catch(e){if(e.code!=='ENOENT')throw e;result.push([rel,null]);}
  }
  return result;
}
function gitState(root){
  if(!fs.existsSync(path.join(root,'.git'))) return null;
  const git=(...args)=>execFileSync(path.join(process.env.ProgramFiles,'Git/cmd/git.exe'),
    ['--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=NUL',...args],
    {cwd:root,env:{SystemRoot:process.env.SystemRoot,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'},
    encoding:'utf8',timeout:4000,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
  try{
    const lines=git('status','--porcelain=v2','--branch','--ignore-submodules=all').split('\n');
    return {head:lines[0],branch:lines[1],dirty:lines.some(l=>!l.startsWith('#')),statusHash:contentHash(lines)};
  }catch{check(false,'GIT_UNVERIFIED');}
}
function identity(root){
  const meta=path.join(root,'.git');
  return contentHash([fingerprint(root),fs.existsSync(meta)?fingerprint(meta):null]);
}
function secure(dir,create){
  check(process.platform==='win32','WINDOWS_ONLY');
  const sys=process.env.SystemRoot;
  try{
    execFileSync(path.join(sys,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('private.ps1',import.meta.url))],
      {env:{SystemRoot:sys,STUDIO_HOME:dir,STUDIO_CREATE:create?'1':'0'},timeout:10000,windowsHide:true,stdio:'ignore'});
  }catch{check(false,'PRIVATE_DIRECTORY_REQUIRED');}
  check(fs.realpathSync.native(dir)===dir,'UNSAFE_PATH');
  for(const name of fs.readdirSync(dir)){
    const f=fs.lstatSync(path.join(dir,name),{throwIfNoEntry:false});
    if(!f)continue;
    check(/^studio-v3\.sqlite(-journal)?$/.test(name)&&f.isFile()&&f.nlink===1,'UNSAFE_PATH');
  }
}
function handoff(state,method,d,root){
  const history=state.history;
  if(method==='handoff.resume'){
    fields(d,[],['version']);
    const version=d.version??history.length;
    check(Number.isSafeInteger(version)&&version>=1&&version<=history.length,'NO_VERSION');
    const h=history[version-1],current=snapshot(root,h.files);
    const changed=current.filter((row,i)=>row[1]!==h.hashes[i][1]).map(x=>x[0]);
    return {record:h,latest:history.length,changed,gitChanged:contentHash(gitState(root))!==contentHash(h.git),readOnly:true,grants:[]};
  }
  fields(d,['parent','goal','architecture','reason','phase','plan','task','done','open','pause','next','files']);
  check(d.parent===history.length,'PARENT_CONFLICT');
  for(const k of Object.keys(d))if(!['files','parent'].includes(k))text(d[k]);
  const hashes=snapshot(root,d.files);
  check(hashes.every(x=>x[1]),'MISSING_FILE');
  const version=history.length+1,id=randomUUID();
  history.push({...d,version,id,hashes,git:gitState(root),at:new Date().toISOString()});
  return {version,id};
}
const methods=new Map([['project.bind',true],['handoff.save',true],['handoff.resume',false],['storage.recover',true]]);
const handlers=new Map();
export function register(name,write,fn){methods.set(name,write);handlers.set(name,fn);}
export function handle(q,dir=process.cwd()){
  check(Buffer.byteLength(JSON.stringify(q))<=LIMIT);
  fields(q,['schemaVersion','requestId','method','data']);
  check(q.schemaVersion===1&&methods.has(q.method)&&object(q.data));token(q.requestId);
  const {root,projectId}=projectIdentity(dir);
  check(path.resolve(dir)===root,'UNSAFE_PATH');
  const home=localState(root),file=path.join(home,'studio-v3.sqlite');
  const write=methods.get(q.method),bind=q.method==='project.bind';
  if(!bind)check(fs.existsSync(file),'UNBOUND');
  secure(home,bind);
  const recover=q.method==='storage.recover';
  if(recover)fields(q.data,[]);
  const db=new DatabaseSync(file,{readOnly:!write});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;'+(write?'BEGIN IMMEDIATE':'BEGIN'));
    if(bind){
      fields(q.data,[]);
      db.exec('CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,body TEXT NOT NULL);CREATE TABLE IF NOT EXISTS receipts(project TEXT,request TEXT,hash TEXT,result TEXT,PRIMARY KEY(project,request))');
    }
    const row=db.prepare('SELECT body FROM projects WHERE id=?').get(projectId);
    check(row||bind,'UNBOUND');
    const state=row?JSON.parse(row.body):{schema:1,key:randomUUID(),worktree:identity(root),history:[]};
    check(state.schema===1&&state.worktree===identity(root),'BINDING_CHANGED');
    if(recover){
      check(db.prepare('PRAGMA quick_check').get().quick_check==='ok','CORRUPT');
      db.exec('COMMIT');
      return {healthy:true,latest:state.history.length};
    }
    const hash=contentHash(q);
    if(write){
      const r=db.prepare('SELECT hash,result FROM receipts WHERE project=? AND request=?').get(projectId,q.requestId);
      if(r){check(r.hash===hash,'REQUEST_CONFLICT');check(r.result!=='null','RETIRED_RECEIPT');return JSON.parse(r.result);}
    }
    if(handlers.has(q.method)){
      if(write)db.exec('CREATE TABLE IF NOT EXISTS personal(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
      if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='personal'").get()){
        const p=db.prepare('SELECT body FROM personal WHERE id=1').get();
        if(p)state.personal=JSON.parse(p.body);
      }
    }
    const result=bind ? {projectKey:state.key}
      : handlers.has(q.method) ? handlers.get(q.method)(state,q.data,root)
      : handoff(state,q.method,q.data,root);
    if(write){
      if(state.personal){
        db.prepare('INSERT OR REPLACE INTO personal VALUES(1,?)').run(JSON.stringify(state.personal));
        delete state.personal;
      }
      db.prepare('INSERT OR REPLACE INTO projects VALUES(?,?)').run(projectId,JSON.stringify(state));
      db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(projectId,q.requestId,hash,(q.method.startsWith('feedback.')||q.method==='approval.claim')?'null':JSON.stringify(result));
    }
    db.exec('COMMIT');
    return result;
  }catch(e){
    // SQLite READONLY_ROLLBACK: an interrupted write left a hot rollback journal.
    if(!write&&e.errcode===776)check(false,'RECOVERY_REQUIRED');
    throw e;
  }finally{db.close();}
}