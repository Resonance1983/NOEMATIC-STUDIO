import {randomUUID} from 'node:crypto';
import {handle} from './core.mjs';
try{
 const r=handle({schemaVersion:1,requestId:randomUUID(),method:'handoff.resume',data:{}});
 console.log(JSON.stringify(r));
}catch(e){console.log(JSON.stringify({error:e.studioCode??'UNAVAILABLE'}));process.exitCode=1;}