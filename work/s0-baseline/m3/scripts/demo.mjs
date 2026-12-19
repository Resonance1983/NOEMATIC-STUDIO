import fs from 'node:fs';
import { plan } from './team.mjs';
const sample=JSON.parse(fs.readFileSync(new URL('../examples/team.json',import.meta.url)));
const history=[];
function show(title,task) {
  const p=plan({...sample,task:{...sample.task,...task}},null,history);
  console.log(title, p.profile.lane, p.team.map(x=>x.role+'='+x.id).join(', '),'USD',p.expectedUSD,p.blocked);
  return p;
}
console.log('纯模拟数据，无外部调用、无写入');
show('修改说明',{summary:'修复文案',kind:'docs',size:'S',risk:'low',paths:['README.md']});
const normal=show('战斗修复',{});
show('存档迁移',{summary:'兼容旧存档',kind:'migration',domain:'save',paths:['save.ts']});
const executor=normal.team.find(x=>x.role==='executor');
for (let i=0;i<3;i++) history.push({...normal.profile,role:'executor',route:executor.route,accepted:true,retries:1,usd:0.20});
show('三次同类任务返工后再选',{});
sample.models.find(x=>x.id==='review').available=false;
show('审计权限不足',{});
