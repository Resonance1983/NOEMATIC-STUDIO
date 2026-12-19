// Offline, fresh and synthetic. Never look up the user's projects.
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
const lab=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-demo-')));
const cwd=path.join(lab,'docs');
fs.mkdirSync(cwd);
const plan=path.join(cwd,'plan.md');
fs.writeFileSync(plan,'# 仅本地搜索');
function call(method,data={}){
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('cli.mjs',import.meta.url))],
    {cwd,windowsHide:true,timeout:20000,env:{SystemRoot:process.env.SystemRoot,ProgramFiles:process.env.ProgramFiles,STUDIO_HOME:path.join(lab,'local'),USERPROFILE:lab,TEMP:lab,TMP:lab},
    input:JSON.stringify({schemaVersion:1,requestId:randomUUID(),method,data}),encoding:'utf8'});
  const result=JSON.parse(child.stdout);
  if(!result.ok)throw Error(method+' '+result.error);
  return result.data;
}
console.log('Studio · 本地合成演示。宿主由独立进程模拟，无网络和模型调用。');
call('project.bind');
const summary={goal:'离线文档搜索',architecture:'本地索引',reason:'文档不离机',phase:'L2',plan:'索引 → 查询 → 集成',task:'比较索引方案',done:'范围已定',open:'中文分词',pause:'待选型',next:'先验证离线分词',files:['plan.md']};
console.log('AGY 交接版本',call('handoff.save',{...summary,parent:0}).version);
fs.appendFileSync(plan,'\n更新：需要增量索引。');
const r=call('handoff.resume');
console.log('Codex 恢复（只读）',r.record.goal,r.record.reason,r.record.plan,'\n待定',r.record.open,'变动',r.changed,'继承权限',r.grants.length);
call('handoff.save',{...summary,parent:r.latest,architecture:'本地增量索引',done:'已确认支持增量更新'});
console.log('AGY 再次接手',call('handoff.resume').record.architecture);
const model={name:'Demo',host:'Codex',version:'1'},task='frontend';
call('reference.record',{model,task,value:2,date:'2026-01-02',source:'Arena-WebDev-Frontend',synthetic:true});
const compare=()=>call('model.compare',{models:[model],task})[0];
console.log('公开参考（模拟）第',compare().public.value,'名。尚无个人评分。');
for(const [i,stars] of [5,4,5].entries())call('feedback.record',{model,task,stars,outcome:'page'+i,revision:0});
console.log('个人均分',compare().personal.stars);
call('feedback.revoke',{model,task,outcome:'page2',revision:1});
console.log('撤回末次后',compare().personal.stars);
const proposal=call('team.plan',{intent:'analysis',task,budget:80,independent:true,
  candidates:[{...model,cost:50,available:true,authorized:true},{...model,name:'OverBudget',cost:100,available:true,authorized:true}],
  work:[{goal:'索引',files:['index.ts'],acceptance:'离线可查'},{goal:'查询',files:['query.ts'],acceptance:'匹配准确'}]});
console.log('协作建议',proposal.roles.join(' → '),'\n预算内候选',proposal.candidates.map(c=>c.name),'\n仅规划，已执行',proposal.executable);
console.log('演示结束。只写入了临时合成数据。');