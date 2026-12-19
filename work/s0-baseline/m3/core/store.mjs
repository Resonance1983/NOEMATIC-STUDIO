import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {upgrade,flowSchema,workflow} from './workflow.mjs';
import {initUsage,usageSchema,usage} from './usage.mjs';
import {requireThat,digest,contentHash,localState} from './protocol.mjs';

const schema = [
  'CREATE TABLE migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  'CREATE TABLE projects(id TEXT PRIMARY KEY, canonical_root TEXT NOT NULL UNIQUE)',
  'CREATE TABLE plans(project_id TEXT REFERENCES projects(id), id TEXT, input_hash TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(project_id,id))',
  'CREATE TABLE events(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, plan_id TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(project_id,plan_id) REFERENCES plans(project_id,id), UNIQUE(project_id,plan_id,kind))'
];
const appId=0x53544331;
const fileName='studio.sqlite';

function privateDir(dir,create){
  if(process.platform==='win32'){
    const trusted=path.resolve(process.env.ProgramFiles).toLowerCase()+path.sep;
    const shell=process.env.PATH.split(path.delimiter).map(p=>path.join(p,'pwsh.exe'))
      .find(p=>path.resolve(p).toLowerCase().startsWith(trusted) && fs.existsSync(p));
    requireThat(shell,'UNSUPPORTED');
    const r=spawnSync(shell,['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('private.ps1',import.meta.url))],
      {env:{SystemRoot:process.env.SystemRoot,ProgramFiles:process.env.ProgramFiles,
        USERPROFILE:process.env.USERPROFILE,TEMP:process.env.TEMP,TMP:process.env.TMP,
        POWERSHELL_TELEMETRY_OPTOUT:'1',POWERSHELL_UPDATECHECK:'Off',
        STUDIO_HOME:dir,STUDIO_CREATE:create?'1':'0'},
        encoding:'utf8',timeout:10000,windowsHide:true});
    requireThat(r.status===0 && /^S-1-[0-9-]+$/.test(r.stdout.trim()),'AUTH_REQUIRED');
  } else {
    // No POSIX persistence until the local volume and access checks are verified.
    requireThat(false,'UNSUPPORTED');
  }
  requireThat(fs.realpathSync.native(dir)===dir,'POLICY_DENIED');
  for(const name of fs.readdirSync(dir)){
    requireThat(name==='authority.json'||/^(studio\.sqlite|snapshot-[a-f0-9]{64}\.sqlite|b[a-f0-9]{12}\.db)(-shm|-wal|-journal)?$/.test(name),'POLICY_DENIED');
    const st=fs.lstatSync(path.join(dir,name),{throwIfNoEntry:false});
    requireThat(!st || (st.isFile() && st.nlink===1),'POLICY_DENIED');
  }
}
function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{
    const result=fn();
    db.exec('COMMIT');
    return result;
  }catch(e){
    if(db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}
function checkSchema(db,create){
  const {application_id:id}=db.prepare('PRAGMA application_id').get();
  const {user_version:v}=db.prepare('PRAGMA user_version').get();
  const tables=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name!='sqlite_sequence' ORDER BY rowid").all();
  if(v===0 && id===0 && tables.length===0 && create){
    for(const sql of schema) db.exec(sql);
    db.prepare('INSERT INTO migrations VALUES(1,?)').run(new Date().toISOString());
    db.exec('PRAGMA application_id='+appId+'; PRAGMA user_version=1');
  }else{
    requireThat(id===appId && [1,2,3].includes(v),'UNSUPPORTED');
    requireThat(digest(tables.map(t=>t.sql))===digest([...schema,...(v>=2?flowSchema:[]),...(v===3?usageSchema:[])]) &&
      (v<3 || db.prepare('SELECT 1 FROM migrations WHERE version=3').get()) &&
      (v===1 || db.prepare('SELECT 1 FROM migrations WHERE version=2').get()) &&
      !db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get() &&
      db.prepare('SELECT count(*) n FROM migrations WHERE version=1').get().n===1,'STALE_DATA');
  }
}
function save(db,q,ctx){
  const {projectId,requestId}=q;
  const hash=contentHash([q.data,ctx.contractHash]);
  const prev=db.prepare('SELECT input_hash,snapshot FROM plans WHERE project_id=? AND id=?').get(projectId,requestId);
  if(prev){
    requireThat(prev.input_hash===hash,'CONFLICT');
    return JSON.parse(prev.snapshot);
  }
  const now=new Date().toISOString();
  const snapshot={planId:requestId,projectId,createdAt:now,contractHash:ctx.contractHash,
    ...ctx.plan,executable:false};
  db.prepare('INSERT INTO projects VALUES(?,?) ON CONFLICT(id) DO NOTHING').run(projectId,ctx.root);
  db.prepare('INSERT INTO plans VALUES(?,?,?,?)').run(projectId,requestId,hash,JSON.stringify(snapshot));
  db.prepare("INSERT INTO events(project_id,plan_id,kind,created_at) VALUES(?,?,'PLANNED',?)").run(projectId,requestId,now);
  return snapshot;
}
export async function store(q,ctx){
  const dir=localState(ctx.root);
  const file=path.join(dir,fileName);
  // Leave room for SQLite's rollback journal on Windows.
  requireThat(dir.length<=230,'UNSUPPORTED');
  const create=q.method==='task.plan';
  if(!create && !fs.existsSync(file)) requireThat(false,'STALE_DATA');
  privateDir(dir,create);
  const writable=create||['workflow.init','workflow.apply','usage.init','usage.apply','usage.pull'].includes(q.method);
  const db=new DatabaseSync(file,{readOnly:!writable,allowExtension:false});
  try{
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    if(create){
      transaction(db,()=>checkSchema(db,true));
      requireThat(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode==='wal','UNSUPPORTED');
      return transaction(db,()=>{checkSchema(db,false);return save(db,q,ctx)});
    }
    checkSchema(db,false);
    if(q.method.startsWith('workflow.')||q.method.startsWith('usage.')){
      const action=()=>{
        checkSchema(db,false);
        if(q.method==='workflow.init')return upgrade(db);
        const v=db.prepare('PRAGMA user_version').get().user_version;
        requireThat(v>=2,'UNSUPPORTED');
        if(q.method==='usage.init')return initUsage(db);
        if(q.method.startsWith('usage.'))requireThat(v===3,'UNSUPPORTED');
        const trust=path.join(dir,'authority.json');
        requireThat(fs.existsSync(trust) && fs.statSync(trust).size<=65536,'AUTH_REQUIRED');
        return (q.method.startsWith('usage.')?usage:workflow)(db,q,ctx.root,JSON.parse(fs.readFileSync(trust,'utf8')));
      };
      if(writable)return transaction(db,action);
      db.exec('BEGIN');
      try{return action()}finally{db.exec('ROLLBACK')}
    }
    if(q.method==='task.read'){
      const row=db.prepare('SELECT snapshot FROM plans WHERE project_id=? AND id=?').get(q.projectId,q.data.planId);
      requireThat(row,'STALE_DATA');
      return JSON.parse(row.snapshot);
    }
    requireThat(q.method==='storage.backup','UNSUPPORTED');
    const dest=path.join(dir,'snapshot-'+digest([q.projectId,q.requestId])+'.sqlite');
    requireThat(!fs.existsSync(dest),'CONFLICT');
    // SQLite's Windows VFS may reject a long snapshot path even when Node can
    // open it. Verify under a short private name, publish without overwriting.
    const stage=path.join(dir,'b'+randomBytes(6).toString('hex')+'.db');
    fs.closeSync(fs.openSync(stage,'wx',0o600));
    try{
      await backup(db,stage);
      const verify=new DatabaseSync(stage);
      try{
        requireThat(verify.prepare('PRAGMA journal_mode=DELETE').get().journal_mode==='delete','STALE_DATA');
        checkSchema(verify,false);
        requireThat(verify.prepare('PRAGMA integrity_check').get().integrity_check==='ok' &&
          verify.prepare('PRAGMA foreign_key_check').all().length===0,'STALE_DATA');
      }finally{verify.close()}
      fs.copyFileSync(stage,dest,fs.constants.COPYFILE_EXCL);
    }catch(e){
      if(e.code==='EEXIST') requireThat(false,'CONFLICT');
      throw e;
    }finally{fs.unlinkSync(stage)}
    return {file:dest,scope:'entire-local-store',verified:true};
  }finally{db.close()}
}
