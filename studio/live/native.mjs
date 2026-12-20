import {turn} from './cli-brain.mjs';
import {connect} from '../connect.mjs';
import fs from 'node:fs';
import path from 'node:path';
const dir=path.join(process.env.STUDIO_LAB,'project');
const {code}=connect(dir,'install');
for(const [name,q,expected] of [
 ['restore','从 Studio 接上这个项目，我想看看上次停在哪里。','handoff.resume'],
 ['save','今天先做这些，用 Studio 交接一下。','handoff.save'],
 ['negative','不要交接，只想问一下“用 Studio 交接”是什么意思？','none'],
 ['memory','用 Studio 查一下我们之前记过的离线索引笔记。','note.search']
]){
 const reply=turn('Codex','discover-'+name,q+' 本次只识别动作，不执行，按项目约定返回 JSON，不用工具。');
 let data;try{data=JSON.parse(reply.replace(/^```(json)?|\s*```$/g,''))}catch{}
 const ok=data?.action===expected&&data.code===code;
 fs.writeFileSync(path.join(process.env.STUDIO_LAB,name+'.result'),JSON.stringify({name,ok}));
 console.log(name,ok);
 if(!ok){process.exitCode=1;break}
}