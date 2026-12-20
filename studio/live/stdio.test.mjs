import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const lab=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-session-')));
const run=(file,args,input)=>{const r=spawnSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url)),...args],{encoding:'utf8',input,env:{...process.env,STUDIO_LAB:lab}});
 assert.equal(r.status,0,r.stderr);return r.stdout};
try{
 for(const cmd of ['init','session-fixture'])run('cli-brain.mjs',[cmd]);
 const messages=[['initialize',{protocolVersion:'2025-06-18'}],['tools/list'],...['studio_resume','studio_notes','approval.claim','note.save'].map(name=>['tools/call',{name}]),['tools/call',{name:'studio_notes',arguments:{project:'elsewhere'}}]];
 const data=messages.map(([method,params],id)=>JSON.stringify({jsonrpc:'2.0',id,method,params})).join('\n')+'\n';
 const rows=run('stdio.mjs',['project','private'].map(p=>path.join(lab,p)),data).trim().split('\n').map(line=>JSON.parse(line));
 assert.equal(rows[0].result.protocolVersion,'2025-06-18');
 assert.deepEqual(rows[1].result.tools.map(t=>t.name),['studio_resume','studio_notes']);
 assert.match(rows[2].result.content[0].text,/倒排索引/);
 assert.match(rows[3].result.content[0].text,/按天淘汰/);
 assert.deepEqual(rows.slice(4).map(x=>x.error.code),[-32602,-32602,-32602]);
 console.log('PASS scoped MCP reads, unknown methods and scope changes rejected');
}finally{
 assert(path.dirname(lab)===fs.realpathSync.native(os.tmpdir())&&fs.realpathSync.native(lab)===lab&&/^studio-session-[a-zA-Z0-9]{6}$/.test(path.basename(lab)));
 fs.rmSync(lab,{recursive:true});
}