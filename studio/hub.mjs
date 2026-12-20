import path from 'node:path';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {handle,register,check,fields,token} from './core.mjs';
import {connect} from './connect.mjs';
import {knowledge} from './knowledge.mjs';
import {routes} from './consent.mjs';
export const hosts=Object.keys(routes);
import {turn} from './implicit.mjs';
register('hub.turn',true,turn);
export const domains={'对话反馈':['整体方向','细节完善','修改意图','人物风格'],'视觉设计':['界面审美','配色','排版'],'动效':['过渡节奏','运动自然度'],'交互':['易用性','操作直觉'],'文案':['风格','自然度'],'架构规划':['模块边界','技术选型'],'工程':['代码质量','调试','首次修复'],'协作':['指令遵循','交接完整性']};
export const dimensions=Object.values(domains).flat();
export const call=(root,method,data={})=>handle({schemaVersion:1,requestId:randomUUID(),method,data},root);
const hash=x=>createHash('sha256').update(x).digest('hex');
const models=hosts.map(host=>({host,name:routes[host],version:routes[host]}));
function hub(s){return s.hub??={links:{},paused:false,owned:false,events:[],quotas:{}}}
function valid(host){check(hosts.includes(host),'HOST')}
function config(root,host){
 valid(host);
 const dir=path.join(root,host==='AGY'?'.agents':'.codex');
 const file=path.join(dir,host==='AGY'?'mcp_config.json':'config.toml');
 const command=process.execPath,args=[fileURLToPath(new URL('live/stdio.mjs',import.meta.url)),root,fs.realpathSync.native(process.env.STUDIO_HOME),host];
 const body=host==='AGY'?JSON.stringify({mcpServers:{studio:{command,args}}},null,2)+'\n':
 '[mcp_servers.studio]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args)+'\n';
 const d=fs.lstatSync(dir,{throwIfNoEntry:false});
 check(!d||d.isDirectory()&&!d.isSymbolicLink(),'UNSAFE_PATH');
 const f=fs.lstatSync(file,{throwIfNoEntry:false});
 check(!f||f.isFile()&&!f.isSymbolicLink()&&f.nlink===1,'UNSAFE_PATH');
 return {file,dir,body,exists:!!f,match:!!f&&f.size===Buffer.byteLength(body)&&fs.readFileSync(file,'utf8')===body};
}
export function hookConfig(root,legacy=false){
 const args=[process.execPath,fileURLToPath(new URL('live/agy-stop.mjs',import.meta.url)),root,fs.realpathSync.native(process.env.STUDIO_HOME)];
 const command=args.map(p=>{
 check(!/[^a-zA-Z0-9_ .:\\/\u4e00-\u9fff-]/.test(p),'UNSAFE_COMMAND_PATH');
 const v=p.replaceAll('\\','/');
 return v.includes(' ')?'"'+v+'"':v;
 }).join(' ');
 const handler={type:'command',command,timeout:10};
 return JSON.stringify({'studio-local':{Stop:legacy?[{hooks:[handler]}]:[handler]}},null,2)+'\n';
}
function setHook(root,h,on){
 const link=h.links.AGY;
 check(link&&!!link.implicit!==on,'INVALID_STATE');
 const c=config(root,'AGY');
 check(!on||c.match,'CONFIG_CHANGED');
 const f=path.join(c.dir,'hooks.json'),body=hookConfig(root);
 if(on){
  check(!fs.lstatSync(f,{throwIfNoEntry:false}),'HOOK_EXISTS');
  fs.writeFileSync(f,body,{flag:'wx'});
 }else{
  const st=fs.lstatSync(f,{throwIfNoEntry:false});
  if(st){check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<32768&&[body,hookConfig(root,true)].includes(fs.readFileSync(f,'utf8')),'HOOK_CHANGED');fs.unlinkSync(f)}
 }
 link.implicit=on;h.turns={};
}
register('hub.hook',true,(s,d,root)=>{
 fields(d,['on']);check(typeof d.on==='boolean');
 setHook(root,hub(s),d.on);return {ok:true};
});
register('hub.view',false,(s,d,root)=>{
 fields(d,[]);
 const h=hub(s),base=knowledge(s,models);
 const integrations=hosts.map(host=>{
  const link=h.links[host],installed=!!process.env['STUDIO_'+host.toUpperCase()]&&fs.existsSync(process.env['STUDIO_'+host.toUpperCase()]);
  const result={host,installed,linked:!!link,seen:host==='AGY'&&Object.keys(h.turns??{}).length>0,implicit:link?.implicit,feedback:link?.feedback,quota:h.quotas[host]};
  try{
   const c=config(root,host);
   return {...result,status:link?(c.match&&connect(root,'status').shortcuts?'connected':'changed'):c.exists?'conflict':'ready'};
  }catch{return {...result,status:'conflict'}}
 });
 return {...base,root,domains,integrations,paused:h.paused,events:h.events.filter(x=>!x.revoked),usage:[...base.usage,...(s.requests??[]).filter(x=>Number.isSafeInteger(x.spent)).map(x=>({host:x.host,tokens:x.spent,at:x.started,label:'已结算协作'}))]};
});
register('hub.access',false,(s,d)=>{
 valid(d.host);const h=hub(s),link=h.links[d.host];
 return {linked:!!link,collect:!!link?.feedback&&!h.paused};
});
register('hub.link',true,(s,d,root)=>{
 fields(d,['host','on','feedback']);const {host,on,feedback}=d;valid(host);
 check(typeof on==='boolean'&&typeof feedback==='boolean');
 const h=hub(s),c=config(root,host);
 if(on){
  check(!h.links[host]&&!c.exists,'CONFIG_EXISTS');
  const was=connect(root,'status');
  if(!was.installed)h.owned=true;
  if(!fs.existsSync(c.dir))fs.mkdirSync(c.dir);
  fs.writeFileSync(c.file,c.body,{flag:'wx'});
  try{connect(root,'install')}catch(e){fs.unlinkSync(c.file);throw e}
  h.links[host]={feedback};
 }else{
  check(h.links[host]&&c.match,'CONFIG_CHANGED');
  if(host==='AGY'&&h.links.AGY.implicit)setHook(root,h,false);
  if(h.owned&&Object.keys(h.links).length===1){connect(root,'remove');h.owned=false}
  fs.unlinkSync(c.file);delete h.links[host];delete h.quotas[host];
 }
 return {on};
});
register('hub.pause',true,(s,d)=>{fields(d,['paused']);check(typeof d.paused==='boolean');hub(s).paused=d.paused;hub(s).turns={};return {ok:true}});
register('hub.quota',true,(s,d)=>{
 valid(d.host);const h=hub(s);check(h.links[d.host],'DISCONNECTED');
 const old=h.quotas[d.host];
 h.quotas[d.host]=d.snapshot??{...old,stale:true};
 return {ok:true};
});
register('hub.capture',true,(s,d)=>{
 fields(d,['host','event','model','source','items']);valid(d.host);token(d.event);token(d.model);
 const h=hub(s);check(!h.paused&&h.links[d.host]?.feedback,'COLLECTION_DISABLED');
 check(['反馈','审查','测试'].includes(d.source)&&Array.isArray(d.items)&&d.items.length>0&&d.items.length<=12);
 let count=0;
 for(const i of d.items){
  fields(i,['dimension','value']);
  check(dimensions.includes(i.dimension)&&(['正向','负向'].includes(i.value)||Number.isFinite(i.value)&&i.value>=0&&i.value<=10),'INVALID_EVIDENCE');
  const id=hash(JSON.stringify([s.key,d.host,d.model,d.source,d.event,i.dimension]));
  if(h.events.some(x=>x.id===id))continue;
  h.events.unshift({id,host:d.host,model:d.model,source:d.source,...i,at:Date.now(),revision:1});count++;
 }
 return {count};
});
register('hub.edit',true,(s,d)=>{
 fields(d,['id','revision','value']);const row=hub(s).events.find(x=>x.id===d.id);
 check(row&&!row.revoked&&row.revision===d.revision,'STALE');
 if(d.value===null)row.revoked=true;
 else{check(Number.isFinite(d.value)&&d.value>=0&&d.value<=10);row.value=d.value}
 row.revision++;return {ok:true};
});