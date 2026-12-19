import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {inspectCommand} from '../scripts/shell-guard.mjs';
import {isolated,root,fixture} from './offline.mjs';
import {hookHealth} from '../adapters/preview.mjs';

test('R07 local doctor detects matcher, arguments and missing script independently',t=>{
  const {tmp}=isolated(t),base=path.join(tmp,'manifest');
  fs.cpSync(root,base,{recursive:true});
  assert.deepEqual(hookHealth(base).issues,[]);
  const file=path.join(base,'hooks.json'),hooks=JSON.parse(fs.readFileSync(file));
  hooks['agy-studio-shell-guard'].PreToolUse[0].matcher='Read';
  hooks['agy-studio-handoff'].SessionStart[0].command+=' --wrong';
  fs.writeFileSync(file,JSON.stringify(hooks));
  fs.renameSync(path.join(base,'scripts','contract-guard.mjs'),path.join(base,'missing'));
  assert.equal(hookHealth(base).issues.length,3);
});

test('R04 Git argument order, wrapping, short forms and project push ban',t=>{
  const {project}=isolated(t);
  const folder=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'contract.json'),'{}');
  for(const cmd of ['git restore -W -- .','git clean --quiet -fd','GIT.EXE -C "a b" clean -dfq',
    'git branch -fD old','git RESET --quiet --HARD','git checkout -- .','pwsh -Command "git clean -df"',
    'git restore --source HEAD -- a','git -c alias.danger=x danger','git commit -m test'])
    assert.equal(inspectCommand(cmd).decision,'force_ask',cmd);
  assert.equal(inspectCommand('git -C . PUSH origin main',{payload:{cwd:project}}).decision,'deny');
  assert.equal(inspectCommand('git status --short').decision,'allow');
});
test('R03/R09 both fake CLIs preserve last valid report, malformed, empty, failure, timeout, override',t=>{
  const {project,run,tmp}=isolated(t);
  const output=path.join(tmp,'report.json');
  const mock=path.join(tmp,'mock.cjs');
  fs.writeFileSync(mock,"if(process.argv.includes('-o'))process.exit(8);if(process.env.MOCK==='wait')setTimeout(()=>process.exit(1),30000);else if(process.env.MOCK==='fail')process.exit(7);else console.log(process.env.MOCK)");
  for(const cli of ['claude','codex']){
    fs.writeFileSync(path.join(tmp,cli+'.cmd'),'@echo off\r\nnode "%~dp0\\mock.cjs" %*\r\n');
    const call=(mode,result,more=[])=>run('cli-brain',[mode,'--cli',cli,'--cwd',project,'--prompt','offline','--json',...more],
      '',{PATH:tmp+';'+process.env.SystemRoot+'\\System32',MOCK:result});
    const probe=call('probe','OK_PROBE');
    assert.equal(probe.status,0,probe.stderr);
    assert.equal(JSON.parse(probe.stdout).actualModel,null);
    const args=['--output',output,'--timeout','10'];
    const good=call('audit',JSON.stringify(fixture.report),args);
    assert.equal(good.status,0,good.stderr);
    const before=fs.readFileSync(output);
    for(const bad of ['','{','{}','fail','wait']){
      const result=call('audit',bad,args);
      assert.ok([1,7].includes(result.status),result.stderr);
      if(bad==='wait')assert.match(result.stderr,/超时/);
      assert.deepEqual(fs.readFileSync(output),before);
    }
    assert.equal(call('audit','bad',['--override-contract']).status,1);
  }
  const folder=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'contract.json'),'{"roles":{"auditor":{"mode":"subagent"}}}');
  assert.match(run('cli-brain',['audit','--dry-run']).stderr,/契约/);
  assert.equal(run('cli-brain',['audit','--bogus']).status,1);
});
test('R02 R07 multiple third-party hooks, owned matcher, drift and repeated synchronization',t=>{
  const {tmp,env,project}=isolated(t);
  const copy=path.join(tmp,'sync-sandbox');
  fs.cpSync(root,copy,{recursive:true});
  const run=(name,args)=>spawnSync(process.execPath,[path.join(copy,'scripts',name+'.mjs'),...args],
    {env,cwd:project,windowsHide:true,encoding:'utf8'});
  const dir=path.join(tmp,'.claude'),settings=path.join(dir,'settings.json');
  fs.mkdirSync(dir);
  const hooks=['company','another'].map(n=>({matcher:'Bash',hooks:[{type:'command',command:'node /'+n+'/shell-guard.mjs'}]}));
  fs.writeFileSync(settings,JSON.stringify({hooks:{PreToolUse:hooks}}));
  for(let i=0;i<2;i++)assert.equal(run('sync-agents',['sync']).status,0);
  const result=JSON.parse(fs.readFileSync(settings));
  assert.equal(result.hooks.PreToolUse.length,3);
  assert.deepEqual(result.hooks.PreToolUse.slice(0,2),hooks);
  for(const suffix of [' --extra','-wrong']){
    const drift=structuredClone(result);
    drift.hooks.PreToolUse[2].hooks[0].command+=suffix;
    fs.writeFileSync(settings,JSON.stringify(drift));
    assert.equal(JSON.parse(run('sync-agents',['status']).stdout).needsSync,true);
  }
});
test('R05 R06 toggle restart, rollback on broken hooks, no original removed after child read',t=>{
  const {tmp,env,project}=isolated(t);
  const plugin=path.join(tmp,'copy');
  fs.cpSync(root,plugin,{recursive:true});
  const call=(args,input={})=>spawnSync(process.execPath,[path.join(plugin,'scripts','context-guard.mjs'),...args],
    {env,cwd:project,windowsHide:true,encoding:'utf8',input:JSON.stringify(input)});
  const config=path.join(plugin,'context-guard.config.json'),hooks=path.join(plugin,'hooks.json');
  assert.equal(call(['--toggle-shell-guard','off','--toggle-cleanup','on','--status']).status,0);
  const status=JSON.parse(call(['--status']).stdout);
  assert.equal(status.shellGuard.enabled,false);
  assert.equal(JSON.parse(fs.readFileSync(hooks))['agy-studio-shell-guard'].enabled,false);
  assert.equal(status.imageGuard.autoCleanupInbox,false);
  const inbox=path.join(project,'.agents','agy-studio','images'),marker=path.join(tmp,'child');
  fs.mkdirSync(inbox,{recursive:true});
  const img=path.join(inbox,'test.png');
  fs.writeFileSync(img,'original');
  fs.writeFileSync(marker,fixture.child);
  for(const error of [null,'failed']){
    const result=call(['--hook','post-tool-use'],{cwd:project,transcriptPath:marker,error,toolCall:{name:'read_file',args:{Path:img}}});
    assert.equal(result.status,0);
    assert.equal(fs.readFileSync(img,'utf8'),'original');
  }
  const before=fs.readFileSync(config);
  fs.writeFileSync(hooks,'{');
  assert.equal(call(['--toggle-shell-guard','on','--status']).status,1);
  assert.deepEqual(fs.readFileSync(config),before);
});
test('R10 same path policy for registered editor and nested MCP; missing targets fail closed',t=>{
  const {project,run,tmp}=isolated(t);
  const dir=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'contract.json'),JSON.stringify({boundaries:{forbiddenWriteRoots:['private']}}));
  const check=toolCall=>JSON.parse(run('contract-guard',['--hook','pre-tool-use'],{cwd:project,toolCall}).stdout).decision;
  for(const name of ['private/data','PRIVATE/DATA',path.join(tmp,'outside')]){
    assert.equal(check({name:'write_file',args:{Path:name}}),'deny');
    assert.equal(check({name:'call_mcp_tool',args:{ToolName:'apply_edits',Arguments:{edits:[{path:name}]}}}),'deny');
  }
  assert.equal(check({name:'call_mcp_tool',args:{}}),'force_ask');
});
test('R16 strict verdict distinguishes business failure from input error',t=>{
  const {tmp,run}=isolated(t);
  const stage=path.join(tmp,'acceptance.json'),report=path.join(tmp,'report.json');
  fs.writeFileSync(stage,JSON.stringify(fixture.stage));
  for(const [patch,code] of [[{},0],[{checks:[]},2],[{authors:['review']},1],
    [{findings:[{severity:'major',summary:'bad',evidence:'fixture',action:'repair'}]},2]]){
    fs.writeFileSync(report,JSON.stringify({...fixture.report,...patch}));
    assert.equal(run('workflow',['verdict',report,stage,'--strict-exit']).status,code);
  }
});
