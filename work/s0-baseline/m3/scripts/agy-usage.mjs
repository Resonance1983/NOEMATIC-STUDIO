// Optional one-shot adapter. Register only in a separately approved host.
// The host runs it asynchronously. No resident worker or automatic discovery.
import {request} from '../core/client.mjs';
import {randomUUID} from 'node:crypto';
import {LIMIT,requireThat as check} from '../core/protocol.mjs';
try{
  const [sourceId,trigger]=process.argv.slice(2);
  check(['SessionStart','PostInvocation'].includes(trigger));
  const parts=[];
  let size=0;
  for await(const part of process.stdin){
    size+=part.length;
    check(size<=LIMIT);
    parts.push(part);
  }
  const {transcriptPath:file}=JSON.parse(Buffer.concat(parts).toString('utf8'));
  for(let i=0;i<4;i++){
    const reply=request(process.cwd(),'usage.pull',randomUUID(),{sourceId,trigger,file});
    check(reply.status==='OK');
    if(!reply.data.more)break;
  }
}catch{process.exitCode=2}
