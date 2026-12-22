import fs from 'node:fs';
import path from 'node:path';
import {root,globalPath,atomicText,direct,arg} from './runtime-config.mjs';
export function getPreferencesPath({filePath,globalDir=globalPath()}={}) {return filePath||path.join(globalDir,'PREFERENCES.md');}
export function ensurePreferencesFile(options={}) {
  const file=getPreferencesPath(options);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  try {fs.copyFileSync(path.join(root,'defaults','preferences.template.md'),file,fs.constants.COPYFILE_EXCL);} catch(e){if(e.code!=='EEXIST')throw e;}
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
export function serializePreferences({categories}) {
  const intro=fs.readFileSync(path.join(root,'defaults','preferences.template.md'),'utf8').split(/^## /m)[0].trim();
  return intro+'\n\n'+categories.map(c=>'## '+c.name+'\n<!-- 每类上限 5 条 -->\n'+c.items.map(i=>'- '+i).join('\n')).join('\n\n').trimEnd()+'\n';
}
export function validatePreferences({categories},{minCategories=3,maxCategories=5,maxItemsPerCategory=5}={}) {
  const errors=[];
  if(categories.length<minCategories||categories.length>maxCategories)errors.push('分类数量超限');
  for(const c of categories)if(c.items.length>maxItemsPerCategory)errors.push(c.name+' 条目超限');
  return {valid:!errors.length,errors,categoryCount:categories.length,totalItems:categories.reduce((n,c)=>n+c.items.length,0)};
}
const normalize=s=>String(s??'').trim().toLowerCase();
function mutate(options,mode) {
  const {category,index,text}=options;
  if(mode!=='remove'&&(!normalize(text)||/[\r\n]/.test(text)))return {ok:false,code:'INVALID_TEXT'};
  if(!normalize(category)||/[\r\n]/.test(category))return {ok:false,code:'INVALID_CATEGORY'};
  const filePath=ensurePreferencesFile(options);
  const parsed=parsePreferences(fs.readFileSync(filePath,'utf8'));
  let c=parsed.categories.find(x=>normalize(x.name)===normalize(category));
  if(mode==='add'&&!c){
    if(parsed.categories.length>=5)return {ok:false,code:'MAX_CATEGORIES_REACHED',maxCategories:5,categories:parsed.categories.map(x=>x.name)};
    c={name:category.trim(),items:[]};parsed.categories.push(c);
  }
  if(!c)return {ok:false,code:'CATEGORY_NOT_FOUND'};
  const i=Number(index)-1;
  if(mode!=='add'&&(!Number.isInteger(i)||i<0||i>=c.items.length))return {ok:false,code:'INVALID_INDEX'};
  if(mode!=='remove'&&parsed.categories.some(other=>other.items.some((x,j)=>normalize(x)===normalize(text)&&(other!==c||mode==='add'||j!==i))))return {ok:false,code:'DUPLICATE'};
  if(mode==='add'&&c.items.length>=5)return {ok:false,code:'CATEGORY_FULL',category:c.name,maxItems:5,existingItems:c.items};
  if(mode==='add')c.items.push(text.trim());
  else if(mode==='replace')c.items[i]=text.trim();
  else c.items.splice(i,1);
  const validation=validatePreferences(parsed);
  if(!validation.valid)return {ok:false,code:'INVALID_SCHEMA',errors:validation.errors};
  atomicText(filePath,serializePreferences(parsed));
  return {ok:true,category:c.name,count:c.items.length,totalItems:validation.totalItems,filePath};
}
export const addPreference=(o={})=>mutate(o,'add');
export const replacePreference=(o={})=>mutate(o,'replace');
export const removePreference=(o={})=>mutate(o,'remove');
export function buildPreferencesDigest({maxChars=1600,...options}={}) {
  const file=getPreferencesPath(options);
  if(!fs.existsSync(file))return '';
  const lines=parsePreferences(fs.readFileSync(file,'utf8')).categories.filter(c=>c.items.length).flatMap(c=>c.items.map(i=>c.name+'：'+i));
  let result='';
  for(const line of lines){const next=result?result+'\n'+line:line;if(next.length>maxChars)break;result=next;}
  return result;
}
if(direct(import.meta.url)){
  const options={filePath:arg('--file'),category:arg('--category'),index:arg('--index'),text:arg('--text')};
  const cmd=process.argv[2];
  const handlers={init:()=>ensurePreferencesFile(options),list:()=>parsePreferences(fs.readFileSync(ensurePreferencesFile(options),'utf8')),validate:()=>validatePreferences(parsePreferences(fs.readFileSync(ensurePreferencesFile(options),'utf8'))),digest:()=>buildPreferencesDigest(options),add:()=>addPreference(options),replace:()=>replacePreference(options),remove:()=>removePreference(options)};
  const result=handlers[cmd]?.();console.log(typeof result==='string'&&!process.argv.includes('--json')?result:JSON.stringify(result,null,2));
}

