import fs from 'node:fs';
import {call,hosts} from '../hub.mjs';
import {check} from '../core.mjs';
import {agy,codex} from '../live/account-cli-brain.mjs';

async function quota(host){
 const at=Date.now();
 try{
 let data;
 if(host==='AGY'){
  const r=agy(['usage','--json']);
  check(r.status===0);
  const j=JSON.parse(r.stdout);
  check(j.num_turns===0&&j.command.data.groups.length);
  data={mode:'订阅配额',windows:j.command.data.groups.flatMap(g=>g.buckets.filter(b=>Number.isFinite(b.remaining_fraction)).map(b=>({
   label:String(g.name+' · '+b.window).slice(0,90),left:b.remaining_fraction*100,reset:Date.parse(b.reset_time)
  })))};
 }else data=await codex();
 check(data?.windows.length||data?.mode==='API');
 check(data.windows.every(w=>w.left>=0&&w.left<=100));
 return {...data,at};
 }catch{return null}
}
try{
 const root=process.env.STUDIO_PROJECT;
 check(root&&process.env.STUDIO_HOME,'NO_PROJECT');
 const {method,data}=JSON.parse(fs.readFileSync(0,'utf8'));
 check(['desktop.snapshot','hub.link','hub.hook','hub.refresh','hub.pause','hub.edit'].includes(method),'NOT_ALLOWED');
 if(method==='hub.link'){
  check(hosts.includes(data.host));
  if(data.on)check(fs.existsSync(process.env['STUDIO_'+data.host.toUpperCase()]),'MISSING_CLI');
 }
 if(!['desktop.snapshot','hub.refresh'].includes(method))call(root,method,data);
 let snapshot=call(root,'hub.view');
 if(method==='hub.refresh'||method==='hub.link'&&data.on){
  const targets=snapshot.integrations.filter(x=>x.status==='connected'&&(method==='hub.refresh'||x.host===data.host));
  for(const {host} of targets){
   const value=await quota(host);
   call(root,'hub.quota',{host,snapshot:value});
  }
  if(targets.length)snapshot=call(root,'hub.view');
 }
 console.log(JSON.stringify({snapshot}));
}catch(e){console.log(JSON.stringify({error:e.studioCode??'SERVICE_ERROR'}))}