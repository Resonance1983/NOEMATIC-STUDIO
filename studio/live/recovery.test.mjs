// Fresh lab: never interrupt a real project, user process, or live database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

import {handle} from '../core.mjs';
import '../collaboration.mjs';
const lab=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-crash-')));
const project=path.join(lab,'project');
fs.mkdirSync(project);
process.env.STUDIO_HOME=path.join(lab,'private');
const request=(method,data={})=>handle({schemaVersion:1,requestId:randomUUID(),method,data},project);
request('project.bind');
const item={goal:'search',architecture:'offline',reason:'privacy',phase:'plan',plan:'A',task:'B',done:'C',open:'D',pause:'E',next:'F',files:[],parent:0};
const committed=request('handoff.save',item);
const core=new URL('../core.mjs',import.meta.url).href;
const code=`import {handle,register} from '${core}';
register('test.crash',true,(state)=>{
  state.history.push({version:2,id:'uncommitted',padding:'x'.repeat(4000000)});
  return {status:'ok'};
});
const {DatabaseSync}=await import('node:sqlite');
const original=DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec=function(sql){
 if(sql==='COMMIT'){process.stdout.write('before-commit');process.kill(process.pid,'SIGKILL');}
 return original.call(this,sql);
};
handle({schemaVersion:1,requestId:'aborted',method:'test.crash',data:{}});`;
const run=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:project,windowsHide:true,encoding:'utf8',timeout:15000});
assert(run.status!==0&&run.stdout.includes('before-commit'));
assert.throws(()=>request('handoff.resume'),/RECOVERY_REQUIRED/);
assert.deepEqual(request('storage.recover'),{healthy:true,latest:1});
const recovered=request('handoff.resume');
assert.equal(recovered.latest,1);assert.equal(recovered.record.id,committed.id);
assert.equal(request('handoff.save',{...item,parent:1}).version,2);
assert.throws(()=>request('delegation.run',{approved:true}),/HOST_APPROVAL_REQUIRED/);
fs.renameSync(project,path.join(lab,'old-project'));fs.mkdirSync(project);
assert.throws(()=>request('handoff.resume'),/BINDING_CHANGED/);
console.log('PASS process death before commit, clean recovery, next version, forged approval denied, replaced root denied');