import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {isolated,root,fixture} from './offline.mjs';
import {inspectTranscriptHead} from '../scripts/contract.mjs';

test('M0 Windows npm shim / POSIX fake process: probe unverified, failure preserves previous report',t=>{
  const {run,tmp}=isolated(t);
  const out=path.join(tmp,'previous.json');
  fs.writeFileSync(out,'old');
  const win=process.platform==='win32';
  const tool=path.join(tmp,win?'claude.cmd':'claude');
  const mock=path.join(tmp,'mock.cjs');
  fs.writeFileSync(mock,"if(!process.argv.includes('--tools') || process.argv[process.argv.indexOf('--tools')+1]!=='')process.exit(9); if(process.env.FAIL==='yes')process.exit(7);console.log('OK_PROBE')");
  fs.writeFileSync(tool,win?'@echo off\r\nnode "%~dp0\\mock.cjs" %*\r\n':'#!/bin/sh\nexec "'+process.execPath+'" "'+mock+'" "$@"\n',{mode:0o700});
  const env={PATH:win?tmp:tmp+':/usr/bin:/bin',FAIL:'no'};
  const probe=run('cli-brain',['probe','--cli','claude','--json'],'',env);
  assert.equal(probe.status,0,probe.stderr+probe.stdout);
  const receipt=JSON.parse(probe.stdout);
  assert.equal(receipt.resolvedFrom,tool);
  assert.equal(receipt.actualModel,null);
  assert.equal(receipt.probePassed,true);
  const fail=run('cli-brain',['audit','--output',out],'',{...env,FAIL:'yes'});
  assert.equal(fail.status,7,fail.stderr);
  assert.equal(fs.readFileSync(out,'utf8'),'old');
});
test('M0 junction / symlink outside authorized project',t=>{
  const {run,project,tmp}=isolated(t);
  const layout=path.join(project,'.agents','agy-studio');
  fs.mkdirSync(layout,{recursive:true});
  fs.writeFileSync(path.join(layout,'contract.json'),'{}');
  const sample=n=>path.join(root,'examples',n+'.json');
  assert.equal(run('team',['grant',project,sample('delegation'),'--confirmed']).status,0);
  const check=()=>JSON.parse(run('team',['plan',project,sample('team')]).stdout).authorization.decision;
  assert.equal(check(),'AUTO');
  fs.mkdirSync(path.join(project,'src'));
  const outside=path.join(tmp,'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside,path.join(project,'src','combat'),process.platform==='win32'?'junction':'dir');
  assert.equal(check(),'ASK');
});
test('M0 AGY and Claude hook shapes, synthetic parent and child markers',t=>{
  const {run,project,tmp}=isolated(t);
  for (const {input,decision} of fixture.hooks){
    const reply=JSON.parse(run('shell-guard',['--hook','pre-tool-use'],{cwd:project,...input}).stdout);
    assert.equal(reply.decision??reply.hookSpecificOutput.permissionDecision,decision);
  }
  for(const key of ['transcript','child']){
    const file=path.join(tmp,key);
    fs.writeFileSync(file,fixture[key]);
    const info=inspectTranscriptHead(file);
    assert.equal(info.sawUserInput,key==='transcript');
    assert.equal(info.sawAgentMessage,key==='child');
  }
});
test('M0 verdict pass, missing required, last round and self review',t=>{
  const {run,tmp}=isolated(t);
  const report=path.join(tmp,'report.json'),stage=path.join(tmp,'stage.json');
  fs.writeFileSync(stage,JSON.stringify(fixture.stage));
  function verdict(change){
    fs.writeFileSync(report,JSON.stringify({...fixture.report,...change}));
    return run('workflow',['verdict',report,stage]);
  }
  assert.equal(JSON.parse(verdict({}).stdout).verdict,'PASS');
  assert.equal(JSON.parse(verdict({checks:[]}).stdout).verdict,'FAIL');
  assert.equal(JSON.parse(verdict({checks:[],round:2}).stdout).next,'REASSESS_PREMISE');
  assert.equal(verdict({auditor:'dev'}).status,1);
});
