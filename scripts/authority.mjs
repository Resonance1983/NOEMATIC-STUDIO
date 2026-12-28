import path from 'node:path';
import {readJsonSafe,writeJsonAtomic} from './contract.mjs';
import {root,globalPath,direct,arg} from './runtime-config.mjs';

export const DEFAULT_AUTHORITY_TTL_HOURS=72;
export const DEFAULT_FX_TTL_HOURS=12;
export const DEFAULT_FX_RATE=7.2;
export const DEFAULT_AUTHORITY_FEED_URL='https://raw.githubusercontent.com/Resonance1983/NOEMATIC-STUDIO/main/defaults/authority-models.json';
export const DEFAULT_FX_FEED_URL='https://open.er-api.com/v6/latest/USD';

export function validModels(models){
  return Array.isArray(models)&&models.length>0&&models.every(m=>typeof m?.id==='string'&&m.scores&&typeof m.scores==='object'&&!Array.isArray(m.scores));
}
export function validFxRate(rate){
  const n=Number(rate);
  return Number.isFinite(n)&&n>=3&&n<=15;
}
export function resolveBestAuthority(cacheAuthority,seed){
  const cacheHit=validModels(cacheAuthority?.models);
  const seedHit=validModels(seed?.models);
  if(!cacheHit)return {authority:seed,source:'seed'};
  if(seedHit){
    const seedTs=Date.parse(seed.updatedAt||0);
    const cacheTs=Date.parse(cacheAuthority.fetchedAt||cacheAuthority.updatedAt||0);
    if(Number.isFinite(seedTs)&&(!Number.isFinite(cacheTs)||seedTs>cacheTs)){
      return {authority:seed,source:'seed'};
    }
  }
  return {authority:cacheAuthority,source:'cache'};
}
export async function loadAuthorityMatrix({globalDir=globalPath(),cachePath=path.join(globalDir,'advisor-cache.json'),feedUrl='',ttlHours,ttlDays,forceRefresh=false,timeoutMs=5000,fetchImpl=globalThis.fetch,nowMs=Date.now()}={}) {
  const effectiveTtlHours=Number.isFinite(Number(ttlHours))&&Number(ttlHours)>0
    ?Number(ttlHours)
    :Number.isFinite(Number(ttlDays))&&Number(ttlDays)>0
      ?Number(ttlDays)*24
      :DEFAULT_AUTHORITY_TTL_HOURS;
  const cache=readJsonSafe(cachePath,{});
  const seed=readJsonSafe(path.join(root,'defaults','authority-models.json'));
  const {authority:current,source}=resolveBestAuthority(cache?.authority,seed);
  const ageHours=(nowMs-Date.parse(current.fetchedAt||current.updatedAt||0))/3600000;
  const ageDays=ageHours/24;
  const stale=!Number.isFinite(ageHours)||ageHours>=effectiveTtlHours;
  const fallback={data:current,refreshed:false,stale,ageHours,ageDays,ttlHours:effectiveTtlHours,source,fallbackReason:null};
  if (!forceRefresh&&!stale) return fallback;
  try {
    if (!feedUrl||typeof fetchImpl!=='function'||(process.env.NOEMATIC_OFFLINE==='1'&&fetchImpl===globalThis.fetch)) throw new Error('未配置权威数据源');
    const response=await fetchImpl(feedUrl,{signal:AbortSignal.timeout(timeoutMs)});
    if (response.ok===false) throw new Error('权威数据请求失败');
    const json=await response.json();
    if (!validModels(json?.models)) throw new Error('权威数据格式无效');
    const updated={...json,fetchedAt:new Date(nowMs).toISOString()};
    writeJsonAtomic(cachePath,{...readJsonSafe(cachePath,{}),schemaVersion:2,authority:updated});
    return {data:updated,refreshed:true,stale:false,ageHours:0,ageDays:0,ttlHours:effectiveTtlHours,source:'feed',fallbackReason:null};
  } catch { return {...fallback,fallbackReason:'权威数据源不可用，使用本地快照'}; }
}
export function getCachedFxStatus({globalDir=globalPath(),cachePath=path.join(globalDir,'advisor-cache.json'),lockedRate=null,ttlHours=DEFAULT_FX_TTL_HOURS,nowMs=Date.now()}={}){
  const effectiveTtlHours=Number.isFinite(Number(ttlHours))&&Number(ttlHours)>0?Number(ttlHours):DEFAULT_FX_TTL_HOURS;
  if(lockedRate!==null&&lockedRate!==undefined&&lockedRate!==''&&validFxRate(lockedRate)){
    const rate=Math.round(Number(lockedRate)*10000)/10000;
    return {pair:'USD/CNY',rate,source:'locked',fetchedAt:null,ageHours:0,ttlHours:effectiveTtlHours,stale:false};
  }
  const cache=readJsonSafe(cachePath,{});
  const fx=cache?.fx;
  if(fx&&validFxRate(fx.rate)){
    const ageHours=(nowMs-Date.parse(fx.fetchedAt||0))/3600000;
    const stale=!Number.isFinite(ageHours)||ageHours>=effectiveTtlHours;
    return {pair:fx.pair||'USD/CNY',rate:Math.round(Number(fx.rate)*10000)/10000,source:'cache',fetchedAt:fx.fetchedAt||null,ageHours,ttlHours:effectiveTtlHours,stale};
  }
  return {pair:'USD/CNY',rate:DEFAULT_FX_RATE,source:'default',fetchedAt:null,ageHours:Infinity,ttlHours:effectiveTtlHours,stale:true};
}
export async function loadFxRate({globalDir=globalPath(),cachePath=path.join(globalDir,'advisor-cache.json'),lockedRate=null,feedUrl=DEFAULT_FX_FEED_URL,ttlHours=DEFAULT_FX_TTL_HOURS,forceRefresh=false,timeoutMs=5000,fetchImpl=globalThis.fetch,nowMs=Date.now()}={}){
  const current=getCachedFxStatus({globalDir,cachePath,lockedRate,ttlHours,nowMs});
  if(current.source==='locked')return {...current,refreshed:false,fallbackReason:null};
  if(!forceRefresh&&!current.stale)return {...current,refreshed:false,fallbackReason:null};
  try{
    if(!feedUrl||typeof fetchImpl!=='function'||(process.env.NOEMATIC_OFFLINE==='1'&&fetchImpl===globalThis.fetch))throw new Error('汇率源离线');
    const response=await fetchImpl(feedUrl,{signal:AbortSignal.timeout(timeoutMs)});
    if(response.ok===false)throw new Error('汇率请求失败');
    const json=await response.json();
    const rawRate=json?.rates?.CNY??json?.rate??json?.cny;
    if(!validFxRate(rawRate))throw new Error('汇率数据无效');
    const rate=Math.round(Number(rawRate)*10000)/10000;
    const fetchedAt=new Date(nowMs).toISOString();
    const record={pair:'USD/CNY',rate,fetchedAt,feed:feedUrl};
    writeJsonAtomic(cachePath,{...readJsonSafe(cachePath,{}),schemaVersion:2,fx:record});
    return {pair:'USD/CNY',rate,source:'feed',fetchedAt,ageHours:0,ttlHours:current.ttlHours,stale:false,refreshed:true,fallbackReason:null};
  }catch{
    return {...current,refreshed:false,fallbackReason:'汇率源不可用，沿用本地汇率'};
  }
}
if (direct(import.meta.url)) console.log(JSON.stringify(await loadAuthorityMatrix({feedUrl:arg('--feed')||DEFAULT_AUTHORITY_FEED_URL,forceRefresh:process.argv.includes('--refresh')}),null,2));
