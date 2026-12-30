import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonSafe, writeJsonAtomic, pluginRoot, globalDir as resolveGlobalDir, direct, arg } from './core.mjs';
import { t, resolveLang } from './i18n.mjs';
import { withLock } from './lock.mjs';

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
export async function writeAdvisorCache(cachePath, { authority, fx }) {
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  return withLock(`${cachePath}.lock`, {
    staleMs: 30_000,
    waitMs: 1500,
    busyMessage: 'advisor-cache.json is busy',
  }, () => {
    const existing = readJsonSafe(cachePath);
    const cache = {
      ...(existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}),
      ...(authority === undefined ? {} : { authority }),
      ...(fx === undefined ? {} : { fx }),
      schemaVersion: 2,
    };
    writeJsonAtomic(cachePath, cache);
    return cache;
  });
}

export async function loadAuthorityMatrix({
  globalDir = resolveGlobalDir(), cachePath = path.join(globalDir, 'advisor-cache.json'),
  feedUrl = '', ttlHours = DEFAULT_AUTHORITY_TTL_HOURS, forceRefresh = false, timeoutMs = 5000,
  fetchImpl = globalThis.fetch, nowMs = Date.now(), writeCache = true, lang,
} = {}) {
  const effectiveTtlHours = Number.isFinite(Number(ttlHours)) && Number(ttlHours) > 0
    ? Number(ttlHours) : DEFAULT_AUTHORITY_TTL_HOURS;
  const cache=readJsonSafe(cachePath,{});
  const seed=readJsonSafe(path.join(pluginRoot(),'defaults','authority-models.json'));
  const {authority:current,source}=resolveBestAuthority(cache?.authority,seed);
  const ageHours=(nowMs-Date.parse(current?.fetchedAt||current?.updatedAt||''))/3600000;
  const ageDays=ageHours/24;
  const stale=!Number.isFinite(ageHours)||ageHours>=effectiveTtlHours;
  const fallback={data:current,refreshed:false,stale,ageHours,ageDays,ttlHours:effectiveTtlHours,source,fallbackReason:null};
  if (!forceRefresh&&!stale) return fallback;
  try {
    if (!feedUrl||typeof fetchImpl!=='function'||(process.env.NOEMATIC_OFFLINE==='1'&&fetchImpl===globalThis.fetch)) throw new Error();
    const response=await fetchImpl(feedUrl,{signal:AbortSignal.timeout(timeoutMs)});
    if (response.ok===false) throw new Error();
    const json=await response.json();
    if (!validModels(json?.models)) throw new Error();
    const updated={...json,fetchedAt:new Date(nowMs).toISOString()};
    const cachePatch = { authority: updated };
    if (writeCache) await writeAdvisorCache(cachePath, cachePatch);
    return {
      data: updated, refreshed: true, stale: false, ageHours: 0, ageDays: 0,
      ttlHours: effectiveTtlHours, source: 'feed', fallbackReason: null,
      ...(writeCache ? {} : { cachePatch }),
    };
  } catch {
    return { ...fallback, fallbackReason: t('advisor.authorityFallback', {}, resolveLang({ language: lang, globalDir })) };
  }
}
export function getCachedFxStatus({globalDir=resolveGlobalDir(),cachePath=path.join(globalDir,'advisor-cache.json'),lockedRate=null,ttlHours=DEFAULT_FX_TTL_HOURS,nowMs=Date.now()}={}){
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
export async function loadFxRate({
  globalDir = resolveGlobalDir(), cachePath = path.join(globalDir, 'advisor-cache.json'), lockedRate = null,
  feedUrl = DEFAULT_FX_FEED_URL, ttlHours = DEFAULT_FX_TTL_HOURS, forceRefresh = false, timeoutMs = 5000,
  fetchImpl = globalThis.fetch, nowMs = Date.now(), writeCache = true, lang,
} = {}) {
  const current=getCachedFxStatus({globalDir,cachePath,lockedRate,ttlHours,nowMs});
  if(current.source==='locked')return {...current,refreshed:false,fallbackReason:null};
  if(!forceRefresh&&!current.stale)return {...current,refreshed:false,fallbackReason:null};
  try{
    if(!feedUrl||typeof fetchImpl!=='function'||(process.env.NOEMATIC_OFFLINE==='1'&&fetchImpl===globalThis.fetch))throw new Error();
    const response=await fetchImpl(feedUrl,{signal:AbortSignal.timeout(timeoutMs)});
    if(response.ok===false)throw new Error();
    const json=await response.json();
    const rawRate=json?.rates?.CNY??json?.rate??json?.cny;
    if(!validFxRate(rawRate))throw new Error();
    const rate=Math.round(Number(rawRate)*10000)/10000;
    const fetchedAt=new Date(nowMs).toISOString();
    const record={pair:'USD/CNY',rate,fetchedAt,feed:feedUrl};
    const cachePatch = { fx: record };
    if (writeCache) await writeAdvisorCache(cachePath, cachePatch);
    return {
      pair: 'USD/CNY', rate, source: 'feed', fetchedAt, ageHours: 0, ttlHours: current.ttlHours,
      stale: false, refreshed: true, fallbackReason: null, ...(writeCache ? {} : { cachePatch }),
    };
  }catch{
    return { ...current, refreshed: false, fallbackReason: t('advisor.fxFallback', {}, resolveLang({ language: lang, globalDir })) };
  }
}
if (direct(import.meta.url)) {
  console.log(JSON.stringify(await loadAuthorityMatrix({
    feedUrl: arg('--feed') || DEFAULT_AUTHORITY_FEED_URL,
    forceRefresh: process.argv.includes('--refresh'),
    lang: arg('--lang'),
  }), null, 2));
}
