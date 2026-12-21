import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {now,transaction} from './db.mjs';

const clampPct=v=>{
  const n=Number(v);
  return Number.isFinite(n)?Math.round(Math.max(0,Math.min(100,n))*10)/10:null;
};

function formatResetEpoch(epochSec,withDate=false) {
  const sec=Number(epochSec);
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
  if(!dir||!fs.existsSync(dir)) return [];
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
export function readCodexLocalQuota({sessionsDir=path.join(os.homedir(),'.codex','sessions')}={}) {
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
        const plan=typeof rl.plan_type==='string'&&rl.plan_type.trim()?rl.plan_type.trim():null;
        const billingKind=plan?'subscription':rl.credits?.has_credits?'payg':'unknown';
        return {
          host:'Codex',
          connected:true,
          billingKind,
          groupLabel:plan?`Codex ${plan[0].toUpperCase()+plan.slice(1)}`:'Codex',
          left5h,
          reset5h:formatResetEpoch(primary?.resets_at,false),
          leftWeek,
          resetWeek:formatResetEpoch(secondary?.resets_at,true),
          stale:false,
          errorCode:null,
          fetchedAt:new Date(ts).toISOString()
        };
      } catch {}
    }
  }
  return null;
}

// Read Antigravity quota pools via the user's installed read-only context-viewer status script.
export function readAntigravityLocalQuotas({
  statusScript=path.join(os.homedir(),'.gemini','config','plugins','context-viewer','skills','context-viewer','scripts','status.mjs'),
  nodeBin=process.execPath
}={}) {
  if(!statusScript||!fs.existsSync(statusScript)) return null;
  let raw;
  try {
    raw=execFileSync(nodeBin,[statusScript,'--json'],{
      encoding:'utf8',windowsHide:true,timeout:10000,stdio:['ignore','pipe','ignore']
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
      host:'Antigravity',
      connected:true,
      billingKind:'subscription',
      groupLabel:'Gemini 配额池',
      left5h,
      reset5h:resetText,
      leftWeek,
      resetWeek:leftWeek!==null?'周额度窗口':null,
      stale:false,
      errorCode:null,
      fetchedAt:at
    });
  }

  if(claudePools.length) {
    const c=claudePools[0];
    const left5h=clampPct(c.fiveHourPercent??c.remainingPercent);
    const leftWeek=clampPct(c.weeklyPercent);
    const resetText=typeof c.resetText==='string'?c.resetText:null;
    results.push({
      host:'Antigravity · Claude',
      connected:true,
      billingKind:'subscription',
      groupLabel:'Claude 配额池',
      left5h,
      reset5h:left5h!==null?'5h 窗口':null,
      leftWeek,
      resetWeek:resetText,
      stale:false,
      errorCode:null,
      fetchedAt:at
    });
  }

  return results.length?results:null;
}

export function refreshConnectedQuotas(db,options={}) {
  const existing=db.prepare('SELECT host,connected FROM quota_snapshots WHERE connected=1').all();
  const hasHost=name=>existing.some(r=>r.host.toLowerCase()===name.toLowerCase());
  const updates=[];
  const at=now();

  if(hasHost('Codex')||options.forceHosts?.includes('codex')) {
    const codex=readCodexLocalQuota(options);
    if(codex) updates.push(codex);
    else if(hasHost('Codex')) updates.push({host:'Codex',keepOld:true,errorCode:'NO_LOCAL_QUOTA_FOUND',fetchedAt:at});
  }

  if(hasHost('Antigravity')||options.forceHosts?.includes('antigravity')) {
    const agy=readAntigravityLocalQuotas(options);
    if(agy) updates.push(...agy);
    else if(hasHost('Antigravity')) updates.push({host:'Antigravity',keepOld:true,errorCode:'QUOTA_SOURCE_UNAVAILABLE',fetchedAt:at});
  }

  return transaction(db,()=>{
    for(const q of updates) {
      if(q.keepOld) {
        db.prepare("UPDATE quota_snapshots SET stale=CASE WHEN left_5h IS NULL AND left_week IS NULL THEN 1 ELSE 0 END,error_code=? WHERE host=? OR (?='Antigravity' AND host='Antigravity · Claude')").run(q.errorCode,q.host,q.host);
      } else {
        db.prepare(`INSERT INTO quota_snapshots VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(host) DO UPDATE SET
          connected=excluded.connected,billing_kind=excluded.billing_kind,group_label=excluded.group_label,
          left_5h=excluded.left_5h,reset_5h=excluded.reset_5h,left_week=excluded.left_week,reset_week=excluded.reset_week,
          stale=excluded.stale,error_code=excluded.error_code,fetched_at=excluded.fetched_at`)
          .run(q.host,+q.connected,q.billingKind,q.groupLabel,q.left5h,q.reset5h,q.leftWeek,q.resetWeek,+q.stale,q.errorCode,q.fetchedAt);
      }
    }
    return db.prepare('SELECT * FROM quota_snapshots ORDER BY host').all();
  });
}
