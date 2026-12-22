import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {home,direct} from './runtime-config.mjs';
const now=()=>new Date().toISOString();

const clampPct=v=>{
  const n=typeof v==='number'?v:NaN;
  return Number.isFinite(n)?Math.round(Math.max(0,Math.min(100,n))*10)/10:null;
};

function formatResetEpoch(epochSec,withDate=false) {
  const sec=typeof epochSec==='number'?epochSec:NaN;
  if(!Number.isFinite(sec)||sec<=0) return null;
  const d=new Date(sec*1000);
  if(!Number.isFinite(d.getTime())) return null;
  const pad=n=>String(n).padStart(2,'0');
  const hhmm=`${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if(!withDate) return `${hhmm} 重置`;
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
export function readCodexLocalQuota({homeDir=home(),sessionsDir=path.join(homeDir,'.codex','sessions')}={}) {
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
        const plan=typeof rl.plan_type==='string'&&/^(?:free|plus|pro|team|business|enterprise|edu|unknown)$/i.test(rl.plan_type)?rl.plan_type:null;
        return {
          host:'codex',

          label:plan?`Codex ${plan[0].toUpperCase()+plan.slice(1)}`:'Codex',
          left5h,
          reset5h:formatResetEpoch(primary?.resets_at,false),
          leftWeek,
          resetWeek:formatResetEpoch(secondary?.resets_at,true),

          fetchedAt:new Date(ts).toISOString()
        };
      } catch {}
    }
  }
  return null;
}

// Read Antigravity quota pools via the user's installed read-only context-viewer status script.
export function readAntigravityLocalQuotas({
  homeDir=home(),statusScript=path.join(homeDir,'.gemini','config','plugins','context-viewer','skills','context-viewer','scripts','status.mjs'),
  nodeBin=process.execPath,timeoutMs=4000
}={}) {
  if(!statusScript||!fs.existsSync(statusScript)) return null;
  let raw;
  try {
    raw=execFileSync(nodeBin,[statusScript,'--json'],{
      encoding:'utf8',windowsHide:true,timeout:timeoutMs,stdio:['ignore','pipe','ignore']
    });
  } catch {return null;}
  let parsed;
  try {parsed=JSON.parse(raw);} catch {return null;}
  const list=Array.isArray(parsed?.quotas)?parsed.quotas:[];
  if(!list.length) return null;

  const geminiPools=list.filter(q=>typeof q?.label==='string'&&/gemini|orchestrator/i.test(q.label));
  const claudePools=list.filter(q=>typeof q?.label==='string'&&/claude/i.test(q.label));
  const results=[];
  const at=now();

  if(geminiPools.length) {
    const with5h=geminiPools.find(q=>Number.isFinite(q.fiveHourPercent))
      ??geminiPools.find(q=>Number.isFinite(q.basePercent))
      ??geminiPools.find(q=>Number.isFinite(q.remainingPercent));
    const withWeek=geminiPools.find(q=>Number.isFinite(q.weeklyPercent));
    const left5h=clampPct(with5h?.fiveHourPercent??with5h?.basePercent??with5h?.remainingPercent);
    const leftWeek=clampPct(withWeek?.weeklyPercent);
    const resetText=typeof with5h?.resetText==='string'?with5h.resetText:typeof withWeek?.resetText==='string'?withWeek.resetText:null;
    results.push({
      host:'antigravity',

      label:'Gemini 配额池',
      left5h,
      reset5h:resetText,
      leftWeek,
      resetWeek:leftWeek!==null?'周额度窗口':null,

      fetchedAt:at
    });
  }

  if(claudePools.length) {
    const c=claudePools[0];
    const left5h=clampPct(c.fiveHourPercent??c.remainingPercent);
    const leftWeek=clampPct(c.weeklyPercent);
    const resetText=typeof c.resetText==='string'?c.resetText:null;
    results.push({
      host:'claude',

      label:'Claude 配额池',
      left5h,
      reset5h:left5h!==null?'5h 窗口':null,
      leftWeek,
      resetWeek:resetText,

      fetchedAt:at
    });
  }

  return results.length?{antigravity:results.find(x=>x.host==='antigravity')||null,claude:results.find(x=>x.host==='claude')||null}:null;
}

export function probeLocalQuotas(options={}) {
  let codex=null, pools=null;
  try {codex=readCodexLocalQuota(options);} catch {}
  try {pools=readAntigravityLocalQuotas(options);} catch {}
  const hosts={codex,antigravity:pools?.antigravity||null,claude:pools?.claude||null};
  return {fetchedAt:now(),hosts,available:Object.values(hosts).some(Boolean),warnings:Object.keys(hosts).filter(h=>!hosts[h]).map(h=>h+' 配额未探测')};
}
if(direct(import.meta.url))console.log(JSON.stringify(probeLocalQuotas(),null,2));

