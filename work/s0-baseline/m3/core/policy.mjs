import {createPublicKey,verify} from 'node:crypto';
import {object,requireThat as check,contentHash} from './protocol.mjs';
import {pathKey} from './workspace.mjs';

export function principals(trust){
  check(object(trust) && Array.isArray(trust.keys),'AUTH_REQUIRED');
  const actors=new Map();
  for(const item of trust.keys){
    const key=createPublicKey({format:'der',type:'spki',key:Buffer.from(item.publicKey,'base64')});
    check(key.asymmetricKeyType==='ed25519' && ['owner','executor','tester','auditor'].includes(item.role),'AUTH_REQUIRED');
    const id=contentHash(key.export({format:'der',type:'spki'}).toString('base64'));
    check(!actors.has(id),'AUTH_REQUIRED');
    actors.set(id,{key,role:item.role,readOnly:item.readOnly===true});
  }
  check([...actors.values()].filter(x=>x.role==='owner').length===1,'AUTH_REQUIRED');
  return actors;
}
export function signedBytes(q,instance){
  const {signature,...data}=q.data;
  return Buffer.from(contentHash(['studio-m2-v1',instance,q.projectId,q.requestId,q.method,data]),'ascii');
}
export function authenticate(q,instance,actors){
  const {actor,signature}=q.data;
  const p=actors.get(actor);
  check(p && typeof signature==='string' && verify(null,signedBytes(q,instance),p.key,Buffer.from(signature,'base64')),'AUTH_REQUIRED');
  return p;
}
const positive=n=>Number.isSafeInteger(n)&&n>0;
export function grant(g){
  check(object(g) && g.operation==='manual-local' && g.account==='offline' && g.egress===false);
  check(['low','medium'].includes(g.risk) && Array.isArray(g.paths) && g.paths.length);
  g.paths.forEach(pathKey);
  check(Array.isArray(g.kinds) && g.kinds.length && g.kinds.every(k=>['docs','fix','test','feature','refactor'].includes(k)));
  check(Array.isArray(g.pool) && g.pool.length && g.pool.every(x=>typeof x==='string' && /^[a-z]+:[a-f0-9]{24}$/.test(x)));
  check(positive(g.stageTokens) && positive(g.taskTokens) && positive(g.totalTokens) && positive(g.expires));
  return g;
}
export function evaluate(plan,s,policy,now,actors,contract){
  const blocked=reason=>({decision:'BLOCKED',reason});
  const ask=reason=>({decision:'ASK',reason});
  const {profile,team,expectedTokens:n}=plan;
  if(s.intent==='analysis'||profile.kind==='analysis')return blocked('READ_ONLY');
  if(plan.decision==='BLOCKED' || plan.status!=='PROPOSED' || !positive(n))return blocked('INCOMPLETE_PLAN');
  if(team.some(x=>!['host','subagent'].includes(x.mode)))return blocked('NO_EXTERNAL_DISPATCH');
  if(profile.lane==='red'||profile.protectedHit||profile.risk==='high')return blocked('PREAUDIT_REQUIRED');
  if(!actors.get(s.auditor)?.readOnly || actors.get(s.auditor)?.role!=='auditor'
     || actors.get(s.executor)?.role!=='executor' || (s.tester && actors.get(s.tester)?.role!=='tester')
     || (profile.needs.includes('tester') && !s.tester))return blocked('NO_INDEPENDENT_REVIEW');
  const units=s.used+n;
  if(units>s.limit)return blocked('TASK_BUDGET');
  if(profile.lane==='green' && plan.paths.length>contract.lanes.greenMaxFiles)return blocked('GREEN_LIMIT');
  const g=policy.grant;
  if(!g || g.expires<=now)return ask('NO_CURRENT_GRANT');
  if(policy.contract!==plan.contractHash || policy.tree!==s.tree || policy.trust!==s.trust)return ask('CONTEXT_CHANGED');
  if(units>g.taskTokens || units>g.stageTokens || policy.spent+n>g.totalTokens)return blocked('BUDGET_EXCEEDED');
  if(s.intent==='confirm')return ask('EXPLICIT_CONFIRMATION');
  if(!g.kinds.includes(profile.kind) || (g.risk==='low' && profile.risk!=='low'))return ask('RISK_OR_KIND');
  for(const name of plan.paths){
    const base=pathKey(name);
    if(!g.paths.some(p=>base===pathKey(p)||base.startsWith(pathKey(p)+'/')))return ask('PATH_SCOPE');
  }
  if(team.some(x=>!g.pool.includes(x.role+':'+x.route)))return ask('OUT_OF_POOL');
  return {decision:'AUTO',reason:'WITHIN_GRANT'};
}
