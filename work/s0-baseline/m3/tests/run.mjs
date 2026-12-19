import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const src=fileURLToPath(new URL('../',import.meta.url));
function sourceDigest(){
  const hash=createHash('sha256');
  for(const n of fs.readdirSync(src,{recursive:true}).sort()){
    const file=path.join(src,n);
    if(fs.lstatSync(file).isFile())hash.update(n).update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}
const original=sourceDigest();
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-tests-'));
const env={};
for(const name of ['PATH','SystemRoot','ProgramFiles','ProgramFiles(x86)','ComSpec','PATHEXT','LANG','WINDIR']){
  if(process.env[name]) env[name]=process.env[name];
}
Object.assign(env,{USERPROFILE:tmp,HOME:tmp,TEMP:tmp,TMP:tmp,APPDATA:tmp,LOCALAPPDATA:tmp,
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
  POWERSHELL_TELEMETRY_OPTOUT:'1',POWERSHELL_UPDATECHECK:'Off'});
try{
  const files=['regression','m0','m1','m2','m3','guards'].map(f=>'tests/'+f+'.test.mjs');
  const r=spawnSync(process.execPath,['--test','--test-reporter=tap',...files],
    {env,cwd:src,stdio:'inherit',windowsHide:true,timeout:600000});
  if(r.error)throw r.error;
  process.exitCode=r.status??1;
}finally{
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});
  if(fs.existsSync(tmp)) throw new Error('Temporary test directory still present');
  if(sourceDigest()!==original) throw new Error('Test modified the source tree');
}
