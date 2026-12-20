import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {call} from '../hub.mjs';

function canonical(p){
 if(typeof p!=='string'||!p)return;
 try{return fs.realpathSync.native(/^file:/i.test(p)?fileURLToPath(p):p)}catch{return}
}
export function receive(root,m){
 const cwd=canonical(m.cwd);
 const workspaces=Array.isArray(m.workspacePaths)?m.workspacePaths.map(canonical):[];
 if((cwd&&cwd!==root)||(!cwd&&!(workspaces.length===1&&workspaces[0]===root))||
    workspaces.some(w=>w!==root))return {status:'other-workspace'};
 if(!m.conversationId||m.rootConversationId&&m.rootConversationId!==m.conversationId)return {status:'other-conversation'};
 if(m.hookEventName!=='Stop')return {status:'observed'};
 if(m.continuationActive||m.fullyIdle===false)return {status:'intermediate'};
 if(typeof m.lastUserInput!=='string'||typeof m.modelName!=='string')return {status:'missing-fields'};
 const model=m.modelName.trim().replace(/[\s()/:]+/g,'-').replace(/-+$/,'');
 const ok=!m.error&&['NO_TOOL_CALL','TERMINAL_STEP_TYPE'].includes(m.terminationReason);
 const result=call(root,'hub.turn',{conversation:m.conversationId,model,input:m.lastUserInput,ok});
 return {status:ok?'completed':'interrupted',count:result.count};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 let status='invalid',count;
 try{
  const root=fs.realpathSync.native(process.argv[2]);
  process.env.STUDIO_HOME=fs.realpathSync.native(process.argv[3]);
  const m=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  ({status,count}=receive(root,m));
 }catch(e){
  status=['PRIVATE_DIRECTORY_REQUIRED','UNSAFE_PATH','UNBOUND','BINDING_CHANGED','COLLECTION_DISABLED','INVALID','LIMIT'].includes(e.studioCode)?e.studioCode:e instanceof SyntaxError?'invalid-json':'failed';
 }
 if(process.argv[4]==='--diagnose'){
  try{fs.appendFileSync(new URL('../../hook-status.jsonl',import.meta.url),JSON.stringify({status,count})+'\n')}catch{}
 }
 process.stdout.write('{}');
}