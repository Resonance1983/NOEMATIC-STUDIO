import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {LIMIT,requireThat,projectIdentity,response} from './protocol.mjs';
import {doctor} from './service.mjs';

const entry=fileURLToPath(new URL('./main.mjs',import.meta.url));
export function request(dir,method,requestId,data={},invoke=spawnSync){
  const {root,projectId}=projectIdentity(dir);
  const q={schemaVersion:1,caller:'studio-cli',projectId,requestId,method,data};
  const input=JSON.stringify(q);
  requireThat(Buffer.byteLength(input)<=LIMIT);
  const env={};
  for(const k of ['PATH','SystemRoot','ProgramFiles','HOME','USERPROFILE','TEMP','TMP','STUDIO_HOME']){
    if(process.env[k]) env[k]=process.env[k];
  }
  const r=invoke(process.execPath,[entry],{cwd:root,env,input,windowsHide:true,
    encoding:'utf8',timeout:25000,maxBuffer:2*1024*1024});
  if(r.status===0){
    try{
      const reply=JSON.parse(r.stdout);
      if(reply.requestId===requestId && reply.schemaVersion===1 && reply.traceId &&
        ['OK','ERROR'].includes(reply.status)) return reply;
    }catch{/* No automatic retry, even if the write may have completed. */}
  }
  if(method==='doctor'){
    const info=doctor(root);
    return response(q,info,info.contract==='invalid'?'POLICY_DENIED':null,['CORE_UNAVAILABLE']);
  }
  return response(q,null,'CORE_UNAVAILABLE');
}
