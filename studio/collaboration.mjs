import {register,check,fields,token,text} from './core.mjs';
import {pathKey} from '../work/s0-baseline/m3/core/workspace.mjs';
import {contentHash as hash} from '../work/s0-baseline/m3/core/protocol.mjs';
import {authenticate,principals} from '../work/s0-baseline/m3/core/policy.mjs';

function natural(n){check(Number.isSafeInteger(n)&&n>=0&&n<=1e9);}
function candidate(c){
  fields(c,['name','version','host','available','authorized','cost']);
  token(c.name);token(c.version);natural(c.cost);
  check(['AGY','Codex'].includes(c.host)&&typeof c.available==='boolean'&&typeof c.authorized==='boolean');
}
export function plan(state,d){
  fields(d,['intent','task','budget','candidates','work','independent']);
  check(['analysis','implement','pause'].includes(d.intent)&&['frontend','repair'].includes(d.task)&&typeof d.independent==='boolean');
  check(Array.isArray(d.candidates)&&d.candidates.length<=16&&Array.isArray(d.work)&&d.work.length>0&&d.work.length<=16);
  natural(d.budget);
  const paths=new Set();
  for(const item of d.work){
    fields(item,['goal','files','acceptance']);text(item.goal);text(item.acceptance);
    check(Array.isArray(item.files)&&item.files.length>0&&item.files.length<=32);
    for(const f of item.files){
      const key=pathKey(f);
      check(![...paths].some(p=>key===p||key.startsWith(p+'/')||p.startsWith(key+'/')),'OWNERSHIP_CONFLICT');
      paths.add(key);
    }
  }
  const roles=d.work.length===1?['manager']:['architect',...d.work.map((_,i)=>'executor-'+(i+1)),'tester'];
  if(d.independent)roles.push('independent-reviewer');
  const candidates=[];
  for(const c of d.candidates){
    candidate(c);
    if(!c.available||!c.authorized||c.cost>d.budget)continue;
    const {name,host,version}=c,key=hash({name,host,version});
    const rows=(state.personal?.feedback??[]).filter(x=>x.task===d.task&&x.key===key);
    const evidence=rows.length?rows.reduce((n,x)=>n+(d.task==='frontend'?x.stars:Number(x.firstPass)),0)/rows.length:null;
    const ref=(state.personal?.refs??[]).filter(x=>x.key===key&&x.task===d.task&&!x.synthetic).sort((a,b)=>b.date.localeCompare(a.date))[0];
    candidates.push({name,version,host,cost:c.cost,samples:rows.length,evidence,reference:ref?.value??null});
  }
  const rank=c=>c.reference===null?-Infinity:(d.task==='frontend'?-c.reference:c.reference);
  candidates.sort((a,b)=>(b.evidence??-1)-(a.evidence??-1)||rank(b)-rank(a)||a.cost-b.cost);
  return {roles,work:d.work,candidates,planHash:hash([state.key,state.worktree,state.history.at(-1)?.id??null,d]),
    intent:d.intent,executable:false,block:d.intent!=='implement'?'READ_ONLY':!candidates.length?'NO_ELIGIBLE_MODEL':'HOST_APPROVAL_REQUIRED'};
}
register('team.plan',false,plan);
register('delegation.run',false,()=>check(false,'HOST_APPROVAL_REQUIRED'));
register('delegation.status',false,(s,d)=>{
  fields(d,['run']);token(d.run);
  const item=s.runs?.find(x=>x.run===d.run);
  return item?{run:item.run,status:item.status,accepted:item.accepted,spent:item.spent}:{status:'NOT_FOUND'};
});

// Only an embedding host can provide the trusted channel. Never deserialize it from a request.
export function transition(s,ledger,request,host,now=Date.now()){
  check(host?.verified===true,'NO_TRUST_BRIDGE');
  const {instance,trust,live}=host;
  fields(request,['projectId','requestId','method','data']);
  check(request.projectId===s.key&&request.method==='delegation.transition','WRONG_PROJECT');
  token(request.requestId);
  const actor=authenticate(request,instance,principals(trust));
  const d=request.data;
  token(d.run);
  const runs=s.runs??=[],prior=runs.find(x=>x.run===d.run);
  const shared=['actor','signature','run','action'];
  const owner=()=>check(actor.role==='owner','OWNER_REQUIRED');
  if(d.action==='reserve'){
    owner();fields(d,[...shared,'parent','planHash','revision','model','account','limit','expires']);
    token(d.parent);token(d.account);token(d.model);natural(d.limit);
    check(!prior&&d.run!==d.parent,'RUN_CONFLICT');
    check(d.limit>0&&Number.isSafeInteger(d.expires)&&d.expires>now,'EXPIRED');
    check(d.limit<=live.maxTokens&&d.expires<=live.until&&live.intent==='implement'&&live.authorized===true&&live.planHash===d.planHash&&live.revision===d.revision&&live.worktree===s.worktree,'STALE_PLAN');
    check(live.route===d.model&&live.account===d.account&&live.allowed.includes(d.model),'ROUTE_DENIED');
    check(!runs.some(x=>['reserved','unknown'].includes(x.status)),'LEASE_HELD');
    const a=ledger.accounts.find(x=>x.account===d.account);
    check(a&&a.limit>=a.spent+a.held+d.limit,'BUDGET_DENIED');
    a.held+=d.limit;
    runs.push({run:d.run,parent:d.parent,model:d.model,account:d.account,limit:d.limit,expires:d.expires,
      revision:d.revision,planHash:d.planHash,status:'reserved',accepted:false,spent:null});
    return {status:'reserved'};
  }
  check(prior,'NOT_FOUND');
  const r=prior;
  check(live.account===r.account,'ACCOUNT_CHANGED');
  if(d.action==='pause'||d.action==='timeout'){
    owner();fields(d,shared);check(r.status==='reserved','CONFLICT');
    r.status='unknown';r.paused=d.action==='pause';
  }else if(d.action==='settle'){
    fields(d,[...shared,'model','spent','revision','success']);
    token(d.model);text(d.revision);check(d.actor===live.executor&&actor.role==='executor'&&typeof d.success==='boolean','AUTH_REQUIRED');
    natural(d.spent);
    const receipt=hash([d.actor,d.spent,d.model,d.revision,d.success]);
    if(r.receipt){check(receipt===r.receipt,'RECEIPT_CONFLICT');return {status:r.status};}
    check(['unknown','reserved'].includes(r.status),'CONFLICT');
    const a=ledger.accounts.find(x=>x.account===r.account);
    check(a&&a.held>=r.limit,'HOLD_MISSING');
    a.held-=r.limit;a.spent+=d.spent;
    r.spent=d.spent;r.receipt=receipt;r.author=d.actor;r.resultRevision=d.revision;
    r.status=live.intent!=='implement'||live.route!==r.model||live.planHash!==r.planHash||live.worktree!==s.worktree||d.model!==r.model||d.spent>r.limit||r.paused||now>r.expires||!live.authorized?'review-required':d.success?'delivered':'failed';
  }else{
    check(live.executor===r.author&&live.account===r.account&&live.route===r.model&&live.revision===r.resultRevision&&live.planHash===r.planHash&&live.worktree===s.worktree&&live.authorized&&live.intent==='implement','STALE_RESULT');
    if(d.action==='test'||d.action==='audit'){
      fields(d,[...shared,'passed','checklist','revision']);
      check((d.action==='test'||r.checklist===d.checklist)&&d.revision===live.revision&&d.checklist===live.checklist&&typeof d.passed==='boolean','STALE_RESULT');
      const audit=d.action==='audit';
      check(actor.role===(audit?'auditor':'tester')&&d.actor!==r.author&&(!audit||actor.readOnly&&host.readOnlyConfirmed),'INDEPENDENCE_REQUIRED');
      check(r.status===(audit?'tested':'delivered'),'OUT_OF_ORDER');
      r.status=d.passed?(audit?'reviewed':'tested'):'failed';r.checklist=d.checklist;
    }else{
      owner();fields(d,shared);
      check(d.action==='accept'&&r.status==='reviewed'&&r.checklist===live.checklist,'REVIEW_REQUIRED');
      r.accepted=true;r.status='accepted';
    }
  }
  return {status:r.status};
}

// Called once by an embedding adapter with a separate, trusted identity source.
// The stock CLI never installs grants. A signed transition and its receipt commit together.
export function installBridge(authority){
  register('delegation.transition',true,(s,d,root)=>{
    const host=authority(root,s.key);
    check(host?.verified===true,'NO_TRUST_BRIDGE');
    const p=s.personal??={feedback:[],refs:[],usage:[]};
    const ledger=p.ledger??={accounts:[]};
    const {account,accountLimit}=host.live;
    token(account);natural(accountLimit);
    let item=ledger.accounts.find(x=>x.account===account);
    if(!item){item={account,spent:0,held:0};ledger.accounts.push(item);}
    item.limit=accountLimit;
    const result=transition(s,ledger,d,host);
    return {...result,held:item.held,spent:item.spent};
  });
}