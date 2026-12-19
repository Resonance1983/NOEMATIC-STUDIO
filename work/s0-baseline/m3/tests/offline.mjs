import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

export const root=fileURLToPath(new URL('../', import.meta.url));
export const fixture=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/preview.json')));
export function isolated(t) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-offline-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4}));
  const project=path.join(tmp,'工程 A');
  fs.mkdirSync(project);
  const env={...process.env,USERPROFILE:tmp,HOME:tmp,TEMP:tmp,TMP:tmp,APPDATA:tmp,
    STUDIO_HOME:path.join(tmp,'private'),GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'};
  const run=(name,args=[],input='',overrides={})=>spawnSync(process.execPath,
    [path.join(root,'scripts',name+'.mjs'),...args],{cwd:project,env:{...env,...overrides},
      input:typeof input==='string'?input:JSON.stringify(input),encoding:'utf8',timeout:25000,windowsHide:true});
  return {project,tmp,env,run};
}
