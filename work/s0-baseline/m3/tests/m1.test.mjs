import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {isolated,root,fixture} from './offline.mjs';
import {request} from '../core/client.mjs';
import {projectIdentity,LIMIT} from '../core/protocol.mjs';

const example=path.join(root,'examples','team.json');
const sample=()=>JSON.parse(fs.readFileSync(example));
const cli=path.join(root,'scripts','studio.mjs');
const server=path.join(root,'core','main.mjs');
function parse(r,status=0){
  assert.equal(r.status,status,r.stderr+r.stdout);
  return JSON.parse(r.stdout);
}
function setup(t){
  const x=isolated(t);
  const {run,env,project}=x;
  const call=(args,status=0,body='',opts={})=>parse(run('studio',args,body,opts),status);
  const write=(id,body=sample(),status=0,opts={})=>call(['task.plan',project,id,'-'],status,body,opts);
  const read=(id,status=0,opts={})=>call(['task.read',project,id],status,'',opts);
  const dir=env.STUDIO_HOME;
  const file=path.join(dir,'studio.sqlite');
  return {...x,call,write,read,dir,file};
}
function database(file,fn){
  const db=new DatabaseSync(file);
  try{return fn(db)}finally{db.close()}
}
function tree(folder){
  return fs.readdirSync(folder,{recursive:true}).sort().map(n=>{
    const file=path.join(folder,n);
    return [n,fs.statSync(file).isDirectory()?null:fs.readFileSync(file,'base64')];
  });
}
function launch(x,id){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[cli,'task.plan',x.project,id,example],
      {cwd:x.project,env:x.env,timeout:25000,windowsHide:true});
    let stdout='',stderr='';
    child.stdout.setEncoding('utf8').on('data',s=>stdout+=s);
    child.stderr.on('data',s=>stderr+=s);
    child.on('error',reject);
    child.on('close',status=>{
      try{resolve(parse({status,stdout,stderr}))}catch(e){reject(e)}
    });
  });
}
test('four legacy names and positional arguments, identical read-only JSON, no persistent state',t=>{
  const {call,project,run,dir}=setup(t);
  const folder=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'handoff.md'),fixture.handoff);
  fs.writeFileSync(path.join(folder,'contract.json'),'{}');
  const before=tree(project);
  const pairs=[
    [['/agy-studio',project,example],'team',['plan',project,example]],
    [['/agy-studio-init',project,'--dry-run'],'init-project',[project,'--dry-run']],
    [['/agy-studio-handoff',project,'status'],'handoff',['status',project]],
    [['/agy-studio-custom','--status'],'context-guard',['--status']]
  ];
  for(const [args,name,argv] of pairs)assert.deepEqual(call(args),parse(run(name,argv)));
  assert.deepEqual(tree(project),before);
  assert.equal(fs.existsSync(dir),false);
});
test('read-only intent, unsafe verbs and unknown options rejected without writes',t=>{
  const {call,project,dir}=setup(t);
  for(const args of [['init',project,'--with-graph'],['handoff',project,'write'],['custom',project,'--toggle-cleanup','on'],
    ['sync',project,'sync'],['dispatch.start',project,'id'],['doctor',project,'--extra']]){
    assert.ok(call(args,2).error);
  }
  assert.deepEqual(tree(project),[]);
  assert.equal(fs.existsSync(dir),false);
});
test('damage and unknown schema stop before creating layout, Git excludes or database',t=>{
  const {run,call,write,project,dir}=setup(t);
  const folder=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(folder,{recursive:true});
  for(const text of ['{','{"schemaVersion":999}']){
    fs.writeFileSync(path.join(folder,'contract.json'),text);
    const before=tree(project);
    assert.equal(parse(run('init-project',[project,'--skip-prepare']),2).contractBlocked,true);
    assert.equal(call(['doctor',project],2).data.contract,'invalid');
    assert.equal(write('x',sample(),2).error.code,text==='{'?'POLICY_DENIED':'UNSUPPORTED');
    assert.deepEqual(tree(project),before);
    assert.equal(fs.existsSync(dir),false);
  }
});
test('doctor and host capabilities need no DB, unavailable service never falls back to writing',t=>{
  const {call,project,dir}=setup(t);
  assert.equal(call(['host.capabilities',project]).data.host.models,'unverified');
  assert.equal(call(['doctor',project]).data.execution,false);
  const down=()=>({status:1});
  assert.deepEqual(request(project,'doctor','test',{},down).warnings,['CORE_UNAVAILABLE']);
  assert.equal(request(project,'task.plan','x',sample(),down).error.code,'CORE_UNAVAILABLE');
  assert.equal(fs.existsSync(dir),false);
});
test('wrong identity, project, schema, extra fields, malformed and oversized IPC denied',t=>{
  const {project,env,dir}=setup(t);
  const q={schemaVersion:1,requestId:'a',caller:'studio-cli',projectId:projectIdentity(project).projectId,method:'task.plan',data:sample()};
  const send=input=>parse(spawnSync(process.execPath,[server],{input,env,cwd:project,encoding:'utf8',windowsHide:true}));
  for(const [patch,err] of [[{caller:'another'},'AUTH_REQUIRED'],[{projectId:'0'.repeat(64)},'POLICY_DENIED'],
    [{schemaVersion:2},'UNSUPPORTED'],[{other:1},'INVALID_INPUT'],[{method:'dispatch.start'},'UNSUPPORTED']]){
    assert.equal(send(JSON.stringify({...q,...patch})).error.code,err);
  }
  for(const raw of ['{','x'.repeat(LIMIT+1)])assert.equal(send(raw).error.code,'INVALID_INPUT');
  assert.equal(fs.existsSync(dir),false);
});
test('private store refuses public directory, project paths, links and unowned files',t=>{
  const {dir,project,write,tmp}=setup(t);
  fs.mkdirSync(dir);
  assert.equal(write('x',sample(),2).error.code,'AUTH_REQUIRED');
  assert.deepEqual(tree(dir),[]);
  assert.equal(write('x',sample(),2,{STUDIO_HOME:path.join(project,'state')}).error.code,'POLICY_DENIED');
  const alias=path.join(tmp,'alias');
  fs.symlinkSync(dir,alias,'junction');
  assert.ok(write('x',sample(),2,{STUDIO_HOME:alias}).error);
  assert.deepEqual(tree(dir),[]);
  const other=path.join(tmp,'other');
  write('first',sample(),0,{STUDIO_HOME:other});
  fs.writeFileSync(path.join(other,'keep.txt'),'mine');
  const before=tree(other);
  assert.equal(write('x',sample(),2,{STUDIO_HOME:other}).error.code,'POLICY_DENIED');
  assert.deepEqual(tree(other),before);
});
test('cold concurrent clients, replay, durable WAL and single migration',async t=>{
  const x=setup(t);
  const replies=await Promise.all(['a','b','a','c'].map(id=>launch(x,id)));
  assert.deepEqual(replies[0].data,replies[2].data);
  assert.equal(new Set(replies.map(r=>r.traceId)).size,4);
  assert.deepEqual(x.read('b').data,replies[1].data);
  database(x.file,db=>{
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,1);
    for(const [table,n] of [['migrations',1],['projects',1],['plans',3],['events',3]])
      assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,n);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  });
});
test('replay after restart, conflict on changed input or contract, no prompt or history import',t=>{
  const {project,write,read,file}=setup(t);
  const layout=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(layout,{recursive:true});
  fs.writeFileSync(path.join(layout,'team-history.json'),'do not read');
  const body=sample();
  body.task.summary='NEVER_SAVE_RAW_PROMPT';
  body.models[0].evidence='NEVER_SAVE_EVIDENCE';
  const before=tree(project);
  const first=write('once',body);
  assert.equal(first.data.executable,false);
  assert.equal(first.data.decision,'ASK');
  assert.equal(first.data.expectedTokens,41500);
  assert.equal(first.data.estimatedUsd,'0.10350000');
  assert.deepEqual(write('once',Object.fromEntries(Object.entries(body).reverse())).data,first.data);
  assert.deepEqual(read('once').data,first.data);
  assert.equal(write('once',sample(),2).error.code,'CONFLICT');
  assert.deepEqual(tree(project),before);
  assert.equal(fs.readFileSync(file).includes('NEVER_SAVE'),false);
  fs.writeFileSync(path.join(layout,'contract.json'),'{}');
  assert.equal(write('once',body,2).error.code,'CONFLICT');
});
test('shared store separates project roots including identical request ids',t=>{
  const {write,call,tmp}=setup(t);
  const other=path.join(tmp,'other');
  fs.mkdirSync(other);
  const first=write('same');
  assert.equal(call(['task.read',other,'same'],2).error.code,'STALE_DATA');
  const second=call(['task.plan',other,'same',example]);
  assert.notEqual(first.data.projectId,second.data.projectId);
});
test('studio preview to explicit save, restart and read using the same entry',t=>{
  const {call,project,dir}=setup(t);
  const before=call(['/agy-studio',project,example]);
  assert.equal(fs.existsSync(dir),false);
  const saved=call(['/agy-studio',project,example,'--save-plan','fixture']);
  const after=call(['/agy-studio',project,'--read-plan','fixture']);
  assert.deepEqual(after.data,saved.data);
  assert.deepEqual(after.data.profile,before.profile);
  assert.equal(after.data.decision,before.authorization.decision);
  assert.deepEqual(after.data.team.map(m=>m.route),before.team.map(m=>m.route));
  assert.deepEqual(tree(project),[]);
});
test('backup is standalone, restore to fresh private directory, older store unchanged',t=>{
  const {write,read,call,tmp,project,dir}=setup(t);
  const prev=write('original');
  const snap=call(['storage.backup',project,'bak']).data;
  assert.ok(snap.verified);
  const check=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.join(root,'tests','acl-check.ps1')],
    {env:{...process.env,STUDIO_HOME:dir},windowsHide:true,encoding:'utf8'});
  assert.equal(check.status,0,check.stderr);
  assert.equal(check.stdout.trim(),'owner-only');
  assert.equal(fs.readdirSync(dir).filter(f=>f.startsWith('snapshot-')).length,1);
  assert.equal(call(['storage.backup',project,'bak'],2).error.code,'CONFLICT');
  write('later');
  const restore=path.join(tmp,'restore');
  const acl=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.join(root,'core','private.ps1')],
    {env:{...process.env,STUDIO_HOME:restore,STUDIO_CREATE:'1'},windowsHide:true});
  assert.equal(acl.status,0,String(acl.stderr));
  fs.copyFileSync(snap.file,path.join(restore,'studio.sqlite'),fs.constants.COPYFILE_EXCL);
  const opts={STUDIO_HOME:restore};
  assert.deepEqual(read('original',0,opts).data,prev.data);
  assert.equal(read('later',2,opts).error.code,'STALE_DATA');
  assert.equal(read('later').data.planId,'later');
  assert.equal(call(['studio',project,example]).status,'PROPOSED');
});
test('unknown database version refuses migration and preserves bytes',t=>{
  const {file,write}=setup(t);
  write('ok');
  database(file,db=>db.exec('PRAGMA user_version=99'));
  const before=fs.readFileSync(file);
  assert.equal(write('no',sample(),2).error.code,'UNSUPPORTED');
  assert.deepEqual(fs.readFileSync(file),before);
});
test('long Windows path: publish verified snapshot past 260 characters, clean staging',t=>{
  const {project,write,call,tmp}=setup(t);
  const state=path.join(tmp,'s'.repeat(Math.max(1,219-tmp.length)));
  const opts={STUDIO_HOME:state};
  write('long',sample(),0,opts);
  const snap=call(['storage.backup',project,'long'],0,'',opts).data;
  assert.ok(snap.verified && snap.file.length>260 && fs.statSync(snap.file).size>0);
  assert.equal(fs.readdirSync(state).some(n=>n.endsWith('.db')),false);
  assert.equal(write('again',sample(),0,opts).data.planId,'again');
});
test('SQLite interruption rolls back uncommitted event and allows safe replay',t=>{
  const {file,write,read,env}=setup(t);
  const orig=write('current');
  const stop=spawnSync(process.execPath,['-e', "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);db.exec('BEGIN IMMEDIATE; DELETE FROM events; DELETE FROM plans');process.exit(77)",file],
    {env,windowsHide:true});
  assert.equal(stop.status,77);
  assert.deepEqual(read('current').data,orig.data);
  assert.deepEqual(write('current').data,orig.data);
  database(file,db=>assert.equal(db.prepare('SELECT count(*) n FROM events').get().n,1));
});

test('M1 preflight is local, damaged or blocked plan never grants execution, images retained',t=>{
  const {run,project,tmp,write}=setup(t);
  const init=parse(run('init-project',[project]));
  assert.equal(init.upstreams.checkOnly,true);
  assert.equal(run('upstreams',['prepare','--refresh']).status,1);
  assert.equal(fs.existsSync(path.join(tmp,'.gemini')),false);
  const folder=path.join(project,'.agents','agy-studio');
  const img=path.join(folder,'images','fixture.png');
  const marker=path.join(tmp,'agent.jsonl');
  fs.writeFileSync(marker,fixture.child);
  fs.writeFileSync(img,'fixture');
  parse(run('context-guard',['--hook','post-tool-use'],{cwd:project,transcriptPath:marker,
    toolCall:{name:'read_file',args:{Path:img}}}));
  assert.equal(fs.readFileSync(img,'utf8'),'fixture');
  const body=sample();
  body.models[3].available=false;
  const result=write('blocked',body);
  assert.equal(result.data.decision,'BLOCKED');
  assert.equal(result.data.executable,false);
  assert.equal(result.data.estimatedUsd,null);
});
