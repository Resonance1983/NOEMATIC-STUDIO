// Synthetic fixtures only. Never inspect personal conversation directories.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const base=path.dirname(fileURLToPath(import.meta.url));
const lab=fs.mkdtempSync(path.join(base,'sample-'));
const env=Object.fromEntries(['SystemRoot','WINDIR','PATH','PATHEXT','ComSpec','ProgramFiles'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const home=path.join(lab,'home');
for(const k of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_CACHE_HOME','TEMP','TMP'])env[k]=home;
fs.mkdirSync(home,{recursive:true});
env.CCUSAGE_TELEMETRY_DISABLED='1';
env.DO_NOT_TRACK='1';
env.ANTIGRAVITY_DATA_DIR=path.join(lab,'approved-agy');
env.CODEX_HOME=path.join(lab,'approved-codex');
const bin=path.join(base,'native','package','bin','ccusage.exe');
const config=path.join(lab,'config.json');
fs.writeFileSync(config,'{}');
const timestamp='2026-01-03T10:00:00.000Z';
function v(n){const bytes=[];while(n>=128){bytes.push((n%128)|128);n=Math.floor(n/128);}bytes.push(n);return Buffer.from(bytes);}
function number(f,n){return Buffer.concat([v(f*8),v(n)]);}
function blob(f,b){b=Buffer.from(b);return Buffer.concat([v(f*8+2),v(b.length),b]);}
// Field mapping verified against upstream v20.1.3 antigravity parser/test_support.rs.
function makeAgy(root,id,input){
  fs.mkdirSync(root,{recursive:true});
  const db=new DatabaseSync(path.join(root,id+'.db'));
  db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB NOT NULL); CREATE TABLE steps(idx INTEGER PRIMARY KEY,metadata BLOB); CREATE TABLE trajectory_metadata_blob(data BLOB)');
  const usage=Buffer.concat([number(2,input),number(3,20),number(5,60),number(9,5),number(10,15),blob(11,'fixture-response-'+id)]);
  const time=blob(9,blob(4,number(1,Date.parse(timestamp)/1000)));
  const row=blob(1,Buffer.concat([blob(4,usage),time,blob(19,'gemini-3.7-flash')]));
  const stmt=db.prepare('INSERT INTO gen_metadata VALUES(?,?)');
  stmt.run(1,row);stmt.run(2,row);db.close();
}
function makeCodex(root,id,input){
  const dir=path.join(root,'sessions','2026','01','03');
  fs.mkdirSync(dir,{recursive:true});
  const calc=(n,c,o)=>({input_tokens:n,cached_input_tokens:c,output_tokens:o,reasoning_output_tokens:0,total_tokens:n+o});
  const meta={timestamp,type:'session_meta',payload:{id,timestamp,cwd:path.join(lab,'fake-project'),originator:'codex_cli_rs',cli_version:'0.179.0',source:'cli',model_provider:'openai'}};
  const ctx={timestamp,type:'turn_context',payload:{model:'gpt-5'}};
  function tick(t,total,last){return {timestamp:t,type:'event_msg',payload:{type:'token_count',info:{total_token_usage:total,last_token_usage:last,model_context_window:128000},rate_limits:{}}};}
  const first=calc(input,20,10), second=calc(40,10,5);
  const all=calc(input+40,30,15);
  fs.writeFileSync(path.join(dir,'rollout-2026-01-03T10-00-00-'+id+'.jsonl'),[meta,ctx,tick('2026-01-03T10:00:01Z',first,first),tick('2026-01-03T10:00:02Z',first,first),tick('2026-01-03T10:00:03Z',all,second)].map(x=>JSON.stringify(x)).join('\n')+'\n');
}
makeAgy(env.ANTIGRAVITY_DATA_DIR,'approved',100);
makeAgy(path.join(home,'.gemini','antigravity','conversations'),'decoy',9999);
makeCodex(env.CODEX_HOME,'01970000-0000-7000-8000-000000000001',100);
makeCodex(path.join(home,'.codex'),'01970000-0000-7000-8000-000000000002',9999);
function report(agent,override={}){
  const r=spawnSync(bin,[agent,'session','--json','--offline','--no-cost','--config',config],{env:{...env,...override},cwd:lab,encoding:'utf8',windowsHide:true,timeout:20000});
  assert.equal(r.status,0,r.stderr);
  const data=JSON.parse(r.stdout);
  console.log(agent,JSON.stringify(data));
  return data;
}
const a=report('antigravity'), c=report('codex');
assert.equal(a.sessions.length,1);
assert.equal(a.sessions[0].sessionId,'approved');
assert.deepEqual(a.totals,{cacheCreationTokens:0,cacheReadTokens:60,inputTokens:100,outputTokens:15,totalTokens:180});
assert.equal(c.sessions.length,1);
assert.ok(c.sessions[0].sessionFile.includes('000000000001'));
assert.deepEqual(c.totals,{cacheCreationTokens:0,cacheReadTokens:30,inputTokens:110,outputTokens:15,reasoningOutputTokens:0,totalTokens:155});
console.log('PASS scoped AGY SQLite, duplicate response; Codex cumulative replay and cached-input partition.');
for(const [agent,key] of [['antigravity','ANTIGRAVITY_DATA_DIR'],['codex','CODEX_HOME']]){
  const empty=report(agent,{[key]:path.join(lab,'missing-explicit-root')});
  assert.equal(empty.sessions.length,0);
  console.log('PASS '+agent+' explicitly missing source does not fall back to synthetic home.');
}
console.log('AGY outputTokens=15, totalTokens=180 includes 5 additional reasoning tokens; Codex normalized inputTokens=110 excludes 30 cached (provider cumulative input=140).');
console.log('Synthetic files retained under isolated sample directory for replay and inspection.');
