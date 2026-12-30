import fs from 'node:fs';
import path from 'node:path';
import {globalDir as resolveGlobalDir,pluginRoot,loadGuardConfig,writeTextAtomic,direct,arg} from './core.mjs';
import {normalizeLang,resolveLang,t} from './i18n.mjs';
const templatePath=lang=>path.join(pluginRoot(),'defaults',lang==='en'?'preferences.en.template.md':'preferences.template.md');
const prefLimits=(options={})=>{
  const p=loadGuardConfig(options.globalDir?{globalDir:options.globalDir}:{}).preferences||{};
  return {
    minCategories:Number.isInteger(p.minCategories)&&p.minCategories>=1?p.minCategories:3,
    maxCategories:Number.isInteger(p.maxCategories)&&p.maxCategories>=1?p.maxCategories:5,
    maxItemsPerCategory:Number.isInteger(p.maxItemsPerCategory)&&p.maxItemsPerCategory>=1?p.maxItemsPerCategory:5,
  };
};
export function getPreferencesPath({filePath,globalDir=resolveGlobalDir()}={}) {return filePath||path.join(globalDir,'PREFERENCES.md');}
export function ensurePreferencesFile(options={}) {
  const file=getPreferencesPath(options);
  if(fs.existsSync(file))return file;
  const lang=resolveLang({language:options.lang,globalDir:options.globalDir});
  fs.mkdirSync(path.dirname(file),{recursive:true});
  try {fs.copyFileSync(templatePath(lang),file,fs.constants.COPYFILE_EXCL);} catch(e){if(e.code!=='EEXIST')throw e;}
  return file;
}
export function parsePreferences(markdown) {
  const categories=[];
  let category;
  for(const line of String(markdown).replace(/<!--[\s\S]*?-->/g,'').split(/\r?\n/)) {
    const heading=line.match(/^##\s+(.+?)\s*$/);
    if(heading){category={name:heading[1],items:[]};categories.push(category);}
    else if (/^#{1,6}\s/.test(line)) category=null;
    else if(category&&/^\s*-\s+\S/.test(line)) category.items.push(line.replace(/^\s*-\s+/,'').trim());
  }
  return {categories};
}
export function serializePreferences({categories},options={}) {
  const file=options.filePath||options.globalDir?getPreferencesPath(options):null;
  const existing=file&&fs.existsSync(file)?fs.readFileSync(file,'utf8'):null;
  const header=existing?.match(/^#[ \t]+(.+)$/m)?.[1];
  const hasCjk=value=>/[\u4e00-\u9fff]/.test(value);
  let lang=normalizeLang(options.lang);
  if(!lang&&header)lang=hasCjk(header)?'zh':'en';
  if(!lang&&categories.length)lang=categories.some(c=>hasCjk(c.name))?'zh':'en';
  lang=lang||resolveLang({globalDir:options.globalDir});
  const source=existing??fs.readFileSync(templatePath(lang),'utf8');
  const firstCategory=[...source.matchAll(/<!--[\s\S]*?-->|^##[ \t]+\S.*$/gm)]
    .find(match=>match[0].startsWith('##'));
  const intro=source.slice(0,firstCategory?.index??source.length);
  const preamble=intro&&!intro.endsWith('\n')?intro+'\n\n':intro;
  const sections=categories.map(c=>'## '+c.name+'\n<!-- '+t('preferences.categoryComment',{},lang)+' -->\n'+c.items.map(i=>'- '+i).join('\n')).join('\n\n').trimEnd();
  return sections?preamble+sections+'\n':preamble;
}
export function validatePreferences({categories},{minCategories=3,maxCategories=5,maxItemsPerCategory=5,lang,globalDir}={}) {
  const activeLang=resolveLang({language:lang,globalDir});
  const errors=[];
  if(categories.length<minCategories||categories.length>maxCategories)errors.push(t('preferences.categoryLimit',{},activeLang));
  for(const c of categories)if(c.items.length>maxItemsPerCategory)errors.push(t('preferences.itemLimit',{name:c.name},activeLang));
  return {valid:!errors.length,errors,categoryCount:categories.length,totalItems:categories.reduce((n,c)=>n+c.items.length,0)};
}
const normalize=s=>String(s??'').trim().toLowerCase();
function mutate(options,mode) {
  const {category,index,text}=options;
  const limits=prefLimits(options);
  if(mode!=='remove'&&(!normalize(text)||/[\r\n]/.test(text)))return {ok:false,code:'INVALID_TEXT'};
  if(!normalize(category)||/[\r\n]/.test(category))return {ok:false,code:'INVALID_CATEGORY'};
  const filePath=ensurePreferencesFile(options);
  const parsed=parsePreferences(fs.readFileSync(filePath,'utf8'));
  let c=parsed.categories.find(x=>normalize(x.name)===normalize(category));
  if(mode==='add'&&!c){
    if(parsed.categories.length>=limits.maxCategories)return {ok:false,code:'MAX_CATEGORIES_REACHED',maxCategories:limits.maxCategories,categories:parsed.categories.map(x=>x.name)};
    c={name:category.trim(),items:[]};parsed.categories.push(c);
  }
  if(!c)return {ok:false,code:'CATEGORY_NOT_FOUND'};
  const i=Number(index)-1;
  if(mode!=='add'&&(!Number.isInteger(i)||i<0||i>=c.items.length))return {ok:false,code:'INVALID_INDEX'};
  if(mode!=='remove'&&parsed.categories.some(other=>other.items.some((x,j)=>normalize(x)===normalize(text)&&(other!==c||mode==='add'||j!==i))))return {ok:false,code:'DUPLICATE'};
  if(mode==='add'&&c.items.length>=limits.maxItemsPerCategory)return {ok:false,code:'CATEGORY_FULL',category:c.name,maxItems:limits.maxItemsPerCategory,existingItems:c.items};
  if(mode==='add')c.items.push(text.trim());
  else if(mode==='replace')c.items[i]=text.trim();
  else c.items.splice(i,1);
  const validation=validatePreferences(parsed,{
    ...limits,
    minCategories:mode==='add'?0:limits.minCategories,
    lang:options.lang,
    globalDir:options.globalDir,
  });
  // Allow remove to save even if user manually exceeded limits and is trimming back down.
  if(mode!=='remove'&&!validation.valid)return {ok:false,code:'INVALID_SCHEMA',errors:validation.errors};
  writeTextAtomic(filePath,serializePreferences(parsed,{filePath,globalDir:options.globalDir,lang:options.lang}));
  return {ok:true,category:c.name,count:c.items.length,totalItems:validation.totalItems,filePath};
}
export const addPreference=(o={})=>mutate(o,'add');
export const replacePreference=(o={})=>mutate(o,'replace');
export const removePreference=(o={})=>mutate(o,'remove');
export function buildPreferencesDigest({maxChars=1600,...options}={}) {
  const file=getPreferencesPath(options);
  if(!fs.existsSync(file))return '';
  const lines=parsePreferences(fs.readFileSync(file,'utf8')).categories.filter(c=>c.items.length).flatMap(c=>c.items.map(i=>c.name+(/[\u4e00-\u9fff]/.test(c.name)?'：':': ')+i));
  let result='';
  for(const line of lines){const next=result?result+'\n'+line:line;if(next.length>maxChars)break;result=next;}
  return result;
}
if(direct(import.meta.url)){
  const options={filePath:arg('--file'),category:arg('--category'),index:arg('--index'),text:arg('--text'),lang:arg('--lang')};
  const cmd=process.argv[2];
  const cliLang=resolveLang({language:options.lang});
  if(!cmd||cmd==='--help'||cmd==='-h'){
    console.log(t('preferences.help',{},cliLang));
  }else{
    const handlers={init:()=>ensurePreferencesFile(options),list:()=>parsePreferences(fs.readFileSync(ensurePreferencesFile(options),'utf8')),validate:()=>validatePreferences(parsePreferences(fs.readFileSync(ensurePreferencesFile(options),'utf8')),{...prefLimits(options),lang:cliLang}),digest:()=>buildPreferencesDigest(options),add:()=>addPreference(options),replace:()=>replacePreference(options),remove:()=>removePreference(options)};
    if(!handlers[cmd]){console.error(t('preferences.unknownCommand',{cmd},cliLang));process.exitCode=1;}
    else{const result=handlers[cmd]();console.log(typeof result==='string'&&!process.argv.includes('--json')?result:JSON.stringify(result,null,2));}
  }
}

