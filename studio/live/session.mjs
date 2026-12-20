import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

export function config(root,home,withEvents=false){
 const quote=p=>JSON.stringify(fs.realpathSync.native(p).replaceAll('\\','/'));
 const params=[fileURLToPath(new URL('stdio.mjs',import.meta.url)),root,home].map(quote);
 if(withEvents)params.push(JSON.stringify('Codex'));
 return ['-c','mcp_servers.studio={command='+quote(process.execPath)+',args=['+params.join(',')+'],required=true}'];
}
export function session({codex,model,root,home,question,withEvents=false}){
 const args=[...(question?['exec','--json','--ephemeral','--skip-git-repo-check']:[]),'--model',model,...(question?['--ignore-user-config']:[]),'--sandbox','read-only',
 '-c','model_reasoning_effort="low"','-c','features.multi_agent=false','-c','features.shell_tool=false',...config(root,home,withEvents)];
 if(!question){
  const r=spawnSync(codex,args,{cwd:root,stdio:'inherit'});
  process.exitCode=r.status??1;return;
 }
 const r=spawnSync(codex,[...args,'-'],{cwd:root,input:question,encoding:'utf8',windowsHide:true,timeout:150000,maxBuffer:4000000});
 const rows=r.stdout.trim().split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
 const items=rows.filter(x=>x.type==='item.completed').map(x=>x.item);
 const calls=items.filter(x=>x.type==='mcp_tool_call');
 const done=rows.find(x=>x.type==='turn.completed');
 console.log({exit:r.status,events:rows.map(x=>x.item?.type??x.type),calls:calls.map(x=>[x.server,x.tool,x.status]),usage:done?.usage});
 if(r.status!==0||!done)console.log('Codex turn failed',r.error?.code);
 assert(r.status===0&&done);
 for(const t of items.filter(x=>x.type==='tool_call'))assert.equal(t.tool,'exec');
 assert(items.every(x=>['agent_message','reasoning','mcp_tool_call','tool_call'].includes(x.type)));
 assert(calls.every(x=>x.server==='studio'&&x.status==='completed'));
 return {tools:calls.map(x=>x.tool),answer:items.filter(x=>x.type==='agent_message').at(-1)?.text??''};
}