import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {root,home,direct,arg} from './runtime-config.mjs';
const allowed=['plugin.json','hooks.json','mcp_config.json','upstreams.json','README.md','LICENSE','assets','defaults','presets','rules','agents','skills','scripts','docs'];
const exclude=/^(?:\.git|\.agents|tests|work|\.cache|s2-local-.*|studio-.*|v48-.*)$|\.bak/i;
const forbidden=/^(?:\.env(?:\..*)?|PREFERENCES\.md|GLOBAL_PITFALLS\.md|advisor-cache\.json|guard-config\.json|guard-policy\.json|auth\.json|credentials.*|oauth.*|.*\.(?:pem|key|p12))$/i;
function sleepSync(ms){try{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);}catch{const end=Date.now()+ms;while(Date.now()<end){}}}
function moveDirSafe(src,dest){
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  for(let i=0;i<5;i++){
    try{fs.renameSync(src,dest);return true;}
    catch(e){
      if(e.code==='EXDEV'){fs.cpSync(src,dest,{recursive:true});return true;}
      if((e.code==='EPERM'||e.code==='EBUSY'||e.code==='EACCES')&&i<4){sleepSync(150*(i+1));continue;}
      if(e.code==='EPERM'||e.code==='EBUSY'||e.code==='EACCES'){fs.cpSync(src,dest,{recursive:true});return false;}
      throw e;
    }
  }
  return false;
}
function syncInPlace(stage,target,files){
  fs.mkdirSync(target,{recursive:true});
  const keep=new Set(files.map(f=>f.replace(/\\/g,'/').toLowerCase()));
  for(const rel of files){
    const dest=path.join(target,rel);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(stage,rel),dest);
  }
  function prune(dir,prefix=''){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const rel=prefix?prefix+'/'+entry.name:entry.name;
      const full=path.join(dir,entry.name);
      if(entry.isDirectory()){
        prune(full,rel);
        try{if(fs.readdirSync(full).length===0)fs.rmdirSync(full);}catch{}
      }else if(!keep.has(rel.toLowerCase())){
        try{fs.rmSync(full,{force:true});}catch{}
      }
    }
  }
  prune(target);
}
export function installLocal({target=path.join(home(),'.gemini','config','plugins','noematic-studio'),dryRun=false,force=false,noBackup=false,source=root}={}){
  target=path.resolve(target);source=path.resolve(source);
  const cmp=p=>process.platform==='win32'?p.toLowerCase():p;
  const cmpTarget=cmp(target),cmpSource=cmp(source);
  if(cmpTarget===cmpSource||cmpSource.startsWith(cmpTarget+path.sep)||cmpTarget.startsWith(cmpSource+path.sep))throw new Error('安装目标与源码重叠');
  const files=[];
  function walk(rel){
    const name=path.basename(rel);
    if(exclude.test(name))return;
    const src=path.join(source,rel);
    let st;
    try{st=fs.lstatSync(src);}catch(e){if(e.code==='ENOENT')return;throw e;}
    if(forbidden.test(name))throw new Error('Forbidden personal/secret file: '+rel);
    if(st.isSymbolicLink())throw new Error('Symbolic link: '+rel);
    if(st.isDirectory())for(const entry of fs.readdirSync(src))walk(path.join(rel,entry));
    else if(st.isFile())files.push(rel);
  }
  for(const name of allowed)walk(name);
  const exists=fs.existsSync(target);
  if(exists&&!force&&!dryRun)throw new Error('Target exists; use --force');
  const backup=exists&&!noBackup?target+'.bak-'+new Date().toISOString().replace(/[:.]/g,'-'):null;
  if(dryRun)return {target,backup,files,dryRun};
  const stage=path.join(os.tmpdir(),'noematic-studio-stage-'+crypto.randomUUID());
  let tempOld=null;
  try{
    for(const rel of files){const dest=path.join(stage,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(source,rel),dest);}
    if(exists){
      const old=backup||path.join(os.tmpdir(),'noematic-studio-old-'+crypto.randomUUID());
      if(!backup)tempOld=old;
      const moved=moveDirSafe(target,old);
      if(moved&&!fs.existsSync(target)){
        try{moveDirSafe(stage,target);}catch(e){
          try{if(fs.existsSync(target))fs.rmSync(target,{recursive:true,force:true});}catch{}
          try{moveDirSafe(old,target);}catch{}
          throw e;
        }
      }else{
        // Target directory handle is held (e.g., Windows live plugin watcher): update in place without removing target root.
        syncInPlace(stage,target,files);
      }
    }else moveDirSafe(stage,target);
  }finally{
    fs.rmSync(stage,{recursive:true,force:true});
    if(tempOld&&fs.existsSync(tempOld)&&fs.existsSync(target))fs.rmSync(tempOld,{recursive:true,force:true});
  }
  return {target,backup,files,dryRun};
}
if(direct(import.meta.url)){try{console.log(JSON.stringify(installLocal({target:arg('--target'),dryRun:process.argv.includes('--dry-run'),force:process.argv.includes('--force'),noBackup:process.argv.includes('--no-backup')}),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}

