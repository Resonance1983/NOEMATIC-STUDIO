import {LIMIT,response,validate,requireThat,projectIdentity} from './protocol.mjs';
import {prepare,inspect,hookHealth} from '../adapters/preview.mjs';

export function doctor(root){
  let contract='missing';
  try{ if(inspect(root)) contract='valid' }
  catch{contract='invalid'}
  return {contract,hookManifest:hookHealth(),mode:'offline',execution:false,imports:false,background:false,
    transport:'inherited-stdio',persistence:process.platform==='win32'?'requires-private-directory':'unsupported',
    host:{hooks:'unverified',models:'unverified',usage:'unverified'}};
}

export async function handle(q){
  try{
    validate(q);
    const {root,projectId}=projectIdentity(process.cwd());
    requireThat(q.projectId===projectId,'POLICY_DENIED');
    if(q.method==='doctor'||q.method==='host.capabilities'){
      const data=doctor(root);
      return response(q,data,data.contract==='invalid'?'POLICY_DENIED':null);
    }
    let ctx={root};
    if(q.method==='task.plan'){
      try{ctx={root,...prepare(root,q.data)}}
      catch(e){requireThat(false,e.studioCode??(e.code==='INVALID_PROJECT_CONTRACT'?'POLICY_DENIED':'INVALID_INPUT'))}
    }
    const {store}=await import('./store.mjs');
    return response(q,await store(q,ctx),null,['OFFLINE_ONLY']);
  }catch(e){
    return response(q,null,e.studioCode??(e.errcode===5?'CONFLICT':'INTERNAL_ERROR'));
  }
}
export async function receive(stream){
  const chunks=[];
  let size=0;
  try{
    for await(const chunk of stream){
      size+=chunk.length;
      requireThat(size<=LIMIT);
      chunks.push(chunk);
    }
    return await handle(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));
  }catch{return response(null,null,'INVALID_INPUT')}
}
