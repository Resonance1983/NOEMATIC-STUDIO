import path from 'node:path';
import {readJsonSafe,writeJsonAtomic} from './contract.mjs';
import {root,globalPath,direct,arg} from './runtime-config.mjs';
export function validModels(models){return Array.isArray(models)&&models.length>0&&models.every(m=>typeof m?.id==='string'&&m.scores&&typeof m.scores==='object'&&!Array.isArray(m.scores));}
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
export async function loadAuthorityMatrix({globalDir=globalPath(),cachePath=path.join(globalDir,'advisor-cache.json'),feedUrl='',ttlDays=7,forceRefresh=false,timeoutMs=5000,fetchImpl=globalThis.fetch,nowMs=Date.now()}={}) {
  const cache=readJsonSafe(cachePath,{});
  const seed=readJsonSafe(path.join(root,'defaults','authority-models.json'));
  const {authority:current,source}=resolveBestAuthority(cache?.authority,seed);
  const ageDays=(nowMs-Date.parse(current.fetchedAt||current.updatedAt||0))/86400000;
  const stale=!Number.isFinite(ageDays)||ageDays>=ttlDays;
  const fallback={data:current,refreshed:false,stale,ageDays,source,fallbackReason:null};
  if (!forceRefresh&&!stale) return fallback;
  try {
    if (!feedUrl||typeof fetchImpl!=='function') throw new Error('未配置权威数据源');
    const response=await fetchImpl(feedUrl,{signal:AbortSignal.timeout(timeoutMs)});
    if (response.ok===false) throw new Error('权威数据请求失败');
    const json=await response.json();
    if (!validModels(json?.models)) throw new Error('权威数据格式无效');
    const updated={...json,fetchedAt:new Date(nowMs).toISOString()};
    writeJsonAtomic(cachePath,{...readJsonSafe(cachePath,{}),schemaVersion:1,authority:updated});
    return {data:updated,refreshed:true,stale:false,ageDays:0,source:'feed',fallbackReason:null};
  } catch { return {...fallback,fallbackReason:'权威数据源不可用，使用本地快照'}; }
}
if (direct(import.meta.url)) console.log(JSON.stringify(await loadAuthorityMatrix({feedUrl:arg('--feed'),forceRefresh:process.argv.includes('--refresh')}),null,2));

