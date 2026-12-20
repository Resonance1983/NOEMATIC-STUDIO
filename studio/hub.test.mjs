import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {call,hosts} from './hub.mjs';
const live=process.argv[2]==='--isolated-live';
const lab=live?path.dirname(process.env.STUDIO_PROJECT):fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-test-')));
const root=path.join(lab,'project');
if(!live){fs.mkdirSync(root);process.env.STUDIO_HOME=path.join(lab,'private');call(root,'project.bind')}
const run=(method,data={})=>call(root,method,data);
const files={AGY:'.agents/mcp_config.json',Codex:'.codex/config.toml'};
const file=host=>path.join(root,files[host]);
const link=(host,on)=>run('hub.link',{host,on,feedback:true});
const view=()=>run('hub.view');
assert.deepEqual(view().integrations.map(x=>x.status),['ready','ready']);
for(const host of hosts){
 if(live){
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('desktop/hub-service.mjs',import.meta.url))],{input:JSON.stringify({method:'hub.link',data:{host,on:true,feedback:true}}),encoding:'utf8',timeout:40000});
  const j=JSON.parse(r.stdout);
  assert(!j.error,j.error);
  console.log(host,'connected, quota valid:',!!j.snapshot.integrations.find(x=>x.host===host).quota?.windows?.length);
 }else link(host,true);
 const raw=fs.readFileSync(file(host),'utf8');
 const {command,args}=host==='AGY'?JSON.parse(raw).mcpServers.studio:{command:JSON.parse(raw.split('\n')[1].slice(10)),args:JSON.parse(raw.split('\n')[2].slice(7))};
 const data={event:'sample',model:host==='AGY'?'gemini-sample':'gpt-sample',source:'反馈',items:[{dimension:'配色',value:'负向'},{dimension:'运动自然度',value:9}]};
 const msg={jsonrpc:'2.0',method:'tools/call',params:{name:'studio_capture',arguments:data}};
 const input=[1,2].map(id=>JSON.stringify({...msg,id})).join('\n')+'\n';
 const p=spawnSync(command,args,{input,encoding:'utf8',timeout:30000});
 assert.equal(p.status,0,p.stderr);
 assert.deepEqual(p.stdout.trim().split('\n').map(l=>JSON.parse(JSON.parse(l).result.content[0].text).count),[2,0]);
 console.log(host,'PASS structured ingestion, replay');
}
const rows=view().events;
assert.equal(rows.length,4);
run('hub.pause',{paused:true});
assert.throws(()=>run('hub.capture',{event:'blocked',model:'demo',source:'反馈',items:[],host:'AGY'}),/COLLECTION_DISABLED/);
run('hub.pause',{paused:false});
const e=rows[0];
run('hub.edit',{id:e.id,revision:1,value:7});
assert.throws(()=>run('hub.edit',{id:e.id,revision:1,value:5}),/STALE/);
run('hub.edit',{id:e.id,revision:2,value:null});
assert.equal(view().events.length,3);
if(!live){
 fs.appendFileSync(file('AGY'),' ');
 assert.throws(()=>link('AGY',false),/CONFIG_CHANGED/);
 fs.truncateSync(file('AGY'),fs.statSync(file('AGY')).size-1);
 link('AGY',false);assert(fs.existsSync(file('Codex')));
 assert(fs.existsSync(path.join(root,'.agents/skills/studio/SKILL.md')));
 link('Codex',false);assert(!fs.existsSync(path.join(root,'AGENTS.md')));
 fs.writeFileSync(file('AGY'),'existing');
 assert.throws(()=>link('AGY',true),/CONFIG_EXISTS/);
 assert.equal(fs.readFileSync(file('AGY'),'utf8'),'existing');
 assert(path.dirname(lab)===fs.realpathSync.native(os.tmpdir())&&fs.realpathSync.native(lab)===lab&&/^studio-test-[a-zA-Z0-9]{6}$/.test(path.basename(lab)));
 fs.rmSync(lab,{recursive:true});
}
console.log('PASS pause, revision and revoke',live?'live':'and disconnect/conflicts');