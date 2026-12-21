import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {contentHash, requireThat as check} from '../../work/s0-baseline/m3/core/protocol.mjs';

export {check, contentHash};
export const now = () => new Date().toISOString();
export const sha = value => createHash('sha256').update(value).digest('hex');
export function safeText(value) {
  check(typeof value==='string'&&value.length<=30000,'INVALID_INPUT');
  check(!/[\x00-\x08]|(?:password|api[_-]?key|authorization|access[_-]?token|client[_-]?secret)["']?\s*[:=]|Bearer\s+\S+|-----BEGIN [^-]*PRIVATE KEY|sk-[a-zA-Z0-9_-]{15,}|gh[pousr]_[a-zA-Z0-9]{20,}|AKIA[A-Z0-9]{16}/i.test(value),'SENSITIVE_TEXT');
  return value;
}
export const homes = new WeakMap();
export const dimensions = {
  ui: ['webdev_arena'], code: ['swebench','livecode','aider'], fix: ['swebench','aider'],
  arch: ['gpqa','arena_overall'], agent: ['termbench','aa_index'],
  cn: ['arena_overall'], speed: ['aa_index']
};
export const sources = ['webdev_arena','swebench','livecode','aider','gpqa','termbench','arena_overall','aa_index'];
export const dimensionNames = {ui:'界面与审美',code:'代码编写',fix:'调试排错',arch:'方案与推理',agent:'长任务执行',cn:'理解与沟通',speed:'性价比'};
export const legacyDimensionNames = {ui:'前端审美',code:'工程实现',fix:'缺陷修复',arch:'架构推理',agent:'自主执行',cn:'中文表达',speed:'效率稳定'};
export const sourceNames = {webdev_arena:'WebDev Arena',swebench:'SWE-bench Verified',livecode:'LiveCodeBench',aider:'Aider Polyglot',gpqa:'GPQA Diamond',termbench:'Terminal-Bench / τ-bench',arena_overall:'Chatbot Arena',aa_index:'Artificial Analysis'};
export const defaultGuards = {
  safety: {blockDestructiveReset:true, allowPush:false, privacy:true},
  efficiency: {budget:true, context:true},
  quality: {noSelfAudit:true, stageApproval:true}
};
export function resolveHome(homeDir) {
  return homeDir ?? process.env.STUDIO_V4_HOME ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'NoematicStudio');
}
export function within(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep));
}
export function assertLocalPath(input, {missing=false}={}) {
  check(typeof input==='string' && path.isAbsolute(input) && !/^[\\/]{2}/.test(input),'UNSAFE_PATH');
  check(!input.split(/[\\/]/).includes('..'),'UNSAFE_PATH');
  const full=path.resolve(input);
  check(!full.slice(path.parse(full).root.length).includes(':'),'UNSAFE_PATH');
  let current=full;
  while (true) {
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if (stat) {
      const real=fs.realpathSync.native(current);
      check(!stat.isSymbolicLink() && (process.platform==='win32'?real.toLowerCase()===current.toLowerCase():real===current),'UNSAFE_PATH');
    } else check(missing,'UNSAFE_PATH');
    const parent=path.dirname(current);
    if(parent===current) break;
    current=parent;
  }
  return fs.existsSync(full)?fs.realpathSync.native(full):full;
}
function privateDirectory(dir, create) {
  assertLocalPath(dir,{missing:create});
  if(process.platform==='win32') {
    try {
      execFileSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',fileURLToPath(new URL('../private.ps1',import.meta.url))],
        {env:{SystemRoot:process.env.SystemRoot,STUDIO_HOME:dir,STUDIO_CREATE:create?'1':'0'},
          windowsHide:true,timeout:15000,stdio:'ignore'});
    } catch { check(false,'PRIVATE_DIRECTORY_REQUIRED'); }
  } else {
    if(create && !fs.existsSync(dir)) fs.mkdirSync(dir,{mode:0o700});
    const st=fs.statSync(dir);
    check(st.uid===process.getuid() && (st.mode&0o077)===0,'PRIVATE_DIRECTORY_REQUIRED');
    for(const name of fs.readdirSync(dir)) {
      const entry=fs.lstatSync(path.join(dir,name));
      check(entry.uid===process.getuid() && (entry.mode&0o077)===0,'PRIVATE_DIRECTORY_REQUIRED');
    }
  }
  check(fs.statSync(assertLocalPath(dir)).isDirectory(),'UNSAFE_PATH');
}
export function verifyPrivateHome(homeDir, {create=false,projectRoots=[]}={}) {
  const dir=assertLocalPath(resolveHome(homeDir),{missing:create});
  check(projectRoots.every(root=>!within(root,dir)&&!within(dir,root)),'STORAGE_PROJECT_OVERLAP');
  privateDirectory(dir,create);
  for(const name of fs.readdirSync(dir)) {
    const file=path.join(dir,name);
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!st) continue;
    assertLocalPath(file,{missing:true});
    if(name==='backups') {
      check(st.isDirectory(),'UNSAFE_PATH');
      privateDirectory(file,false);
      for(const backup of fs.readdirSync(file)) {
        const item=fs.lstatSync(path.join(file,backup),{throwIfNoEntry:false});
        if(!item) continue;
        check(/^s2-[a-f0-9]{64}\.sqlite(?:\.[0-9a-f-]{8,64}\.tmp)?$/.test(backup)&&item.isFile()&&item.nlink===1,'UNSAFE_PATH');
      }
    } else check(/^(studio-v4\.sqlite(?:-wal|-shm|-journal)?|schema\.lock|collector\.key|secrets\.dpapi(?:\.[0-9a-f-]{8,64}\.tmp)?)$/.test(name)&&st.isFile()&&st.nlink===1,'UNSAFE_PATH');
  }
  return dir;
}
const schema = `
CREATE TABLE projects(id TEXT PRIMARY KEY, root_path TEXT UNIQUE, worktree_fp TEXT NOT NULL, name TEXT NOT NULL, bound_at TEXT,
 privacy_mode TEXT NOT NULL DEFAULT 'standard' CHECK(privacy_mode IN ('standard','private','silent')),
 collect_perf INTEGER NOT NULL DEFAULT 1, collect_pref INTEGER NOT NULL DEFAULT 1,
 saved_perf INTEGER NOT NULL DEFAULT 1, saved_pref INTEGER NOT NULL DEFAULT 1,
 team_mode TEXT NOT NULL DEFAULT 'auto', locked_roles_json TEXT NOT NULL DEFAULT '{}', stage TEXT, lane TEXT, updated_at TEXT NOT NULL);
CREATE TABLE handoffs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), version INTEGER NOT NULL, parent_version INTEGER,
 from_host TEXT, goal TEXT, architecture TEXT, done TEXT, open_items TEXT, next_step TEXT, files_hash_json TEXT, git_state_json TEXT, created_at TEXT, UNIQUE(project_id,version));
CREATE TABLE notes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL, title TEXT, body TEXT, deleted INTEGER DEFAULT 0, updated_at TEXT);
CREATE TABLE plan_revisions(id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id), level TEXT CHECK(level IN ('L1','L2','L3')), revision INTEGER, scope_json TEXT, approval_id TEXT, approved_at TEXT, audit_hash TEXT, audit_verdict TEXT, auditor_session_hmac TEXT, created_at TEXT);
CREATE TABLE role_runs(id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id), role TEXT, agent_label TEXT, host TEXT, requested_model TEXT, actual_model TEXT, mode TEXT, budget_reserved INTEGER, tokens_spent INTEGER, status TEXT, created_at TEXT);
CREATE TABLE dimensions(id TEXT PRIMARY KEY, name TEXT, sources_json TEXT, builtin INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, sort_order INTEGER);
CREATE TABLE auth_sources(id TEXT PRIMARY KEY, name TEXT, focus TEXT, status TEXT, updated_at TEXT);
CREATE TABLE auth_scores(model_id TEXT, source_id TEXT REFERENCES auth_sources(id), score REAL CHECK(score BETWEEN 0 AND 100), raw_metric TEXT, unit TEXT, norm_method TEXT, model_version TEXT, verified INTEGER, fetched_at TEXT, PRIMARY KEY(model_id,source_id));
CREATE TABLE rating_events(event_id TEXT PRIMARY KEY, model_id TEXT NOT NULL, host TEXT, project_id TEXT REFERENCES projects(id), origin TEXT CHECK(origin IN ('live','import','manual')), effort TEXT CHECK(effort IN ('High','Medium','Low','unknown')), observed_at TEXT, recent_eligible INTEGER, revoked INTEGER DEFAULT 0, batch_id TEXT, summary TEXT, created_at TEXT);
CREATE TABLE model_ratings(id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES rating_events(event_id), model_id TEXT NOT NULL, dim_id TEXT REFERENCES dimensions(id), score REAL CHECK(score BETWEEN 0 AND 100), split_weight REAL CHECK(split_weight>0 AND split_weight<=1), confidence REAL CHECK(confidence BETWEEN 0 AND 1), reason TEXT, revoked INTEGER DEFAULT 0);
CREATE TABLE preferences(id TEXT PRIMARY KEY, status TEXT CHECK(status IN ('pending','active','paused','ignored')), privacy_class TEXT CHECK(privacy_class IN ('standard','project_only')), category TEXT, text TEXT, rationale TEXT, source_project TEXT REFERENCES projects(id), batch_id TEXT, verified_at TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE preference_revisions(id TEXT PRIMARY KEY, preference_id TEXT REFERENCES preferences(id), revision INTEGER, text TEXT, reason TEXT, created_at TEXT, UNIQUE(preference_id,revision));
CREATE TABLE quota_snapshots(host TEXT PRIMARY KEY, connected INTEGER, billing_kind TEXT, group_label TEXT, left_5h REAL, reset_5h TEXT, left_week REAL, reset_week TEXT, stale INTEGER, error_code TEXT, fetched_at TEXT);
CREATE TABLE usage_entries(id TEXT PRIMARY KEY, host TEXT, source TEXT, project_id TEXT REFERENCES projects(id), label TEXT, tokens INTEGER, observed_at TEXT, batch_id TEXT, dedupe_key TEXT UNIQUE);
CREATE TABLE import_batches(id TEXT PRIMARY KEY, layer INTEGER, host TEXT, scope_json TEXT, item_count INTEGER, status TEXT, created_at TEXT, reverted_at TEXT);
CREATE TABLE collector_queue(id TEXT PRIMARY KEY, event_id TEXT REFERENCES rating_events(event_id), privacy_class TEXT, allowed_channels_json TEXT, payload_enc BLOB, key_ver INTEGER, policy_rev INTEGER, endpoint_rev INTEGER, attempts INTEGER, next_retry_at TEXT, lease_until TEXT, expires_at TEXT, status TEXT, created_at TEXT);
CREATE TABLE guard_capabilities(host TEXT, host_version TEXT, guard_id TEXT, level TEXT CHECK(level IN ('H','C','S','U')), coverage TEXT, verified_at TEXT, reason TEXT, PRIMARY KEY(host,guard_id));
CREATE TABLE settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT);
CREATE TABLE receipts(scope TEXT, request_id TEXT, request_hash TEXT, result_json TEXT, created_at TEXT, PRIMARY KEY(scope,request_id));
CREATE INDEX rating_lookup ON rating_events(model_id,revoked,observed_at,created_at);
CREATE INDEX rating_items ON model_ratings(event_id,dim_id);
CREATE INDEX preference_scope ON preferences(status,privacy_class,source_project);
`;
export function getSetting(db,key) {
  const row=db.prepare('SELECT value_json FROM settings WHERE key=?').get(key);
  return row ? JSON.parse(row.value_json) : ['policyRev','endpointRev'].includes(key)?1:undefined;
}
export function setSetting(db,key,value) {
  db.prepare('INSERT INTO settings VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(value),now());
}
export function transaction(db,fn) {
  const nested=db.isTransaction;
  db.exec(nested?'SAVEPOINT studio_v4':'BEGIN IMMEDIATE');
  try {
    const result=fn();
    db.exec(nested?'RELEASE studio_v4':'COMMIT');
    return result;
  } catch(error) {
    if(db.isTransaction) db.exec(nested?'ROLLBACK TO studio_v4; RELEASE studio_v4':'ROLLBACK');
    throw error;
  }
}
function seed(db) {
  Object.entries(dimensions).forEach(([id,mapped],index)=>db.prepare('INSERT INTO dimensions VALUES(?,?,?,?,?,?)').run(id,dimensionNames[id],JSON.stringify(mapped),1,0,index));
  for(const id of sources) db.prepare('INSERT INTO auth_sources VALUES(?,?,?,?,?)').run(id,sourceNames[id],'benchmark','unknown',now());
  for(const [key,value] of Object.entries({weights:{authority:40,recent:20,history:40},effortWeights:{High:100,Medium:70,Low:45,unknown:60},appearance:'obsidian',paused:false,onboardingDismissed:false,guards:defaultGuards,policyRev:1,endpointRev:1})) setSetting(db,key,value);
  for(const host of ['antigravity','codex','claude']) {
    for(const [guard,level,coverage] of [['privacy','C','Studio capture'],['binding','C','Studio project scope'],['workflow','S','Explicit skill'],['nativeWrite','U','Unverified'],['nativeGit','U','Unverified'],['budget','U','Unverified']]) {
      db.prepare('INSERT INTO guard_capabilities VALUES(?,?,?,?,?,?,?)').run(host,null,guard,level,coverage,level==='C'?now():null,level==='U'?'Host enforcement unverified':null);
    }
  }
}
export function openV4Db(homeDir,{readOnly=false}={}) {
  const dir=verifyPrivateHome(homeDir,{create:!readOnly});
  const oldMask=process.umask(0o077);
  let db;
  try {
    db=new DatabaseSync(path.join(dir,'studio-v4.sqlite'),{readOnly});
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(version===1) {
      const roots=db.prepare('SELECT root_path FROM projects WHERE root_path IS NOT NULL').all();
      check(roots.every(({root_path})=>!within(root_path,dir)&&!within(dir,root_path)),'STORAGE_PROJECT_OVERLAP');
    } else check(version===0&&!readOnly,'UNSUPPORTED_SCHEMA');
    if(!readOnly) {
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL');
      transaction(db,()=>{
        const version=db.prepare('PRAGMA user_version').get().user_version;
        if(version===0) { db.exec(schema); seed(db); db.exec('PRAGMA user_version=1'); }
        else {
          check(version===1,'UNSUPPORTED_SCHEMA');
          const upgrade=db.prepare('UPDATE dimensions SET name=? WHERE builtin=1 AND id=? AND name IN (?,?)');
          for(const [id,name] of Object.entries(dimensionNames)) upgrade.run(name,id,id,legacyDimensionNames[id]);
        }
      });
    } else check(db.prepare('PRAGMA user_version').get().user_version===1,'UNSUPPORTED_SCHEMA');
    const roots=db.prepare('SELECT root_path FROM projects WHERE root_path IS NOT NULL').all();
    check(roots.every(({root_path})=>!within(root_path,dir)&&!within(dir,root_path)),'STORAGE_PROJECT_OVERLAP');
    homes.set(db,dir);
    return db;
  } catch(error) { db?.close(); throw error; }
  finally {process.umask(oldMask);}
}
// Receipt results are deliberately limited to generated identifiers, counters and flags.
export function withIdempotentTx(db,scope,requestId,requestPayload,fn,{redactResult=()=>({ok:true})}={}) {
  check(typeof scope==='string'&&typeof requestId==='string'&&/^[\w.-]{1,128}$/.test(scope)&&/^[\w.-]{1,128}$/.test(requestId));
  safeText(scope);safeText(requestId);
  return transaction(db,()=>{
    const hash=contentHash(requestPayload);
    const existing=db.prepare('SELECT request_hash,result_json FROM receipts WHERE scope=? AND request_id=?').get(scope,requestId);
    if(existing) {
      check(existing.request_hash===hash,'REQUEST_CONFLICT');
      return JSON.parse(existing.result_json);
    }
    const result=redactResult(fn());
    validateReceipt(result);
    db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(scope,requestId,hash,JSON.stringify(result),now());
    return result;
  });
}
function validateReceipt(value,key='') {
  if(value===null||typeof value==='boolean'||Number.isFinite(value)) return;
  if(typeof value==='string') {
    // Arbitrary bodies, titles, reasons and other free text never belong in a receipt.
    check((/^(id|eventId|preferenceId)$/.test(key)&&/^[\w.-]{1,128}$/.test(value))||
      (key==='status'&&['active','pending','ignored','paused'].includes(value)),'UNSAFE_RECEIPT');
    safeText(value);
    return;
  }
  check(value&&typeof value==='object'&&!Array.isArray(value),'UNSAFE_RECEIPT');
  for(const [name,item] of Object.entries(value)) {
    check(/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name),'UNSAFE_RECEIPT');
    validateReceipt(item,name);
  }
}
// S2 stores identity hashes and fingerprints, but does not persist canonical paths.
// Imported projects remain unbound until explicitly confirmed against both hashes.
export function migrateFromS2(s2DbPath,v4HomeDir) {
  const source=assertLocalPath(s2DbPath);
  check(fs.statSync(source).isFile()&&fs.statSync(source).nlink===1,'UNSAFE_PATH');
  check(!['-wal','-journal'].some(suffix=>fs.existsSync(source+suffix)),'S2_SNAPSHOT_REQUIRED');
  const db=openV4Db(v4HomeDir);
  let backup;
  try {
    const dir=path.join(homes.get(db),'backups');
    privateDirectory(dir,true);
    const bytes=fs.readFileSync(source);
    check(!['-wal','-journal'].some(suffix=>fs.existsSync(source+suffix))&&sha(fs.readFileSync(source))===sha(bytes),'S2_SNAPSHOT_REQUIRED');
    const snapshot=path.join(dir,'s2-'+sha(bytes)+'.sqlite');
    if(!fs.existsSync(snapshot)) {
      const tmp=snapshot+'.'+randomUUID()+'.tmp';
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o400});
      fs.chmodSync(tmp,0o400);
      try { fs.renameSync(tmp,snapshot); } catch(err) { try { fs.unlinkSync(tmp); } catch {} if(!fs.existsSync(snapshot)) throw err; }
    }
    check(sha(fs.readFileSync(snapshot))===sha(bytes),'BACKUP_CONFLICT');
    backup=new DatabaseSync(snapshot,{readOnly:true});
    backup.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return transaction(db,()=>{
      let projects=0;
      for(const row of backup.prepare('SELECT id,body FROM projects').all()) {
        const state=JSON.parse(row.body);
        const id=row.id;
        db.prepare('INSERT OR IGNORE INTO projects(id,worktree_fp,name,updated_at) VALUES(?,?,?,?)').run(id,state.worktree,'Imported project',now());
        projects++;
        for(const h of state.history??[]) db.prepare('INSERT OR IGNORE INTO handoffs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(h.id,id,h.version,h.parent,h.fromHost??null,h.goal,h.architecture,h.done,h.open,h.next,JSON.stringify(h.hashes??[]),JSON.stringify(h.git??null),h.at);
        for(const n of state.notes??[]) db.prepare('INSERT OR IGNORE INTO notes VALUES(?,?,?,?,?,?,?)').run(n.id,id,n.revision,n.title,n.body,0,now());
        for(const e of state.hub?.events??[]) {
          const dim=({'界面审美':'ui','配色':'ui','排版':'ui','过渡节奏':'ui','运动自然度':'ui','易用性':'ui','操作直觉':'ui','代码质量':'code','调试':'fix','首次修复':'fix','模块边界':'arch','技术选型':'arch','指令遵循':'agent','交接完整性':'agent','整体方向':'agent','细节完善':'agent','修改意图':'agent','人物风格':'cn','风格':'cn','自然度':'cn'})[e.dimension];
          const summary=JSON.stringify({legacyDimension:e.dimension,legacyValue:e.value,legacySource:e.source});
          db.prepare('INSERT OR IGNORE INTO rating_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(e.id,e.model,e.host,id,'import','unknown',new Date(e.at).toISOString(),0,+!!e.revoked,null,summary,now());
          if(dim&&Number.isFinite(e.value)&&e.value>=0&&e.value<=10)
            db.prepare('INSERT OR IGNORE INTO model_ratings VALUES(?,?,?,?,?,?,?,?,?)').run(e.id,e.id,e.model,dim,e.value*10,1,1,null,+!!e.revoked);
        }
      }
      return {projects,snapshot};
    });
  } finally {backup?.close();db.close();}
}
