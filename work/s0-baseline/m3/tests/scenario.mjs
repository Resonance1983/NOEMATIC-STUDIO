import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync,spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {isolated,root,fixture} from './offline.mjs';
import {workflow} from '../core/workflow.mjs';
import {contentHash,projectIdentity} from '../core/protocol.mjs';
import {signedBytes} from '../core/policy.mjs';

export function make(t,opts={}){
  let db;
  t.after(()=>db?.close());
  const {project,env,run,tmp}=isolated(t);
  const git=(...args)=>execFileSync('git',args,{cwd:project,env,windowsHide:true});
  git('init','-q');
  const folder=path.join(project,'.agents','agy-studio');
  const contract=path.join(folder,'contract.json');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(contract,JSON.stringify(opts.contract??{}));
  const sample=JSON.parse(fs.readFileSync(path.join(root,'examples','team.json')));
  if(opts.task)Object.assign(sample.task,opts.task);
  if(opts.green)Object.assign(sample.task,{risk:'low',size:'S'});
  if(opts.tester){
    sample.task.extraTests=true;
    sample.models[1].roles.push('tester');
  }
  const file=path.join(project,...sample.task.paths[0].split('/'));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'user edit\n');
  git('add','--',sample.task.paths[0]);
  fs.appendFileSync(file,'unstaged\n');
  const cli=(method,id,body,code=0)=>{
    const r=run('studio',[method,project,id,...(body?['-']:[])],body??'');
    assert.equal(r.status,code,r.stdout+r.stderr);
    return JSON.parse(r.stdout);
  };
  const plan=cli('task.plan','one',sample).data;
  const instance=cli('workflow.init','setup').data.instance;
  const keys=[],signers={};
  for(const role of ['owner','executor','tester','auditor']){
    const pair=generateKeyPairSync('ed25519');
    const publicKey=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
    signers[role]={key:pair.privateKey,id:contentHash(publicKey)};
    keys.push({role,publicKey,readOnly:role==='auditor'&&!opts.noSandbox});
  }
  const trust={keys};
  const authority=path.join(env.STUDIO_HOME,'authority.json');
  assert.equal(cli('workflow.status','one',null,2).error.code,'AUTH_REQUIRED');
  fs.writeFileSync(authority,JSON.stringify(trust));
  const projectId=projectIdentity(project).projectId;
  db=new DatabaseSync(path.join(env.STUDIO_HOME,'studio.sqlite'));
  function tx(q){
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=workflow(db,q,project,trust);
      db.exec('COMMIT');
      return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const status=(planId='one')=>tx({projectId,method:'workflow.status',data:{planId}});
  const grant={operation:'manual-local',expires:Date.now()+600000,account:'offline',egress:false,
    risk:'medium',kinds:[sample.task.kind],paths:opts.task?sample.task.paths:['src/combat'],pool:plan.team.map(m=>m.role+':'+m.route),
    stageTokens:200000,taskTokens:200000,totalTokens:200000};
  const open={intent:'implement',executor:signers.executor.id,auditor:signers.auditor.id,
    tester:opts.tester?signers.tester.id:null,acceptance:{...fixture.stage,id:'one'},limit:200000,expires:Date.now()+600000};
  function build(action,role='owner',extra={},planId='one',snap=status(planId)){
    const {stage,context,policyVersion}=snap;
    const data={actor:signers[role].id,planId,action,context,version:stage.version,policyVersion,until:Date.now()+120000,
      ...(stage.run?{run:stage.run,fence:stage.fence}:{}),...extra};
    const q={projectId,requestId:randomUUID(),method:'workflow.apply',data};
    data.signature=sign(null,signedBytes(q,instance),signers[role].key).toString('base64');
    return q;
  }
  const go=(...args)=>tx(build(...args));
  const ready=()=>{
    go('grant','owner',{grant});go('open','owner',open);
    assert.equal(go('decide').phase,'READY');
  };
  const review=(checks=fixture.report.checks,findings=[])=>go('audit','auditor',{auditRun:status().stage.auditRun,checks,findings});
  return {run,signers,instance,projectId,tmp,db,git,project,cli,env,plan,contract,file,go,tx,build,ready,status,review,open,grant,sample,trust,authority};
}

