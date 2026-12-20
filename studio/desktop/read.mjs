import {meter} from './meter.mjs';
// Fixed local fixture, no generic IPC path, command or network access.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {handle} from '../core.mjs';
import '../collaboration.mjs';
const lab=process.cwd(),root=path.join(lab,'project');
process.env.STUDIO_HOME=path.join(lab,'private');
const query=(method,data={})=>handle({schemaVersion:1,requestId:randomUUID(),method,data},root);
const latest=query('handoff.resume');
const previous=query('handoff.resume',{version:latest.latest-1});
const {run}=JSON.parse(fs.readFileSync(path.join(lab,'pending.json'),'utf8'));
const status=query('delegation.status',{run});
const project=r=>{const {goal,architecture,reason,phase,plan,task,done,open,pause,next,version,at}=r.record;
 return {goal,architecture,reason,phase,plan,task,done,open,pause,next,version,at,changed:r.changed};};
console.log(JSON.stringify({latest:project(latest),previous:project(previous),status,rows:meter(lab)}));