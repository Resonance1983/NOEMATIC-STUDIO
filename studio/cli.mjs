import './consent.mjs';
import './collaboration.mjs';
import './knowledge.mjs';
import {handle,check} from './core.mjs';
import {LIMIT} from '../work/s0-baseline/m3/core/protocol.mjs';
try{
  let n=0;const chunks=[];
  for await(const b of process.stdin){check((n+=b.length)<=LIMIT);chunks.push(b);}
  const q=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks)));
  console.log(JSON.stringify({ok:true,data:handle(q)}));
}catch(e){
  console.log(JSON.stringify({ok:false,error:e.studioCode??(e.errcode===5?'BUSY':'INVALID_REQUEST')}));
  process.exitCode=1;
}