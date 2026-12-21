import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {assertLocalPath,check,resolveHome,sha} from './db.mjs';

const skill=fs.readFileSync(new URL('./skill/SKILL.md',import.meta.url),'utf8');
const serverKey='noematic_studio';
const validHosts=['antigravity','codex','claude'];
function read(file) {
  assertLocalPath(file,{missing:true});
  const st=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!st) return null;
  check(st.isFile()&&st.nlink===1&&st.size<=2*1024*1024,'UNSAFE_PATH');
  return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
}
function hash(value) {return value===null?null:sha(value);}
function configError() {check(false,'CONFIG_CONFLICT');}
// Parse TOML keys, tables and values with source spans. Only the managed spans
// are rewritten. Unsupported or ambiguous syntax fails closed.
function tomlTables(text) {
  let cursor=0;
  const sections=new Map();
  const arrays=new Set();
  const horizontal=()=>{while(text[cursor]===' '||text[cursor]==='\t'||text[cursor]==='\r') cursor++;};
  const whitespace=()=>{
    while(cursor<text.length) {
      horizontal();
      if(text[cursor]==='#') while(cursor<text.length&&text[cursor]!=='\n') cursor++;
      if(text[cursor]==='\n') cursor++;
      else break;
    }
  };
  const expect=char=>{if(text[cursor]!==char) configError();cursor++;};
  function string() {
    const quote=text[cursor++];
    const triple=text.slice(cursor,cursor+2)===quote.repeat(2);
    if(triple) cursor+=2;
    let result='';
    if(triple&&text[cursor]==='\n') cursor++;
    while(cursor<text.length) {
      if(text[cursor]===quote&&(!triple||text.slice(cursor,cursor+3)===quote.repeat(3))) {
        cursor+=triple?3:1;
        return result;
      }
      const char=text[cursor++];
      if(!triple&&(char==='\n'||char==='\r')) configError();
      if(char==='\\'&&quote==='"') {
        const escape=text[cursor++];
        const simple={b:'\b',t:'\t',n:'\n',f:'\f',r:'\r','"':'"','\\':'\\'};
        if(Object.hasOwn(simple,escape)) result+=simple[escape];
        else if(escape==='u'||escape==='U') {
          const size=escape==='u'?4:8,hex=text.slice(cursor,cursor+size);
          if(hex.length!==size||!/^[0-9a-f]+$/i.test(hex)) configError();
          const point=parseInt(hex,16);
          if(point>0x10ffff||(point>=0xd800&&point<=0xdfff)) configError();
          result+=String.fromCodePoint(point);cursor+=size;
        } else if(triple&&(escape==='\n'||escape==='\r')) whitespace();
        else configError();
      } else result+=char;
    }
    configError();
  }
  function key() {
    horizontal();
    const parts=[];
    while(true) {
      const char=text[cursor];
      if(char==='"'||char==="'") parts.push(string());
      else {
        const start=cursor;
        while(cursor<text.length&&/[A-Za-z0-9_-]/.test(text[cursor])) cursor++;
        if(cursor===start) configError();
        parts.push(text.slice(start,cursor));
      }
      horizontal();
      if(text[cursor]!=='.') return parts.join('\0');
      cursor++;horizontal();
    }
  }
  function value(depth=0) {
    if(depth>32) configError();
    horizontal();
    const char=text[cursor];
    if(char==='"'||char==="'") return string();
    if(char==='[') {
      cursor++;whitespace();
      const items=[];
      while(text[cursor]!==']') {
        items.push(value(depth+1));whitespace();
        if(text[cursor]===']') break;
        expect(',');whitespace();
      }
      cursor++;return items;
    }
    if(char==='{') {
      cursor++;horizontal();
      const table=Object.create(null);
      while(text[cursor]!=='}') {
        const name=key();expect('=');
        if(Object.hasOwn(table,name)) configError();
        table[name]=value(depth+1);horizontal();
        if(text[cursor]==='}') break;
        expect(',');horizontal();
        if(text[cursor]==='}') configError();
      }
      cursor++;return table;
    }
    const start=cursor;
    while(cursor<text.length&&!/[\s,#\]}]/.test(text[cursor])) cursor++;
    const literal=text.slice(start,cursor);
    if(literal==='true'||literal==='false') return literal==='true';
    if(/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(literal)) return Number(literal.replaceAll('_',''));
    if(/^(?:0x[\da-fA-F](?:_?[\da-fA-F])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*)$/.test(literal)) return Number(literal.replaceAll('_',''));
    if(/^[+-]?(?:inf|nan)$/.test(literal)||/^\d{4}-\d{2}-\d{2}(?:[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(literal)||/^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(literal)) return literal;
    configError();
  }
  function finishLine() {
    horizontal();
    if(text[cursor]==='#') while(cursor<text.length&&text[cursor]!=='\n') cursor++;
    if(cursor<text.length) expect('\n');
  }
  let section={name:'',header:null,keys:new Map(),spans:[]};
  sections.set('',section);
  while(cursor<text.length) {
    const start=cursor;
    horizontal();
    if(text[cursor]==='#'||text[cursor]==='\n'||cursor===text.length) {finishLine();continue;}
    if(text[cursor]==='[') {
      cursor++;
      const array=text[cursor]==='[';
      if(array) cursor++;
      const name=key();expect(']');if(array) expect(']');finishLine();
      const managed=name==='mcp_servers'||name==='mcp_servers\0'+serverKey||name.startsWith('mcp_servers\0'+serverKey+'\0');
      if(array&&managed) configError();
      const arrayChild=[...arrays].some(parent=>name.startsWith(parent+'\0'));
      if(array) {
        if(sections.has(name)&&!arrays.has(name)) configError();
        arrays.add(name);
      } else if(arrays.has(name)||(!arrayChild&&sections.has(name))) configError();
      section={name,header:[start,cursor],keys:new Map(),spans:[]};
      sections.set(name,section);
    } else {
      const name=key();expect('=');
      if(section.keys.has(name)) configError();
      section.keys.set(name,value());finishLine();
      section.spans.push([start,cursor]);
    }
  }
  return sections;
}
function configChange(host,original,server,remove) {
  const text=original??'';
  if(host==='codex') {
    const sections=tomlTables(text);
    const table='mcp_servers\0'+serverKey;
    const existing=sections.get(table);
    if([...sections.get('').keys.keys()].some(key=>key==='mcp_servers'||key.startsWith(table+'\0')||key===table)||
      [...sections.keys()].some(key=>key.startsWith(table+'\0'))||
      [...(sections.get('mcp_servers')?.keys.keys()??[])].some(key=>key===serverKey||key.startsWith(serverKey+'\0'))) configError();
    const block='[mcp_servers.'+serverKey+']\ncommand = '+JSON.stringify(server.command)+'\nargs = '+JSON.stringify(server.args)+'\n';
    if(existing) {
      if(existing.keys.size!==2||existing.keys.get('command')!==server.command||JSON.stringify(existing.keys.get('args'))!==JSON.stringify(server.args)) configError();
      if(!remove) return text;
      // Remove exactly the managed heading and its assignments, preserving comments.
      let result=text;
      for(const [start,end] of [existing.header,...existing.spans].reverse()) result=result.slice(0,start)+result.slice(end);
      return result;
    }
    if(remove) return original;
    return text+(text&&!text.endsWith('\n')?'\n':'')+block;
  }
  let config;
  try {config=original===null?{}:JSON.parse(text);}
  catch {configError();}
  if(!config||typeof config!=='object'||Array.isArray(config)) configError();
  const servers=Object.hasOwn(config,'mcpServers')?config.mcpServers:{};
  if(!servers||typeof servers!=='object'||Array.isArray(servers)) configError();
  const present=Object.hasOwn(servers,serverKey);
  const existing=servers[serverKey];
  if(present&&(!existing||typeof existing!=='object'||Array.isArray(existing)||Object.keys(existing).length!==2||existing.command!==server.command||JSON.stringify(existing.args)!==JSON.stringify(server.args))) configError();
  if(remove) {
    if(!present) return original;
    delete servers[serverKey];
  } else {
    if(present) return original;
    servers[serverKey]=server;
  }
  config.mcpServers=servers;
  return JSON.stringify(config,null,2)+'\n';
}
function targets(host,targetPaths) {
  check(validHosts.includes(host),'UNSUPPORTED_HOST');
  // Explicit paths are mandatory; no probing real global configs by default.
  check(targetPaths?.configPath&&targetPaths?.skillPath,'TARGET_PATHS_REQUIRED');
  const configPath=assertLocalPath(targetPaths.configPath,{missing:true});
  const skillPath=assertLocalPath(targetPaths.skillPath,{missing:true});
  check(configPath!==skillPath&&path.basename(skillPath)==='SKILL.md'&&path.basename(path.dirname(skillPath))==='noematic-studio','UNSAFE_PATH');
  return {configPath,skillPath};
}
export function probeConnection(host,{targetPaths}={}) {
  const paths=targets(host,targetPaths);
  return {state:'probed',host,targetPaths:paths,hashes:{config:hash(read(paths.configPath)),skill:hash(read(paths.skillPath))}};
}
export function previewConnection(host,{targetPaths,homeDir,uninstall=false}={}) {
  const probe=probeConnection(host,{targetPaths});
  const {configPath,skillPath}=probe.targetPaths;
  const beforeConfig=read(configPath),beforeSkill=read(skillPath);
  const server={command:process.execPath,args:[fileURLToPath(new URL('../live/stdio.mjs',import.meta.url)),'--v4',resolveHome(homeDir),host]};
  try {
    if(beforeSkill!==null&&beforeSkill!==skill) configError();
    const withoutManaged=configChange(host,beforeConfig,server,true);
    const managedPresent=withoutManaged!==beforeConfig;
    // A single pre-existing artifact has ambiguous ownership. Refuse to adopt it.
    if(managedPresent!==(beforeSkill!==null)) configError();
    const afterConfig=configChange(host,beforeConfig,server,uninstall);
    const afterSkill=uninstall?null:skill;
    return {...probe,state:'previewed',uninstall,homeDir:resolveHome(homeDir),
      changes:[{path:configPath,beforeHash:hash(beforeConfig),after:afterConfig},{path:skillPath,beforeHash:hash(beforeSkill),after:afterSkill}],
    diff:[{path:configPath,action:uninstall?'remove managed server':'add managed server',section:host==='codex'?'mcp_servers.noematic_studio':'mcpServers.noematic_studio',managedValue:uninstall?null:server,changed:beforeConfig!==afterConfig},{path:skillPath,action:uninstall?'remove managed skill':'install managed skill',changed:beforeSkill!==afterSkill}]};
  } catch(error) {
    if(error.studioCode!=='CONFIG_CONFLICT') throw error;
    return {...probe,state:'conflict',code:'CONFIG_CONFLICT',diff:[{path:configPath,action:'manual review required'},{path:skillPath,action:'manual review required'}]};
  }
}
function atomicWrite(file,value) {
  assertLocalPath(file,{missing:true});
  if(value===null) {if(fs.existsSync(file)) fs.unlinkSync(file);return;}
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,value,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
}
export function applyConnection(preview,{confirm=false}={}) {
  check(confirm===true,'CONFIRMATION_REQUIRED');
  check(preview?.state==='previewed','CONFIG_CONFLICT');
  // Rebuild from current files and compare the reviewed hashes and contents.
  const fresh=previewConnection(preview.host,{targetPaths:preview.targetPaths,homeDir:preview.homeDir,uninstall:preview.uninstall});
  if(fresh.state!=='previewed'||JSON.stringify(fresh.changes)!==JSON.stringify(preview.changes)) return {state:'conflict',code:'CONFIG_CONFLICT',diff:fresh.diff,expectedHashes:preview.hashes,actualHashes:fresh.hashes};
  const applied=[];
  try {
    for(const change of fresh.changes) {
      const before=read(change.path);
      check(hash(before)===change.beforeHash,'CONFIG_CONFLICT');
      if(before===change.after) continue;
      atomicWrite(change.path,change.after);
      applied.push({path:change.path,before,after:change.after});
    }
    for(const change of fresh.changes) check(read(change.path)===change.after,'VERIFY_FAILED');
    return {state:preview.uninstall?'unlinked':'installed',verifiedFiles:true,host:preview.host,pendingHostVerification:!preview.uninstall};
  } catch(error) {
    let rollbackOk=true;
    for(const change of applied.reverse()) {
      try {
        check(read(change.path)===change.after,'CONFIG_CONFLICT');
        atomicWrite(change.path,change.before);
      } catch {rollbackOk=false;}
    }
    return {state:error.studioCode==='CONFIG_CONFLICT'?'conflict':'error',code:error.studioCode??'CONFIG_WRITE_FAILED',rollbackOk};
  }
}
export function verifyConnection(preview,{hostDiscovered=false,toolCallVerified=false}={}) {
  check(preview.state==='previewed'&&!preview.uninstall);
  const installed=preview.changes.every(change=>read(change.path)===change.after);
  return {state:installed?(hostDiscovered&&toolCallVerified?'verified':'installed'):'conflict',pendingHostVerification:installed&&!(hostDiscovered&&toolCallVerified)};
}
export function uninstallConnection(host,options={}) {
  const preview=previewConnection(host,{...options,uninstall:true});
  return preview.state==='previewed'?applyConnection(preview,options):preview;
}

export function detectHostEnvironment(host,{homeDir,userHome=os.homedir()}={}) {
  check(validHosts.includes(host),'UNSUPPORTED_HOST');
  const gemini=path.join(userHome,'.gemini'),codex=path.join(userHome,'.codex'),claude=path.join(userHome,'.claude');
  const claudeConfig=path.join(userHome,'.claude.json');
  const metadata={
    antigravity:{label:'Antigravity',entry:'显式入口 /noematic-studio',configPath:path.join(gemini,'config','mcp_config.json'),
      skillPath:path.join(gemini,'config','skills','noematic-studio','SKILL.md'),installPaths:[path.join(gemini,'config'),path.join(gemini,'antigravity')],usageDir:path.join(gemini,'antigravity','brain')},
    codex:{label:'Codex',entry:'显式入口 $noematic-studio',configPath:path.join(codex,'config.toml'),
      skillPath:path.join(codex,'skills','noematic-studio','SKILL.md'),installPaths:[codex],usageDir:path.join(codex,'sessions')},
    claude:{label:'Claude Code',entry:'显式入口 /noematic-studio',configPath:claudeConfig,
      skillPath:path.join(claude,'skills','noematic-studio','SKILL.md'),installPaths:[claude,claudeConfig],usageDir:path.join(claude,'projects')}
  };
  const {label,entry,configPath,skillPath,installPaths,usageDir}=metadata[host];
  const installed=installPaths.some(dir=>fs.existsSync(dir));
  const configExists=fs.existsSync(configPath),skillExists=fs.existsSync(skillPath);
  let connected=false,conflict=false;
  try {
    const preview=previewConnection(host,{targetPaths:{configPath,skillPath},homeDir,uninstall:false});
    conflict=preview.state==='conflict';
    connected=preview.state==='previewed'&&preview.diff.every(d=>d.changed===false);
  } catch(error) {
    // An unsafe or inaccessible config requires manual review, just like a conflicting entry.
    if(error.studioCode!=='UNSAFE_PATH'&&!['EACCES','EPERM','ENOTDIR'].includes(error.code)) throw error;
    conflict=true;
  }
  const status=conflict?'conflict':connected?'connected':installed?'detected':'not_installed';
  return {host,label,entry,installed,connected,conflict,status,configPath,skillPath,configExists,skillExists,cliFound:installed,usageHintDir:fs.existsSync(usageDir)?usageDir:null};
}

export function detectAllHosts(options={}) {
  return {hosts:validHosts.map(host=>detectHostEnvironment(host,options))};
}
