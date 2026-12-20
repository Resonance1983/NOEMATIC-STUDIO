import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {turn} from './cli-brain.mjs';
const lab=process.env.STUDIO_LAB;
const folder=path.join(lab,'project','.agents','skills','studio');
const id=randomBytes(8).toString('hex');
fs.mkdirSync(folder,{recursive:true});
const source=fs.readFileSync('studio/skill/SKILL.md','utf8').replace('description: ','description: 本次本地连接码 '+id+'。');
fs.writeFileSync(path.join(folder,'SKILL.md'),source,{flag:'wx'});
for(const host of ['AGY','Codex']){
 try{
 const reply=turn(host,'discover','用 Studio 检查连接：仅根据已自动加载的技能列表，返回 studio 技能描述中的本次本地连接码。如果没有输出 MISSING。不要调用任何工具、读取文件或猜测。');
 const found=reply.includes(id);
 fs.writeFileSync(path.join(lab,host+'-found.json'),JSON.stringify({found}));
 console.log(host,'automatic description discovery',found);
 }catch{console.log(host,'unverified')}
}