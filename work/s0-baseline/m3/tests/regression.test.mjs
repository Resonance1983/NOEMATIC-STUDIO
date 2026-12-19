import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {plan} from '../scripts/team.mjs';
import {inspectCommand} from '../scripts/shell-guard.mjs';
const home=fs.mkdtempSync(path.join(os.tmpdir(),'agy test '));
after(()=>fs.rmSync(home,{recursive:true,force:true}));
const source=fileURLToPath(new URL('../',import.meta.url));
const plugin=path.join(home,'agy-studio');
fs.cpSync(source,plugin,{recursive:true});
const env={...process.env,HOME:home,USERPROFILE:home};
const read=f=>JSON.parse(fs.readFileSync(f));
const sample=()=>read(path.join(plugin,'examples/team.json'));
const project=path.join(home,'工程');
const folder=path.join(project,'.agents','agy-studio');
const contract=path.join(folder,'contract.json');
fs.mkdirSync(project);
const script=n=>path.join(plugin,'scripts',n+'.mjs');
function cmd(n,args,input='',expected=0){
  const r=spawnSync(process.execPath,[script(n),...args],{env,cwd:plugin,encoding:'utf8',input});
  assert.equal(r.status,expected,r.stderr+r.stdout);
  return expected===0?JSON.parse(r.stdout):r;
}
test('只读试算不创建目录，完整输出预算差额',()=>{
  const p=cmd('team',['plan',project,'-'],JSON.stringify(sample()));
  assert.equal(p.projectedSavingsUSD,0.1365);
  assert.equal(fs.existsSync(folder),false);
});
test('不同风险改变团队，低价不可用模型被排除',()=>{
  const s=sample();
  assert.equal(plan(s).team[1].id,'fast');
  s.task.kind='migration';
  assert.equal(plan(s).team.length,5);
  s.task={...s.task,kind:'docs',size:'S',risk:'low'};
  assert.equal(plan(s).team.length,1);
});
test('缺少审计权限、权限证据或锁定模型不可用',()=>{
  const s=sample();
  assert.equal(plan(s,{roles:{executor:{model:'other'}}}).status,'REVIEW');
  s.models[3].independent=false;
  assert.equal(plan(s).status,'REVIEW');
  s.models[3].independent=true;
  s.models[3].evidence='';
  assert.equal(plan(s).expectedUSD,null);
});
test('受保护路径升级，禁止目录阻断',()=>{
  const c={projectRoot:project,lanes:{protectedPaths:['src/**']},boundaries:{forbiddenWriteRoots:['src']}};
  const p=plan(sample(),c);
  assert.equal(p.profile.lane,'red');
  assert.equal(p.status,'REVIEW');
});
test('未知费用与预算不足',()=>{
  const s=sample();s.budgetUSD=0.01;
  assert.equal(plan(s).status,'REVIEW');
  delete s.estimate;
  assert.equal(plan(s).expectedUSD,null);
  assert.equal(plan(s).status,'REVIEW');
});
test('初始化，统计去重，返工成本按任务域隔离',()=>{
  cmd('init-project',[project,'--skip-prepare']);
  const s=sample(), route=plan(s).team[1].route;
  const records=[1,2,3].map(i=>({...s.task,runId:String(i),role:'executor',route,accepted:true,retries:1,usd:0.2,tokens:9000}));
  const record=()=>cmd('team',['record',project,'-'],JSON.stringify(records));
  assert.equal(record().added,3);
  assert.equal(record().added,0);
  assert.equal(cmd('team',['stats',project]).totalTokens,27000);
  const next=()=>cmd('team',['plan',project,'-'],JSON.stringify(s)).team[1].id;
  assert.equal(next(),'deep');
  s.task.domain='inventory';
  assert.equal(next(),'fast');
  assert.ok(!fs.readFileSync(path.join(folder,'team-history.json'),'utf8').includes(s.task.summary));
});
test('损坏契约明确阻断，保留原文件',()=>{
  fs.writeFileSync(contract,'{');
  const r=cmd('init-project',[project,'--skip-prepare'],'',2);
  assert.equal(JSON.parse(r.stdout).ok,false);
  assert.equal(fs.readFileSync(contract,'utf8'),'{');
  fs.writeFileSync(contract,'{}');
});
test('并发绿道限额',async()=>{
  fs.writeFileSync(contract,JSON.stringify({lanes:{greenMaxFiles:1,onExceedGreenMaxFiles:'deny'}}));
  const go=i=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[script('contract-guard'),'--hook','pre-tool-use'],{env,cwd:project});
    let out='';
    child.stdout.on('data',b=>out+=b);
    child.on('close',()=>{try{resolve(JSON.parse(out).decision);}catch(e){reject(e);}});
    child.stdin.end(JSON.stringify({cwd:project,artifactDirectoryPath:path.join(home,'artifact'),toolCall:{name:'write_file',args:{Path:i+'.ts'}}}));
  });
  const result=await Promise.all(Array.from({length:6},(_,i)=>go(i)));
  assert.equal(result.filter(x=>x==='allow').length,1);
  fs.writeFileSync(contract,'{}');
});
test('配置持久化及主会话保留原图',()=>{
  cmd('context-guard',['--toggle-cleanup','off','--status']);
  assert.equal(read(path.join(plugin,'context-guard.config.json')).imageGuard.autoCleanupInbox,false);
  cmd('context-guard',['--toggle-cleanup','on']);
  const file=path.join(folder,'images','test.png');
  fs.writeFileSync(file,'sample');
  cmd('context-guard',['--hook','post-tool-use'],JSON.stringify({cwd:project,toolCall:{name:'read_file',args:{Path:file}}}));
  assert.ok(fs.existsSync(file));
});
test('保留同名第三方 Hook，发现错误匹配器',()=>{
  const file=path.join(home,'.claude','settings.json');
  fs.mkdirSync(path.dirname(file));
  const old='node /company/shell-guard.mjs';
  fs.writeFileSync(file,JSON.stringify({hooks:{PreToolUse:[{matcher:'Bash',hooks:[{command:old,type:'command'}]}]}}));
  for(let i=0;i<2;i++) cmd('sync-agents',['sync']);
  const config=read(file);
  assert.equal(config.hooks.PreToolUse.length,2);
  assert.equal(config.hooks.PreToolUse[0].hooks[0].command,old);
  assert.equal(cmd('sync-agents',['status']).needsSync,false);
  config.hooks.PreToolUse[1].matcher='Read';
  fs.writeFileSync(file,JSON.stringify(config));
  assert.equal(cmd('sync-agents',['status']).needsSync,true);
});
test('Git 参数顺序和大小写',()=>{
  for(const c of ['clean -fd','clean -df','clean -fdx','restore -- .','branch -D old'])
    assert.equal(inspectCommand('git '+c).decision,'force_ask');
  assert.equal(inspectCommand('git branch -d old').decision,'allow');
});
test('CLI 按工作目录发现锁定通道',()=>{
  fs.writeFileSync(contract,JSON.stringify({roles:{auditor:{mode:'subagent'}}}));
  assert.match(cmd('cli-brain',['audit','--cwd',project,'--dry-run'],'',1).stderr,/契约/);
  fs.writeFileSync(contract,'{}');
});
test('模拟 CLI 失败保留报告',{skip:process.platform==='win32'},()=>{
  const file=path.join(home,'report');
  fs.writeFileSync(file,'old');
  fs.writeFileSync(path.join(home,'claude'),'#!/bin/sh\nexit 7\n',{mode:0o755});
  env.PATH=home+':'+env.PATH;
  cmd('cli-brain',['audit','--output',file],'',7);
  assert.equal(fs.readFileSync(file,'utf8'),'old');
});
test('无价格时按同类已验收 Token 消耗选型，缺失美元保持未知',()=>{
  const s=sample();
  delete s.budgetUSD;
  for(const m of s.models) delete m.inputPerM;
  const rows=[1,2,3].map(()=>({...s.task,role:'executor',route:plan(s).team[1].route,accepted:true,retries:2,tokens:120000,usd:null}));
  const p=plan(s,null,rows);
  assert.equal(p.team[1].id,'deep');
  assert.equal(p.expectedUSD,null);
  assert.equal(p.expectedTokens,41500);
});
test('低通过率触发复核，不在预算内自动移除审计',()=>{
  const s=sample();
  const route=plan(s).team[1].route;
  s.models=s.models.filter(m=>m.id!=='deep');
  const rows=[1,2,3].map(()=>({...s.task,role:'executor',route,accepted:false,retries:1,usd:0.01}));
  const p=plan(s,null,rows);
  assert.equal(p.status,'REVIEW');
  assert.ok(p.team.some(m=>m.role==='auditor'));
});
test('耗尽额度的候选被排除',()=>{
  const s=sample();
  s.models[1].remainingCalls=0;
  assert.equal(plan(s).team[1].id,'deep');
});
test('Git 项目忽略本地统计，契约仍可跟踪',()=>{
  const repo=path.join(home,'git-project');
  const git=(...args)=>spawnSync('git',args,{cwd:repo,env});
  fs.mkdirSync(repo);
  assert.equal(git('init','-q').status,0);
  cmd('init-project',[repo,'--skip-prepare']);
  assert.equal(git('check-ignore','.agents/agy-studio/team-history.json').status,0);
  assert.equal(git('check-ignore','.agents/agy-studio/contract.json').status,1);
});

const policy=()=>read(path.join(plugin,'examples/delegation.json'));
function setup(name){
  const dir=path.join(home,name);
  fs.mkdirSync(dir);
  cmd('init-project',[dir,'--skip-prepare']);
  return {
    dir,
    grant:(p=policy())=>cmd('team',['grant',dir,'-','--confirmed'],JSON.stringify(p)),
    check:(s=sample())=>cmd('team',['plan',dir,'-'],JSON.stringify(s)).authorization.decision
  };
}
test('四个入口的名称与清单一致',()=>{
  const dirs=fs.readdirSync(path.join(plugin,'skills')).sort();
  assert.deepEqual(dirs,['agy-studio','agy-studio-custom','agy-studio-handoff','agy-studio-init']);
  assert.deepEqual(read(path.join(plugin,'plugin.json')).suggestedPrompts.map(x=>x.split(' ')[0].slice(1)).sort(),dirs);
  for(const d of dirs) assert.ok(fs.readFileSync(path.join(plugin,'skills',d,'SKILL.md'),'utf8').includes('name: '+d+'\n'));
});
test('首次确认后自动执行，撤销后恢复询问，项目间隔离',()=>{
  const a=setup('authorized');
  assert.equal(a.check(),'ASK');
  cmd('team',['grant',a.dir,'-'],JSON.stringify(policy()),1);
  assert.equal(a.grant().enabled,true);
  assert.equal(a.check(),'AUTO');
  assert.equal(setup('another').check(),'ASK');
  cmd('team',['revoke',a.dir]);
  assert.equal(a.check(),'ASK');
});
test('红道、同前缀兄弟目录、未知费用和预算超额都不自动授权',()=>{
  const a=setup('limits');
  a.grant();
  for(const change of [{risk:'high'},{paths:['src/combat2/a.js']},{paths:[]},{crossModule:true},{kind:'feature'}]){
    const s=sample(); Object.assign(s.task,change);
    assert.notEqual(a.check(s),'AUTO');
  }
  a.grant({...policy(),maxTokens:1000});
  assert.equal(a.check(),'ASK');
  a.grant({...policy(),maxUSD:1});
  const s=sample();delete s.budgetUSD;delete s.estimate;
  assert.equal(a.check(s),'ASK');
});
test('池内自动替换，池外需确认，无审计能力阻塞',()=>{
  const a=setup('pool');a.grant();
  const s=sample();s.models[1].available=false;
  assert.equal(a.check(s),'ASK');
  const p=policy();
  p.pool.push({...s.models[2],roles:['executor']});
  a.grant(p);assert.equal(a.check(s),'AUTO');
  s.models[3].available=false;
  assert.equal(a.check(s),'BLOCKED');
});
test('契约变化、到期均停止自动授权',()=>{
  const a=setup('expiry');
  assert.equal(a.grant({...policy(),expiresAt:'2001-01-01T00:00:00Z'}).enabled,false);
  assert.equal(a.check(),'ASK');
  a.grant();
  fs.writeFileSync(path.join(a.dir,'.agents','agy-studio','contract.json'),'{}');
  assert.equal(a.check(),'ASK');
});
test('授权目录内的链接指向项目外时要求确认',{skip:process.platform==='win32'},()=>{
  const a=setup('linked');a.grant();
  fs.mkdirSync(path.join(a.dir,'src'));
  fs.symlinkSync(home,path.join(a.dir,'src','combat'));
  assert.equal(a.check(),'ASK');
});
test('保存交接、读取当前阶段、保留上次备份且不继承批准',()=>{
  const a=setup('resume');
  const write=stage=>cmd('handoff',['write',a.dir,'--stdin'],'---\nstage: '+stage+'\nstatus: paused\n---\n# 进度\n');
  write('准备');
  const next=write('测试');
  assert.ok(fs.readFileSync(next.backupPath,'utf8').includes('准备'));
  const current=cmd('handoff',['status',a.dir]);
  assert.equal(current.meta.stage,'测试');
  assert.equal(a.check(),'ASK');
});
