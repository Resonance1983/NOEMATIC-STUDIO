import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {legacy} from '../adapters/preview.mjs';
import {request} from '../core/client.mjs';
import {projectIdentity,requireThat,response,LIMIT} from '../core/protocol.mjs';

function main([name,dir,...args]){
  const aliases=new Map([['agy-studio','studio'],['agy-studio-init','init'],
    ['agy-studio-handoff','handoff'],['agy-studio-custom','custom']]);
  const entry=aliases.get(name?.replace(/^\//,''))??name;
  if(entry==='custom' && dir==='--status'){dir=process.cwd();args.unshift('--status')}
  requireThat(dir && !dir.startsWith('-'));
  const {root}=projectIdentity(dir);
  if(entry==='studio' && args.length===3 && args[1]==='--save-plan'){
    return main(['task.plan',root,args[2],args[0]]);
  }
  if(entry==='studio' && args.length===2 && args[0]==='--read-plan'){
    return main(['task.read',root,args[1]]);
  }
  if(['studio','init','handoff','custom'].includes(entry)){
    const flag={init:'--dry-run',handoff:'status',custom:'--status'}[entry];
    if(flag && args[0]===flag) args.shift();
    return legacy(entry,root,args);
  }
  if(entry==='doctor' || entry==='host.capabilities'){
    requireThat(!args.length);
    return request(root,entry,randomUUID());
  }
  const [id,file]=args;
  requireThat(id && /^[A-Za-z0-9_-]{1,80}$/.test(id));
  if(entry==='workflow.init'||entry==='workflow.status'){
    requireThat(args.length===1);
    return request(root,entry,entry==='workflow.init'?id:randomUUID(),entry==='workflow.init'?{}:{planId:id});
  }
  if(['usage.init','usage.stats'].includes(entry)){
    requireThat(args.length===1);
    return request(root,entry,id);
  }
  if(['task.plan','workflow.apply','usage.apply','usage.pull'].includes(entry)){
    requireThat(args.length===2 && file);
    const src=fs.readFileSync(file==='-'?0:file);
    requireThat(src.length<=LIMIT);
    return request(root,entry,id,JSON.parse(src.toString('utf8').replace(/^\uFEFF/,'')));
  }
  requireThat(args.length===1 && ['task.read','storage.backup'].includes(entry),'UNSUPPORTED');
  return request(root,entry,entry==='task.read'?randomUUID():id,entry==='task.read'?{planId:id}:{});
}

let result;
try{result=main(process.argv.slice(2))}
catch(e){result=response(null,null,e.studioCode??(e.code==='INVALID_PROJECT_CONTRACT'?'POLICY_DENIED':'INVALID_INPUT'))}
process.stdout.write(JSON.stringify(result,null,2)+'\n');
if(result.status==='ERROR'||result.ok===false) process.exitCode=2;
