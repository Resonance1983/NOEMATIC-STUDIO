#!/usr/bin/env node
import {configure,evaluate,routeFor} from './delegation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findContractForPath, writeJsonAtomic, matchAnyGlob, isSameOrInside } from './contract.mjs';
import { withLock } from './lock.mjs';

function check(ok, msg) { if (!ok) throw new Error(msg); }
const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const valid = x => typeof x === 'string' && x.trim() && x.length <= 160;
const amount = x => Number.isFinite(x) && x >= 0;
const sum = xs => xs.every(amount) ? xs.reduce((a,b)=>a+b,0) : null;
const roles = ['manager','architect','executor','tester','auditor'];
const modes = ['host','subagent','external_cli','mcp_cli'];
const key = x => JSON.stringify([x.kind,x.risk,x.size,x.domain,x.role,x.route]);
const round = n => Math.round(n*1e8)/1e8;

function profile(t,c) {
  check(valid(t.summary) && valid(t.domain) && ['docs','analysis','fix','feature','refactor','migration','test'].includes(t.kind),'需要 summary、domain 和有效 kind');
  check(['low','medium','high'].includes(t.risk) && ['S','M','L'].includes(t.size),'需要 risk 和 size');
  check(Array.isArray(t.paths) && t.paths.every(valid),'paths 应为项目相对路径列表');
  check(t.paths.every(x=>!path.isAbsolute(x) && !x.split(/[\\/]/).includes('..')),'请输入项目内相对路径');
  const protectedHit = t.paths.some(p => matchAnyGlob(path.posix.normalize(p.replaceAll('\\','/')),c?.lanes?.protectedPaths || []));
  const red = protectedHit || t.risk === 'high' || t.kind === 'migration' || t.breaking === true || t.size === 'L';
  const green = !red && (t.kind==='analysis' || t.paths.length>0) && t.risk === 'low' && t.size === 'S' && !t.crossModule &&
    t.paths.length <= (c?.lanes?.greenMaxFiles ?? 3) && ['analysis','docs','fix'].includes(t.kind);
  const lane = red || t.crossModule ? 'red' : green ? 'green' : 'yellow';
  const needs = ['manager'];
  if (lane === 'red') needs.push('architect');
  if (t.kind !== 'analysis' && (!green || c?.roles?.executor)) needs.push('executor');
  if (t.kind === 'test' || (lane === 'red' && !['docs','analysis'].includes(t.kind)) || t.extraTests) needs.push('tester');
  if (!green || needs.length > 1 || t.review) needs.push('auditor');
  return {kind:t.kind,domain:t.domain,risk:red?'high':t.risk,size:t.size,lane,protectedHit,needs};
}

function aggregate(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(key(r))) groups.set(key(r),[]);
    groups.get(key(r)).push(r);
  }
  return [...groups.values()].map(g=>{
    const {kind,risk,size,domain,role,route} = g[0];
    const costs = g.map(x=>x.usd).filter(amount);
    const tokens = g.map(x=>x.tokens).filter(amount);
    const passes = g.filter(x=>x.accepted).length;
    return {kind,risk,size,domain,role,route,n:g.length,passes,
      firstPass:g.filter(x=>x.accepted && x.retries===0).length,
      retries:g.reduce((a,r)=>a+r.retries,0), knownUSD:costs.length,
      usd:round(sum(costs)),knownTokens:tokens.length,tokens:sum(tokens),
      tokensPerPass:passes && tokens.length===g.length ? Math.ceil(sum(tokens)/passes):null,
      usdPerPass:passes && costs.length===g.length ? round(sum(costs)/passes):null};
  });
}

function reject(m,role,p,lock) {
  if (!m.roles?.includes(role)) return '未授权此角色';
  if (m.available!==true || !valid(m.evidence)) return '当前权限未确认';
  if (!m.kinds?.includes(p.kind)) return '缺少任务能力';
  if (m.remainingCalls!=null && (!Number.isSafeInteger(m.remainingCalls) || m.remainingCalls<=0)) return '无可用额度';
  if (p.risk==='high' && m.highRisk!==true) return '未确认高风险任务能力';
  if (role==='manager' && m.mode!=='host') return 'Manager 必须使用当前会话';
  if (role==='auditor' && m.mode==='host' && p.kind!=='analysis' && !p.needs.includes('executor')) return '主会话作者不可自审';
  if (role==='auditor' && (m.readOnly!==true || m.independent!==true || (m.mode==='host' && lock?.mode!=='host'))) return '缺少独立只读执行环境';
  if(role==='executor' && (m.readOnly===true || m.sandbox==='read-only' || lock?.readOnly===true) && p.kind!=='analysis') return '执行器只读';
  if (m.mode==='external_cli' && (!['claude','codex'].includes(m.cli) || !['executor','auditor'].includes(role))) return 'CLI 通道不支持';
  if (m.mode==='mcp_cli' && !valid(m.command)) return '缺少 MCP 命令';
  for (const k of ['mode','model','cli','command','hostModel','sandbox']) {
    if (lock?.[k] != null && lock[k]!==m[k]) return '契约不匹配 '+k;
  }
}

export function plan(input,c=null,history=[],pool=null) {
  const {task,models,budgetUSD} = input;
  const p=profile(task,c);
  check(input.baselineUSD==null || amount(input.baselineUSD),'无效基准');
  check(input.baselineUSD==null || valid(input.baselineSource),'需注明同范围、同验收标准的基准来源');
  check(Array.isArray(models) && models.every(m=>valid(m.id) && valid(m.model) && modes.includes(m.mode) && Array.isArray(m.roles) && Array.isArray(m.kinds)) &&
        new Set(models.map(m=>m.id)).size===models.length,'模型清单无效或 id 重复');
  check(budgetUSD==null || amount(budgetUSD),'预算无效');
  const stats=new Map(aggregate(history).map(r=>[key(r),r]));
  const team=[], blocked=[], excluded=[];
  if (c?.projectRoot && task.kind!=='analysis') {
    for(const f of task.paths) if(c.boundaries?.forbiddenWriteRoots?.some(x=>isSameOrInside(path.resolve(c.projectRoot,f),path.resolve(c.projectRoot,x))))
      blocked.push('命中禁写目录 '+f);
  }
  for(const role of p.needs) {
    const options=[];
    for(const m of models) {
      const why=reject(m,role,p,c?.roles?.[role]);
      if(why) {excluded.push({role,id:m.id,why});continue;}
      if (m.remainingCalls!=null && team.filter(x=>x.id===m.id).length>=m.remainingCalls) {
        excluded.push({role,id:m.id,why:'已分配本轮可用次数'});continue;
      }
      const route=routeFor(m);
      const inPool=!pool || pool.some(x=>x.roles.includes(role) && routeFor(x)===route);
      const hist=stats.get(key({...p,role,route}));
      const usage=input.estimate?.[role];
      const priced=[usage?.input,usage?.output,m.inputPerM,m.outputPerM].every(amount);
      const prior=priced ? round((usage.input*m.inputPerM+usage.output*m.outputPerM)/1e6):null;
      const sampled=hist?.n>=3;
      const observed=sampled ? hist.usdPerPass:null;
      const expectedTokens=(sampled ? hist.tokensPerPass:null) ?? (usage ? sum([usage.input,usage.output]):null);
      options.push({inPool,expectedTokens,id:m.id,model:m.model,mode:m.mode,hostModel:m.hostModel,cli:m.cli,route,role,
        expectedUSD:observed??prior,basis:observed!=null?'history':priced?'estimate':'unknown',
        samples:hist?.n??0,firstPass:hist?.firstPass??null,passes:hist?.passes??null,
        qualityRisk:sampled && hist.passes/hist.n<0.8, evidence:m.evidence});
    }
    options.sort((a,b)=> Number(a.qualityRisk)-Number(b.qualityRisk) || Number(b.inPool)-Number(a.inPool) ||
      (a.expectedUSD??Infinity)-(b.expectedUSD??Infinity) || (a.expectedTokens??Infinity)-(b.expectedTokens??Infinity) || (b.samples-a.samples));
    if(!options.length) {blocked.push(role+' 缺少可用通道');continue;}
    const [choice,...alternatives]=options;
    if(choice.qualityRisk) blocked.push(role+' 同类历史通过率低于 80%，需复核');
    team.push({...choice,alternatives});
  }
  const hostAuthors=team.some(x=>['tester','executor','architect'].includes(x.role) && x.mode==='host');
  if(hostAuthors && team.some(x=>x.role==='auditor' && x.mode==='host')) blocked.push('宿主作者不可自审');
  const expectedTokens=team.length===p.needs.length ? sum(team.map(x=>x.expectedTokens)):null;
  const expectedUSD=team.length===p.needs.length ? sum(team.map(x=>x.expectedUSD)):null;
  if(budgetUSD!=null && (expectedUSD==null || expectedUSD>budgetUSD)) blocked.push('预算无法验证或预计超额');
  const delta=expectedUSD!=null && input.baselineUSD!=null ? round(input.baselineUSD-expectedUSD):null;
  return {expectedTokens,baselineUSD:input.baselineUSD??null,baselineSource:input.baselineSource??null,projectedSavingsUSD:delta,
    summary:task.summary,profile:p,team,excluded,blocked,status:blocked.length?'REVIEW':'PROPOSED',
    expectedUSD:expectedUSD==null?null:round(expectedUSD),budgetUSD:budgetUSD??null,
    remainingUSD:expectedUSD!=null && budgetUSD!=null?round(budgetUSD-expectedUSD):null};
}

function normalize(r) {
  check([r.runId,r.domain,r.route].every(valid) && roles.includes(r.role) && typeof r.accepted==='boolean' &&
    Number.isSafeInteger(r.retries) && r.retries>=0 && (r.usd==null || amount(r.usd)) &&
    (r.tokens==null || (Number.isSafeInteger(r.tokens) && r.tokens>=0)), '无效的角色结算记录');
  profile({...r,paths:[],summary:'record'},null);
  const {runId,domain,kind,risk,size,route,role,accepted,retries,usd=null,tokens=null}=r;
  return {runId,domain,kind,risk,size,route,role,accepted,retries,usd,tokens};
}

export function previewPlan(root,input,c,history,state) {
  const result=plan(input,c,history,state.enabled ? state.policy.pool:null);
  result.authorization=evaluate(root,input.task,result,state);
  const {kind,risk,size,domain}=result.profile;
  result.recordTemplate=result.team.map(({role,route})=>({runId:null,domain,kind,risk,size,role,route,accepted:null,retries:null,usd:null,tokens:null}));
  return result;
}

async function main() {
  const [action,dir,file]=process.argv.slice(2);
  check(dir && ['plan','stats','record','grant','policy','revoke'].includes(action),'team.mjs plan|record|stats|policy|grant|revoke <项目根> [JSON 文件或 -]');
  const root=fs.realpathSync(dir);
  if(action==='revoke') return configure(root,null,action);
  const c=findContractForPath(root);
  check(!c || c.projectRoot===root,'请指定契约所在项目根目录');
  if(action==='policy') return configure(root,c,action);
  if(action==='grant') {
    check(process.argv[5]==='--confirmed','需要用户明确批准项目授权');
    return configure(root,c,action,read(file==='-'?0:file));
  }
  const folder=path.join(root,'.agents','agy-studio');
  const db=path.join(folder,'team-history.json');
  for (const f of [path.dirname(folder),folder,db]) check(!fs.lstatSync(f,{throwIfNoEntry:false})?.isSymbolicLink(),'历史目录或文件不能是符号链接');
  const load=()=>fs.existsSync(db)?read(db).map(normalize):[];
  if(action==='stats') {
    const rows=load();
    return {runs:new Set(rows.map(r=>r.runId)).size,roles:rows.length,
      totalUSD:sum(rows.map(x=>x.usd)),totalTokens:sum(rows.map(x=>x.tokens)),
      missingUSD:rows.filter(x=>x.usd==null).length,groups:aggregate(rows)};
  }
  const input=read(file==='-'?0:file);
  if(action==='plan') {
    const state=configure(root,c,'policy');
    return previewPlan(root,input,c,load(),state);
  }
  check(fs.existsSync(folder),'请先初始化项目');
  const rows=input.map(normalize);
  check(rows.length>0,'空记录');
  return withLock(db+'.lock',{staleMs:30000,waitMs:5000,busyMessage:'结算忙，请稍后重试'},async()=>{
    const all=load();
    const before=all.length;
    const fresh=[];
    for(const r of rows) {
      const prev=all.find(x=>x.runId===r.runId && x.role===r.role);
      if(prev) check(JSON.stringify(prev)===JSON.stringify(r),'同一 runId 和角色存在冲突');
      else { all.push(r);fresh.push(r); }
    }
    if(all.length>before) writeJsonAtomic(db,all);
    return {added:all.length-before,stats:aggregate(fresh)};
  });
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)) {
  try {console.log(JSON.stringify(await main(),null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
