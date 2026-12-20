import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {parse,names} from './shortcuts.mjs';
import {connect} from './connect.mjs';
for(const name of names){
 for(const cmd of ['【/'+name.toUpperCase()+'】','/'+name+' ']){
  assert.equal(parse(cmd),'menu');
  assert.equal(parse(cmd+'接续'),'handoff.resume');
  assert.equal(parse(cmd+'查笔记'),'note.search');
  for(const text of ['委派','不要接续','交接','执行命令','接续吗？'])assert.equal(parse(cmd+text),'menu');
 }
}
for(const text of ['比如【/NOEMATIC-STUIO】','/noematic-studio-other','/noematic-studio接续','/noematic-stuio 接续\n查笔记'])assert.equal(parse(text),null);
const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'studio-alias-')));
const file=path.join(dir,'.agents','skills',names[0],'SKILL.md');
try{
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,'user');
 assert.throws(()=>connect(dir,'install'),/existing shortcut/);
 assert.equal(fs.readFileSync(file,'utf8'),'user');
 fs.unlinkSync(file);
 assert(connect(dir,'install').shortcuts);
 const original=fs.readFileSync(file);
 fs.appendFileSync(file,'change');
 assert.throws(()=>connect(dir,'remove'),/edited shortcut/);
 fs.writeFileSync(file,original);
 connect(dir,'remove');
 assert(!fs.existsSync(file));
 console.log('PASS aliases, exact matching, negative cases, conflict and removal');
}finally{
 assert(path.dirname(dir)===fs.realpathSync.native(os.tmpdir())&&fs.realpathSync.native(dir)===dir&&/^studio-alias-[a-zA-Z0-9]{6}$/.test(path.basename(dir)));
 fs.rmSync(dir,{recursive:true});
}