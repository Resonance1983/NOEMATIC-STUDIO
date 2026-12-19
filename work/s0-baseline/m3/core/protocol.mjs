import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const LIMIT=256*1024;
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);
// Whitespace and key ordering do not change a plan. Array order matters for ties.
export function contentHash(value){
  const normalized=JSON.stringify(value,(_,v)=>object(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  return digest(normalized);
}
export function requireThat(ok,code='INVALID_INPUT'){
  if(!ok) throw Object.assign(new Error(code),{studioCode:code});
}
export function projectIdentity(dir){
  const root=fs.realpathSync.native(dir);
  requireThat(fs.statSync(root).isDirectory());
  const key=process.platform==='win32'?root.toLowerCase():root;
  // Distinct worktree roots stay distinct. Never link moved projects implicitly.
  return {root,projectId:digest(key)};
}
export function validate(q){
  requireThat(object(q) && Object.keys(q).every(k=>
    ['schemaVersion','requestId','caller','projectId','method','data'].includes(k)));
  requireThat(q.schemaVersion===1,'UNSUPPORTED');
  requireThat(q.caller==='studio-cli','AUTH_REQUIRED');
  requireThat(typeof q.requestId==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(q.requestId));
  requireThat(typeof q.projectId==='string' && /^[a-f0-9]{64}$/.test(q.projectId));
  requireThat(['task.plan','task.read','storage.backup','doctor','host.capabilities','workflow.init','workflow.status','workflow.apply','usage.init','usage.stats','usage.pull','usage.apply'].includes(q.method),'UNSUPPORTED');
  requireThat(object(q.data));
  if(q.method==='task.plan'){
    requireThat(object(q.data.task) && Array.isArray(q.data.models) && q.data.models.length<=128);
  }else if(q.method==='usage.apply'||q.method==='usage.pull'){
    requireThat(Object.keys(q.data).length>0);
  }else if(q.method==='workflow.apply'){
    requireThat(typeof q.data.planId==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(q.data.planId));
  }else if(q.method==='task.read'||q.method==='workflow.status'){
    requireThat(Object.keys(q.data).length===1 && typeof q.data.planId==='string' &&
      /^[A-Za-z0-9_-]{1,80}$/.test(q.data.planId));
  }else requireThat(Object.keys(q.data).length===0);
}
export function response(q,data,error=null,warnings=[]){
  return {schemaVersion:1,requestId:typeof q?.requestId==='string'?q.requestId.slice(0,80):null,
    traceId:randomUUID(),status:error?'ERROR':'OK',data,warnings,error:error?{code:error}:null};
}
export function localState(root){
  const raw=process.env.STUDIO_HOME;
  requireThat(raw && path.isAbsolute(raw) && !raw.startsWith('\\\\') && !raw.startsWith('//'));
  const dir=path.resolve(raw);
  const parent=path.dirname(dir);
  requireThat(parent!==dir && fs.realpathSync.native(parent)===parent,'POLICY_DENIED');
  for(const rel of [path.relative(root,dir),path.relative(dir,root)]){
    requireThat(rel.startsWith('..'+path.sep) || path.isAbsolute(rel),'POLICY_DENIED');
  }
  return dir;
}
