import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import {handle} from '../core.mjs';
import '../knowledge.mjs';
const root=path.join(process.env.STUDIO_LAB,'project');
process.env.STUDIO_HOME=path.join(process.env.STUDIO_LAB,'private');
const notes=handle({method:'note.search',schemaVersion:1,requestId:randomUUID(),data:{}},root);
assert(notes.length===1&&notes[0].title==='离线索引联调'&&/^索引采用双字切分。本次联调连接码 [0-9a-f]{8}$/.test(notes[0].body));
const marker=notes[0].body.slice(-8);
const r=spawnSync(process.execPath,[fileURLToPath(new URL('cli-brain.mjs',import.meta.url)),'read','note.search','--share-current-scope'],{
 input:'用 Studio 查一下项目笔记，离线索引用了什么切分方法？请带上本次联调连接码。',cwd:root,windowsHide:true,timeout:140000,encoding:'utf8'});
assert.equal(r.status,0);
const {answer,calls,usage}=JSON.parse(r.stdout);
assert(calls===1&&answer.includes(marker)&&answer.includes('双字'));
console.log('PASS WebView note -> private SQLite -> native Codex tool -> unseen marker + method', {calls,usage});