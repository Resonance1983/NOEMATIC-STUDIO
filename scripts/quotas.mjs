import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {home,direct} from './runtime-config.mjs';
import {resolveLang,t} from './i18n.mjs';
const now=()=>new Date().toISOString();

const clampPct=v=>{
  const n=typeof v==='number'?v:NaN;
  return Number.isFinite(n)?Math.round(Math.max(0,Math.min(100,n))*10)/10:null;
};

export function formatResetEpoch(epochSec,withDate=false,lang=resolveLang()) {
  const sec=typeof epochSec==='number'?epochSec:NaN;
  if(!Number.isFinite(sec)||sec<=0) return null;
  const d=new Date(sec*1000);
  if(!Number.isFinite(d.getTime())) return null;
  const pad=n=>String(n).padStart(2,'0');
  const hhmm=`${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if(!withDate) return t('quota.reset',{hhmm},lang);
  return `${d.getMonth()+1}/${d.getDate()} ${hhmm}`;
}

function readTail(filePath,maxBytes=131072) {
  const fd=fs.openSync(filePath,'r');
  try {
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.size<=0) return '';
    const size=Math.min(st.size,maxBytes);
    const buf=Buffer.alloc(size);
    fs.readSync(fd,buf,0,size,st.size-size);
    return buf.toString('utf8');
  } finally {fs.closeSync(fd);}
}

function newestJsonlFiles(dir,limit=8) {
  if(!dir||!fs.existsSync(dir)||fs.lstatSync(dir).isSymbolicLink()) return [];
  const found=[];
  const walk=(folder,depth)=>{
    if(depth>4) return;
    let entries;
    try {entries=fs.readdirSync(folder,{withFileTypes:true});} catch {return;}
    for(const e of entries) {
      if(e.isSymbolicLink()) continue;
      const full=path.join(folder,e.name);
      if(e.isDirectory()) walk(full,depth+1);
      else if(e.isFile()&&/\.jsonl$/i.test(e.name)) {
        try {found.push({path:full,mtime:fs.statSync(full).mtimeMs});} catch {}
      }
    }
  };
  walk(dir,0);
  found.sort((a,b)=>b.mtime-a.mtime);
  return found.slice(0,limit);
}

// Read ONLY numeric rate_limits metadata from the latest Codex rollout jsonl tail.
// Never reads auth tokens and never retains conversation text.
export function readCodexLocalQuota({homeDir=home(),sessionsDir=path.join(homeDir,'.codex','sessions'),lang=resolveLang()}={}) {
  const files=newestJsonlFiles(sessionsDir,8);
  for(const f of files) {
    let tail='';
    try {tail=readTail(f.path,131072);} catch {continue;}
    const lines=tail.split(/\r?\n/);
    for(let i=lines.length-1;i>=0;i--) {
      const line=lines[i];
      if(!line||!line.includes('rate_limits')) continue;
      try {
        const obj=JSON.parse(line);
        const rl=obj?.payload?.rate_limits??obj?.rate_limits;
        if(!rl||typeof rl!=='object') continue;
        const primary=rl.primary,secondary=rl.secondary;
        const left5h=primary&&Number.isFinite(primary.used_percent)?clampPct(100-primary.used_percent):null;
        const leftWeek=secondary&&Number.isFinite(secondary.used_percent)?clampPct(100-secondary.used_percent):null;
        if(left5h===null&&leftWeek===null) continue;
        const ts=Date.parse(obj.timestamp??'')||f.mtime;
        const plan=typeof rl.plan_type==='string'&&/^(?:free|plus|pro|team|business|enterprise|edu)$/i.test(rl.plan_type)?rl.plan_type.toLowerCase():null;
        return {
          host:'codex',
          plan,
          label:plan?`Codex ${plan[0].toUpperCase()+plan.slice(1)}`:'Codex',
          left5h,
          reset5h:formatResetEpoch(primary?.resets_at,false,lang),
          leftWeek,
          resetWeek:formatResetEpoch(secondary?.resets_at,true,lang),

          fetchedAt:new Date(ts).toISOString()
        };
      } catch {}
    }
  }
  return null;
}

export function parseAgyUsageJson(rawOrObj,nowIso,lang=resolveLang()) {
  const result={antigravity:null,antigravityClaude:null};
  let groups;
  try {groups=(typeof rawOrObj==='string'?JSON.parse(rawOrObj):rawOrObj)?.command?.data?.groups;} catch {return result;}
  if(!Array.isArray(groups)) return result;
  for(const group of groups) {
    const name=String(group?.name||'');
    const key=/gemini/i.test(name)?'antigravity':/claude|3p/i.test(name)?'antigravityClaude':null;
    if(!key||!Array.isArray(group.buckets)) continue;
    const gemini=key==='antigravity';
    const quota={host:gemini?'antigravity':'antigravity-claude',label:gemini?'Antigravity (Gemini)':'Antigravity (Claude)',left5h:null,reset5h:null,leftWeek:null,resetWeek:null,fetchedAt:nowIso};
    for(const bucket of group.buckets) {
      if(!bucket||bucket.disabled===true||!['5h','weekly'].includes(bucket.window)||!Number.isFinite(bucket.remaining_fraction)) continue;
      const weekly=bucket.window==='weekly';
      const left=weekly?'leftWeek':'left5h';
      const reset=weekly?'resetWeek':'reset5h';
      const pct=clampPct(bucket.remaining_fraction*100);
      if(quota[left]===null||pct<quota[left]) {
        quota[left]=pct;
        quota[reset]=formatResetEpoch(Date.parse(bucket.reset_time)/1000,weekly,lang);
      }
    }
    if(quota.left5h!==null||quota.leftWeek!==null) result[key]=quota;
  }
  return result;
}

export function readAntigravityCliQuota({timeoutMs=12000,agyBin,execFileSyncImpl=execFileSync,homeDir=home(),localAppData=process.env.LOCALAPPDATA,lang=resolveLang()}={}) {
  if(process.env.NOEMATIC_OFFLINE==='1'&&!agyBin&&execFileSyncImpl===execFileSync) return {installed:false,antigravity:null,antigravityClaude:null};
  const localBin=process.platform==='win32'?(localAppData&&path.join(localAppData,'agy','bin','agy.exe')):path.join(homeDir,'.local','bin','agy');
  const bin=agyBin||(localBin&&fs.existsSync(localBin)?localBin:'agy');
  const result={installed:false,antigravity:null,antigravityClaude:null};
  try {
    const raw=execFileSyncImpl(bin,['usage','--json'],{encoding:'utf8',timeout:timeoutMs,windowsHide:true,stdio:['ignore','pipe','pipe']});
    return {installed:true,...parseAgyUsageJson(String(raw),now(),lang)};
  } catch(error) {
    return {...result,installed:bin!=='agy' ? fs.existsSync(bin)||error?.code!=='ENOENT' : error?.code!=='ENOENT'};
  }
}

export function probeLocalQuotas(options={}) {
  const lang=resolveLang({language:options.lang,globalDir:options.globalDir});
  let codex=null;
  try {codex=readCodexLocalQuota({...options,lang});} catch {}
  const agy=readAntigravityCliQuota({...options,lang});
  const hosts={codex,antigravity:agy.antigravity,'antigravity-claude':agy.antigravityClaude,claude:null};
  return {fetchedAt:now(),hosts,agyCliInstalled:agy.installed,available:Object.values(hosts).some(Boolean),warnings:Object.keys(hosts).filter(h=>!hosts[h]&&(agy.installed||!h.startsWith('antigravity'))).map(host=>t('quota.unavailable',{host},lang))};
}
if(direct(import.meta.url))console.log(JSON.stringify(probeLocalQuotas(),null,2));

