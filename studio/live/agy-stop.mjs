import fs from 'node:fs';
import path from 'node:path';
import {call} from '../hub.mjs';
import {fileURLToPath} from 'node:url';
export function receive(root,m){
 if(m.hookEventName!=='Stop'||!m.cwd||fs.realpathSync.native(m.cwd)!==root||!m.conversationId||m.rootConversationId&&m.rootConversationId!==m.conversationId||m.continuationActive||m.fullyIdle===false)return;
 return call(root,'hub.turn',{conversation:m.conversationId,model:m.modelName,input:m.lastUserInput,ok:!m.error&&['NO_TOOL_CALL','TERMINAL_STEP_TYPE'].includes(m.terminationReason)});
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
 const root=fs.realpathSync.native(process.argv[2]);
 process.env.STUDIO_HOME=fs.realpathSync.native(process.argv[3]);
 const m=JSON.parse(fs.readFileSync(0,'utf8'));
 receive(root,m);
 }catch{}
 process.stdout.write('{}');
}