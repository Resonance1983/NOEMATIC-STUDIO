import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const lab=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-test-')));
const root=path.join(lab,'demo'),home=path.join(lab,'private');
fs.mkdirSync(root);fs.writeFileSync(path.join(root,'plan.md'),'offline');
const cli=fileURLToPath(new URL('cli.mjs',import.meta.url));
export function send(method,data={},requestId=randomUUID(),cwd=root){
  return new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,[cli],{cwd,env:{...process.env,STUDIO_HOME:home},windowsHide:true});
    let s='';p.stdout.on('data',b=>s+=b);p.stderr.on('data',b=>process.stderr.write(b));
    p.on('error',reject);p.on('close',()=>{try{resolve(JSON.parse(s))}catch(e){reject(e)}});
    p.stdin.end(JSON.stringify({schemaVersion:1,requestId,method,data}));
  });
}
const plan={goal:'search',architecture:'local',reason:'privacy',phase:'L2',plan:'index then query',task:'compare',done:'scope',open:'index',pause:'await',next:'discuss',files:['plan.md'],parent:0};
assert.equal((await send('handoff.resume')).error,'UNBOUND');assert(!fs.existsSync(home));
execFileSync('git',['init','-q'],{cwd:root});
const bind=await send('project.bind');assert(bind.ok,JSON.stringify(bind));
for(const bad of ['../other','C:/windows/system.ini','plan.md:stream','.git/config']){
  assert.equal((await send('handoff.save',{...plan,files:[bad]})).error,'UNSAFE_PATH');
}
fs.symlinkSync(lab,path.join(root,'jump'),'junction');
assert.equal((await send('handoff.save',{...plan,files:['jump/demo/plan.md']})).error,'UNSAFE_PATH');
assert(!(await send('handoff.save',{...plan,approved:true})).ok);
const a=await send('handoff.save',plan,'save1');assert(a.ok,JSON.stringify(a));
assert.deepEqual(await send('handoff.save',plan,'save1'),a);
assert.equal((await send('handoff.save',{...plan,next:'change'},'save1')).error,'REQUEST_CONFLICT');
const db=path.join(home,'studio-v3.sqlite'),mtime=fs.statSync(db).mtimeMs;
const r=(await send('handoff.resume')).data;assert(r.readOnly&&!r.gitChanged);assert.deepEqual(r.grants,[]);assert.equal(r.record.reason,'privacy');assert.equal(fs.statSync(db).mtimeMs,mtime);
fs.writeFileSync(path.join(root,'plan.md'),'revision');
assert.deepEqual((await send('handoff.resume')).data.changed,['plan.md']);
const results=await Promise.all(['B','C'].map(next=>send('handoff.save',{...plan,next,parent:1})));
assert.equal(results.filter(x=>x.ok).length,1);assert.equal(results.find(x=>!x.ok).error,'PARENT_CONFLICT');
assert.equal((await send('handoff.resume',{version:1})).data.latest,2);
const other=path.join(lab,'other','demo');fs.mkdirSync(other,{recursive:true});
assert.equal((await send('handoff.resume',{},'other',other)).error,'UNBOUND');
console.log('PASS S1A stdio private ACL, Git, replay, conflict, read-only, version, drift, junction, wrong project');