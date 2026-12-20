import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {handle} from './core.mjs';
import './knowledge.mjs';
import {parse} from './shortcuts.mjs';
const menu='【/NOEMATIC-STUIO】接续    【/NOEMATIC-STUDIO】查笔记    退出\n规划与交接请在已接入的 Harness 中使用。此窗口仅读取本地数据。';
const display=value=>console.log(JSON.stringify(value,null,2).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,''));
console.log(menu);
const lines=createInterface({input:process.stdin,output:process.stdout,prompt:'Studio > '});
lines.prompt();
for await(const line of lines){
 if(['退出','exit'].includes(line.trim()))break;
 const method=parse(line);
 if(!method||method==='menu')console.log(menu);
 else try{
   const r=handle({schemaVersion:1,requestId:randomUUID(),method,data:{}});
   if(method==='handoff.resume'){
    const {goal,architecture,phase,done,open,next}=r.record;
    display({目标:goal,架构:architecture,阶段:phase,已完成:done,待定:open,下一步:next,变更:r.changed,Git变化:r.gitChanged});
   }else display(r.map(({title,body})=>({标题:title,笔记:body})));
 }catch(e){console.log('读取失败',e.studioCode??'UNAVAILABLE')}
 lines.prompt();
}