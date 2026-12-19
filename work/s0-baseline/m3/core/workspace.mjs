import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {contentHash,requireThat as check} from './protocol.mjs';
import {isSameOrInside,matchAnyGlob,findContractForPath,loadGlobalPolicy} from '../scripts/contract.mjs';

export function pathKey(name){
  check(typeof name==='string' && !/[\\:*?"<>|\x00-\x1f]/.test(name),'POLICY_DENIED');
  for(const part of name.split('/')){
    check(part && !/[. ]$/.test(part) && !/^(\.git|\.agents|\.codex|\.claude|\.gemini)$/i.test(part)
      && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),'POLICY_DENIED');
  }
  return name.toLowerCase();
}
function ordinary(root,name){
  let p=root,st;
  for(const part of name.split('/')){
    p=path.join(p,part);
    st=fs.lstatSync(p,{throwIfNoEntry:false});
    if(!st)return null;
    check(!st.isSymbolicLink() && (st.isDirectory() || (st.isFile() && st.nlink===1)),'POLICY_DENIED');
  }
  return st;
}
export function contractPathSafe(root){
  check(ordinary(root,'.agents/agy-studio/contract.json')?.isFile(),'POLICY_DENIED');
}
export function checkPath(root,name,c){
  const key=pathKey(name),target=path.join(root,name),st=ordinary(root,name);
  check((!st || st.isFile()) && isSameOrInside(target,root),'POLICY_DENIED');
  for(const dir of [...c.boundaries.forbiddenWriteRoots,...loadGlobalPolicy().forbiddenWriteRoots])
    check(!isSameOrInside(target,path.resolve(root,dir)),'POLICY_DENIED');
  check(findContractForPath(path.dirname(target))?.projectRoot===root,'POLICY_DENIED');
  if(matchAnyGlob(name,c.lanes.protectedPaths))check(c.lanes.onProtectedPath!=='deny','POLICY_DENIED');
  return key;
}
function git(root,args){
  const bin=path.join(process.env.ProgramFiles,'Git','cmd','git.exe');
  const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:'NUL',GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1'};
  return execFileSync(bin,['-c','core.fsmonitor=false','--no-optional-locks',...args],
    {cwd:root,env,windowsHide:true,timeout:4000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']}).toString('utf8');
}
function identity(p){
  const s=fs.statSync(p,{bigint:true});
  return [String(s.dev),String(s.ino),String(s.birthtimeNs)];
}
// Reject incomplete snapshots. No Git mutator or user-provided command.
export function workspace(root,paths,c){
  const scope=paths.map(n=>checkPath(root,n,c));
  check(scope.length && new Set(scope).size===scope.length,'POLICY_DENIED');
  check(!fs.lstatSync(path.join(root,'.git')).isSymbolicLink(),'POLICY_DENIED');
  const gitdir=fs.realpathSync.native(git(root,['rev-parse','--absolute-git-dir']).trim());
  const tree=contentHash([root,identity(root),gitdir,identity(gitdir)]);
  const currentHead=()=>git(root,['rev-parse','--revs-only','HEAD']).trim() ||
    'unborn:'+git(root,['symbolic-ref','HEAD']).trim();
  const head=currentHead();
  const staged=new Map(),names=new Set(paths);
  for(const entry of git(root,['ls-files','--stage','-z']).split('\0').filter(Boolean)){
    const i=entry.indexOf('\t');
    check(i>0 && /^100(644|755) [a-f0-9]+ 0$/.test(entry.slice(0,i)),'UNSUPPORTED');
    const name=entry.slice(i+1);
    names.add(name);
    staged.set(name,entry.slice(0,i));
  }
  for(const n of git(root,['ls-files','--others','--exclude-standard','-z']).split('\0').filter(Boolean))names.add(n);
  check(names.size<=10000,'UNSUPPORTED');
  const rows=[],outside=[],seen=new Set();
  let total=0;
  for(const name of [...names].sort()){
    check(!name.includes('\ufffd') && !path.isAbsolute(name) && !name.split('/').includes('..'),'POLICY_DENIED');
    const key=name.toLowerCase();
    check(!seen.has(key),'POLICY_DENIED');
    seen.add(key);
    const st=ordinary(root,name);
    if(st){
      total+=st.size;
      check(st.isFile() && st.size<=32*1024*1024 && total<=128*1024*1024,'UNSUPPORTED');
    }
    const hash=st?createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex'):null;
    const row=[name,staged.get(name)??null,hash];
    rows.push(row);
    if(!scope.includes(key))outside.push(row);
  }
  check(head===currentHead(),'STALE_DATA');
  return {tree,head,revision:contentHash([tree,head,rows]),outside:contentHash(outside),
    files:rows.filter(r=>scope.includes(r[0].toLowerCase()))};
}
