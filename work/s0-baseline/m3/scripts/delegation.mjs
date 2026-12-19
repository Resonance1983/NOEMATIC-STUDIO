import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isSameOrInside, writeJsonAtomic} from './contract.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fileFor = root => path.join(os.homedir(),'.agents','agy-studio','delegations',digest(root)+'.json');
const safePath = s => typeof s==='string' && s.trim()===s && s.length>0 &&
  !/[\\:*?"<>|\x00-\x1f]/.test(s) && s.split('/').every(x=>x && !/[ .]$/.test(x) && !['.agents','.git'].includes(x.toLowerCase()));
const assert = (ok,msg)=>{if(!ok) throw new Error(msg);};
export function routeFor(m) {
  return digest([m.mode,m.cli,m.command,m.model,m.hostModel,m.sandbox,m.id]).slice(0,24);
}
export function validatePolicy(p) {
  assert(p && p.version===1 && ['low','medium'].includes(p.maxRisk),'授权风险上限须为 low 或 medium');
  assert(Array.isArray(p.paths) && p.paths.length && p.paths.every(safePath),'请指定项目内的文件或目录，不支持通配符');
  assert(Array.isArray(p.kinds) && p.kinds.length && p.kinds.every(x=>['analysis','fix','docs','test','feature','refactor'].includes(x)),'授权任务类型无效');
  assert(Array.isArray(p.pool) && p.pool.length && p.pool.every(m=>m && ['host','subagent','external_cli','mcp_cli'].includes(m.mode) &&
    typeof m.id==='string' && m.id.trim() && typeof m.model==='string' && m.model.trim() &&
    Array.isArray(m.roles) && m.roles.length && m.roles.every(r=>['manager','executor','tester','auditor'].includes(r))),'授权模型池无效');
  assert([p.maxUSD,p.maxTokens].some(x=>x!=null) &&
    (p.maxUSD==null || (Number.isFinite(p.maxUSD) && p.maxUSD>=0)) &&
    (p.maxTokens==null || (Number.isSafeInteger(p.maxTokens) && p.maxTokens>0)),'请设定单阶段美元或 Token 上限');
  assert(p.expiresAt==null || Number.isFinite(Date.parse(p.expiresAt)),'授权期限无效');
  return p;
}
export function configure(root,c,action,policy) {
  const file=fileFor(root);
  if(action==='revoke') {fs.rmSync(file,{force:true});return {enabled:false};}
  if(action==='grant') {
    assert(c,'请先初始化项目契约');
    validatePolicy(policy);
    const pool=policy.pool.map(({id,model,roles,mode,cli,command,hostModel,sandbox})=>({id,model,roles,mode,cli,command,hostModel,sandbox}));
    const {version,paths,kinds,maxRisk,maxUSD,maxTokens,expiresAt}=policy;
    writeJsonAtomic(file,{contract:digest(c),policy:{version,paths,kinds,maxRisk,maxUSD,maxTokens,expiresAt,pool}});
  }
  if(!fs.existsSync(file)) return {enabled:false,reason:'尚未设置本机项目授权'};
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  const p=validatePolicy(data.policy);
  if(!c || digest(c)!==data.contract) return {enabled:false,reason:'项目契约已变化，需重新确认',policy:p};
  if(p.expiresAt!=null && Date.parse(p.expiresAt)<=Date.now()) return {enabled:false,reason:'授权已过期',policy:p};
  return {enabled:true,policy:p};
}
export function evaluate(root,task,result,state) {
  const reasons=[...result.blocked];
  if (!state.enabled) reasons.push(state.reason);
  else {
    const p=state.policy;
    const profile=result.profile;
    if(profile.lane==='red' || profile.protectedHit || (p.maxRisk==='low' && profile.risk!=='low')) reasons.push('风险或影响范围超出授权');
    if(!p.kinds.includes(profile.kind)) reasons.push('任务类型未授权');
    if(!task.paths.length) reasons.push('任务范围不明');
    for (const raw of task.paths) {
      const f=raw.replaceAll('\\','/');
      const target=path.resolve(root,f);
      if (!safePath(f) || !isSameOrInside(target,root) || !p.paths.some(prefix=>
        (f===prefix || f.startsWith(prefix+'/')) && isSameOrInside(target,path.resolve(root,prefix)))) reasons.push('路径未授权 '+raw);
    }
    if(p.maxUSD!=null && (result.expectedUSD==null || result.expectedUSD>p.maxUSD)) reasons.push('预计美元费用未知或超限');
    if(p.maxTokens!=null && (result.expectedTokens==null || result.expectedTokens>p.maxTokens)) reasons.push('预计 Token 未知或超限');
    if(result.team.some(x=>!p.pool.some(m=>routeFor(m)===x.route && m.roles.includes(x.role)))) reasons.push('需要模型池以外的角色或通道');
  }
  return {decision:result.blocked.length?'BLOCKED':reasons.length?'ASK':'AUTO',reasons};
}
