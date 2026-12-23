import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe } from './contract.mjs';
import { resolveLang } from './i18n.mjs';
export const root = fileURLToPath(new URL('../', import.meta.url));
export const home = () => process.env.NOEMATIC_HOME_DIR || os.homedir();
export const globalPath = (homeDir = home()) => process.env.NOEMATIC_GLOBAL_DIR || path.join(homeDir,'.agents','global');
export function merge(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base;
  const result = {...base};
  for (const [key,value] of Object.entries(override)) {
    if (['__proto__','constructor','prototype'].includes(key)) continue;
    if (base?.[key] && typeof base[key]==='object'&&!Array.isArray(base[key])&&(!value||typeof value!=='object'||Array.isArray(value))) continue;
    result[key] = value && typeof value === 'object' && !Array.isArray(value) ? merge(base?.[key] || {},value) : value;
  }
  return result;
}
export function loadGuardConfig({globalDir = globalPath()} = {}) {
  return merge(merge(readJsonSafe(path.join(root,'defaults','guard-config.default.json'),{}),readJsonSafe(path.join(root,'context-guard.config.json'),{})),readJsonSafe(path.join(globalDir,'guard-config.json'),{}));
}
export function direct(url) { return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url); }
export function arg(name) { const i=process.argv.indexOf(name); return i<0 ? undefined : process.argv[i+1]; }
export function atomicText(file, text) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp,text,'utf8'); fs.renameSync(tmp,file); }
  finally { fs.rmSync(tmp,{force:true}); }
}
export function defaultPitfalls(platform=process.platform, lang=resolveLang()) {
  const items=readJsonSafe(path.join(root,'defaults','global-pitfalls.default.json'),{items:[]}).items;
  const english=lang==='en';
  const heading=english?'## Global Environment & CLI Pitfalls':'## 全局环境与 CLI 避坑铁律';
  return heading+'\n'+items.filter(x=>x.platforms.includes('common')||x.platforms.includes(platform)).map(x=>english?'- **'+x.title_en+'**: '+x.detail_en:'- **'+x.title+'**：'+x.detail).join('\n')+'\n';
}
export function ensurePitfalls({globalDir=globalPath(),platform=process.platform}={}) {
  const file=path.join(globalDir,'GLOBAL_PITFALLS.md');
  if (!fs.existsSync(file)) {
    const wrapped='<!-- NOEMATIC-GLOBAL-PITFALLS:START -->\n'+defaultPitfalls(platform,resolveLang({globalDir}))+'<!-- NOEMATIC-GLOBAL-PITFALLS:END -->\n';
    atomicText(file,wrapped);
  }
  return file;
}

