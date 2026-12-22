import fs from 'node:fs';
import path from 'node:path';
import {root,home,direct,arg} from './runtime-config.mjs';
const allowed=['plugin.json','hooks.json','mcp_config.json','upstreams.json','README.md','assets','defaults','presets','rules','agents','skills','scripts','docs'];
const exclude=/^(?:\.git|\.agents|tests|work|\.cache|s2-local-.*|studio-.*|v48-.*)$|\.bak/i;
const forbidden=/^(?:\.env(?:\..*)?|PREFERENCES\.md|GLOBAL_PITFALLS\.md|advisor-cache\.json|guard-config\.json|guard-policy\.json|auth\.json|credentials.*|oauth.*|.*\.(?:pem|key|p12))$/i;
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
  const stage=target+'.stage-'+crypto.randomUUID();
  try{
    for(const rel of files){const dest=path.join(stage,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(source,rel),dest);}
    if(exists){
      const old=backup||target+'.old-'+crypto.randomUUID();
      fs.renameSync(target,old);
      try{fs.renameSync(stage,target);}catch(e){fs.renameSync(old,target);throw e;}
      if(!backup)fs.rmSync(old,{recursive:true,force:true});
    }else fs.renameSync(stage,target);
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
  return {target,backup,files,dryRun};
}
if(direct(import.meta.url)){try{console.log(JSON.stringify(installLocal({target:arg('--target'),dryRun:process.argv.includes('--dry-run'),force:process.argv.includes('--force'),noBackup:process.argv.includes('--no-backup')}),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}

