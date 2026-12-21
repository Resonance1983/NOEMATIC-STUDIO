import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertLocalPath,check,homes,now,safeText,sha,transaction,within} from './db.mjs';
import {collectorPolicy,submitOrEnqueue,revokeBatchQueue} from './arbiter.mjs';
import {recordRatingEvent} from './scoring.mjs';

const validHost=host=>check(['antigravity','codex','claude'].includes(host),'UNSUPPORTED_HOST');
const confirmation=confirm=>check(confirm===true,'CONFIRMATION_REQUIRED');
const maxFiles=200,maxFileBytes=2*1024*1024;

export function redactText(text) {
  check(typeof text==='string','INVALID_INPUT');
  const redactions=[];
  const patterns=[
    ['private_key',/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi],
    ['credential',/\b(?:password|api[_-]?key|(?:access[_-]?)?token|(?:client[_-]?)?secret|authorization)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer\s+)?[^\s,;]+)(?=\s|[,;]|$)/gi],
    ['bearer',/\bBearer\s+[^\s,;"']+/gi],
    ['api_key',/\bsk-[a-zA-Z0-9_-]+\b/g],
    ['github_token',/\bgh[pousr]_[a-zA-Z0-9_]+\b/g],
    ['aws_key',/\bAKIA[A-Z0-9]{16}\b/g],
    ['email',/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi],
    ['user_path',/(["'])[A-Z]:\\Users\\[^\r\n"']+\1/gi],
    ['user_path',/\b[A-Z]:\\Users\\(?:[^\\\r\n"'<>|;,]+\\)*[^\s\\"'<>|;,]+/gi]
  ];
  for(const [type,pattern] of patterns) text=text.replace(pattern,()=>{
    redactions.push(type);return `[REDACTED:${type}]`;
  });
  return {text,redactions};
}
function records(value) {
  if(Array.isArray(value)) return value;
  if(!value||typeof value!=='object') return [];
  for(const key of ['records','entries','sessions','usage_entries','usage','items']) if(Array.isArray(value[key])) return value[key];
  return [value];
}
function usageRecord(record,host,relPath,index) {
  if(!record||typeof record!=='object') return null;
  const usage=record.usage??record.metadata?.usage??record.metadata??record;
  if(!usage||typeof usage!=='object') return null;
  const tokens=usage.tokens??usage.total_tokens??(Number.isSafeInteger(usage.input_tokens)&&usage.input_tokens>=0&&Number.isSafeInteger(usage.output_tokens)&&usage.output_tokens>=0?usage.input_tokens+usage.output_tokens:null);
  const timestamp=record.timestamp??record.observed_at??record.created_at??record.metadata?.timestamp??usage.timestamp??usage.observed_at??usage.created_at;
  const date=new Date(timestamp??NaN);
  if(!Number.isSafeInteger(tokens)||tokens<0||!Number.isFinite(date.getTime())) return null;
  const observedAt=date.toISOString(),rawLabel=record.label??record.session_id??record.model??usage.label??usage.session_id??usage.model??host;
  const label=redactText(typeof rawLabel==='string'?rawLabel.slice(0,256):host).text.replace(/[\x00-\x1f]/g,' ');
  return {tokens,observedAt,label,dedupeKey:sha(JSON.stringify([host,relPath,index,observedAt,tokens,label]))};
}
function scanUsage(db,{host,sourceDir}) {
  validHost(host);
  const dir=assertLocalPath(sourceDir),home=homes.get(db);
  check(fs.statSync(dir).isDirectory()&&!within(home,dir)&&!within(dir,home),'UNSAFE_PATH');
  const items=[];
  let scannedFiles=0,skippedFiles=0;
  function scan(folder,depth) {
    for(const name of fs.readdirSync(folder).sort()) {
      if(scannedFiles>=maxFiles) break;
      const file=path.join(folder,name),st=fs.lstatSync(file);
      if(st.isSymbolicLink()) continue;
      // assertLocalPath also rejects Windows junctions and other redirected paths.
      try {assertLocalPath(file);} catch {continue;}
      if(st.isDirectory()&&depth<3) {scan(file,depth+1);continue;}
      if(!st.isFile()||!/\.jsonl?$/i.test(name)) continue;
      scannedFiles++;
      if(st.size>maxFileBytes||st.nlink!==1) {skippedFiles++;continue;}
      const fd=fs.openSync(file,'r');
      let text;
      try {
        const opened=fs.fstatSync(fd);
        if(opened.ino!==st.ino||opened.dev!==st.dev||opened.nlink!==1||opened.size>maxFileBytes) {skippedFiles++;continue;}
        const buffer=Buffer.alloc(maxFileBytes+1),size=fs.readSync(fd,buffer,0,buffer.length,0);
        if(size>maxFileBytes) {skippedFiles++;continue;}
        text=buffer.subarray(0,size).toString('utf8').replace(/^\uFEFF/,'');
      } finally {fs.closeSync(fd);}
      const relPath=path.relative(dir,file).split(path.sep).join('/');
      const parse=value=>{try {return records(JSON.parse(value));} catch {return [];}};
      const rows=/\.jsonl$/i.test(name)?text.split(/\r?\n/).flatMap(line=>parse(line)):parse(text);
      rows.forEach((record,index)=>{const item=usageRecord(record,host,relPath,index);if(item) items.push(item);});
    }
  }
  scan(dir,0);
  return {host,scannedFiles,skippedFiles,items};
}
export function previewUsageImport(db,args) {
  const scan=scanUsage(db,args),exists=db.prepare('SELECT 1 FROM usage_entries WHERE dedupe_key=?');
  const skippedDuplicates=scan.items.filter(item=>exists.get(item.dedupeKey)).length;
  return {host:scan.host,scannedFiles:scan.scannedFiles,skippedFiles:scan.skippedFiles,items:scan.items.slice(0,20),itemCount:scan.items.length,skippedDuplicates,totalTokens:scan.items.reduce((total,item)=>total+item.tokens,0)};
}
function createBatch(db,layer,host,scope) {
  const id=randomUUID();
  db.prepare('INSERT INTO import_batches VALUES(?,?,?,?,?,?,?,NULL)').run(id,layer,host,JSON.stringify(scope),0,'active',now());
  return id;
}
function updateCount(db,id,count) {db.prepare('UPDATE import_batches SET item_count=? WHERE id=?').run(count,id);}
export function importUsageBatch(db,{confirm=false,...args}) {
  confirmation(confirm);
  const scan=scanUsage(db,args);
  return transaction(db,()=>{
    const batchId=createBatch(db,1,scan.host,{scannedFiles:scan.scannedFiles});
    const insert=db.prepare("INSERT OR IGNORE INTO usage_entries(id,host,source,label,tokens,observed_at,batch_id,dedupe_key) VALUES(?,?,'history',?,?,?,?,?)");
    let inserted=0;
    for(const item of scan.items) inserted+=insert.run(randomUUID(),scan.host,item.label,item.tokens,item.observedAt,batchId,item.dedupeKey).changes;
    updateCount(db,batchId,inserted);
    return {batchId,layer:1,host:scan.host,inserted,skippedDuplicates:scan.items.length-inserted,scannedFiles:scan.scannedFiles};
  });
}

function extractionPreview(db,{projectId,projectRoot,privacyClass='standard',host,snippets}) {
  validHost(host);
  const policy=collectorPolicy(db,{kind:'extract',projectId,projectRoot,privacyClass});
  check(Array.isArray(snippets)&&snippets.length>0&&snippets.length<=200,'INVALID_INPUT');
  const items=snippets.map(snippet=>{
    const text=typeof snippet==='string'?snippet:snippet?.text;
    check(typeof text==='string'&&text.length<=30000,'INVALID_INPUT');
    return redactText(text);
  });
  const preview={host,privacyMode:policy.privacyMode,targetChannel:policy.allowedChannels[0],snippetCount:items.length,
    redactedCount:items.filter(item=>item.redactions.length>0).length,items};
  return {policy,preview};
}
export function previewExtraction(db,args) {
  const preview=extractionPreview(db,args).preview;
  return {...preview,items:preview.items.slice(0,20).map(item=>({text:item.text.slice(0,1000),redactions:item.redactions}))};
}
function addRatings(db,ratings,{batchId,host=null,projectId=null,origin}) {
  check(Array.isArray(ratings)&&ratings.length<=200,'INVALID_RATING');
  for(const rating of ratings) {
    check(rating&&typeof rating==='object','INVALID_RATING');
    const {modelId,effort,observedAt,summary}=rating;
    const items=rating.items??[{dimId:rating.dimId??rating.dimension,score:rating.score,confidence:rating.confidence,reason:rating.reason}];
    check(Array.isArray(items)&&items.every(item=>item&&typeof item==='object'),'INVALID_RATING');
    recordRatingEvent(db,{eventId:randomUUID(),modelId,host:host??rating.host??null,projectId,origin,batchId,effort:effort??(origin==='manual'?'High':'unknown'),
      observedAt,summary:summary==null?null:redactText(summary).text,recentEligible:origin!=='import',
      items:items.map(({dimId,dimension,score,splitWeight,split_weight,confidence,reason})=>({dimId:dimId??dimension,score,splitWeight:splitWeight??split_weight,confidence,reason:reason==null?null:redactText(reason).text}))});
  }
  return ratings.length;
}
function addPreferences(db,preferences,{batchId,projectId=null,status,privacyClass}) {
  check(Array.isArray(preferences)&&preferences.length<=200,'INVALID_INPUT');
  const insert=db.prepare('INSERT INTO preferences(id,status,privacy_class,category,text,rationale,source_project,batch_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
  for(const entry of preferences) {
    const preference=typeof entry==='string'?{text:entry}:entry;
    check(preference&&typeof preference==='object','INVALID_INPUT');
    const text=safeText(redactText(preference.text).text);
    check(text.trim(),'INVALID_INPUT');
    const category=safeText(redactText(preference.category??'general').text);
    const rationale=preference.rationale==null?null:safeText(redactText(preference.rationale).text);
    const at=now();
    insert.run(randomUUID(),status,privacyClass,category,text,rationale,projectId,batchId,at,at);
  }
  return preferences.length;
}
// Called on immediate delivery and on queued delivery, within the caller's transaction.
export function completeExtraction(db,job,data={}) {
  const {batchId,projectId,payload}=job,policy=collectorPolicy(db,job);
  check(db.prepare("SELECT 1 FROM import_batches WHERE id=? AND status='active' AND layer=2").get(batchId),'BATCH_REVERTED');
  const ratingsImported=policy.perf?addRatings(db,data?.ratings??[],{batchId,host:payload.host,projectId,origin:'import'}):0;
  const preferencesPending=policy.pref?addPreferences(db,data?.preferences??[],{batchId,projectId,status:'pending',privacyClass:policy.privacyClass}):0;
  updateCount(db,batchId,ratingsImported+preferencesPending);
  return {ratingsImported,preferencesPending};
}
export async function runExtractionBatch(db,{confirm=false,enqueueOnly=false,transport,...args}) {
  confirmation(confirm);
  const {policy,preview}=extractionPreview(db,args);
  const batchId=createBatch(db,2,preview.host,{projectId:policy.projectId,snippetCount:preview.snippetCount});
  const job={kind:'extract',projectId:policy.projectId,privacyClass:policy.privacyClass,batchId,
    payload:{host:preview.host,snippets:preview.items.map(item=>item.text)}};
  try {
    const result=await submitOrEnqueue(db,job,{enqueueOnly,transport});
    const imported=result.queued?{ratingsImported:0,preferencesPending:0}:transaction(db,()=>completeExtraction(db,job,result.data));
    return {batchId,layer:2,host:preview.host,channelUsed:result.channelUsed??null,queuedCount:Number(result.queued),...imported};
  } catch(error) {
    db.prepare("DELETE FROM import_batches WHERE id=? AND status='active'").run(batchId);
    throw error;
  }
}
export function quickCalibrate(db,{ratings=[],preferences=[],confirm=false}) {
  confirmation(confirm);
  return transaction(db,()=>{
    const batchId=createBatch(db,3,null,{});
    const ratingsAdded=addRatings(db,ratings,{batchId,origin:'manual'});
    const preferencesAdded=addPreferences(db,preferences,{batchId,status:'active',privacyClass:'standard'});
    updateCount(db,batchId,ratingsAdded+preferencesAdded);
    return {batchId,layer:3,ratingsAdded,preferencesAdded};
  });
}
export function listImportBatches(db) {
  return db.prepare('SELECT * FROM import_batches ORDER BY created_at DESC,id DESC').all().map(row=>({id:row.id,layer:row.layer,host:row.host,
    scope:JSON.parse(row.scope_json),itemCount:row.item_count,status:row.status,createdAt:row.created_at,revertedAt:row.reverted_at}));
}
export function revertImportBatch(db,{batchId,confirm=false}) {
  confirmation(confirm);
  return transaction(db,()=>{
    const batch=db.prepare('SELECT * FROM import_batches WHERE id=?').get(batchId);
    check(batch,'NOT_FOUND');check(batch.status==='active','ALREADY_REVERTED');
    if(batch.layer===2) revokeBatchQueue(db,batchId);
    const removedUsage=db.prepare('DELETE FROM usage_entries WHERE batch_id=?').run(batchId).changes;
    const revokedRatings=db.prepare('UPDATE rating_events SET revoked=1 WHERE batch_id=? AND revoked=0').run(batchId).changes;
    db.prepare('UPDATE model_ratings SET revoked=1 WHERE event_id IN (SELECT event_id FROM rating_events WHERE batch_id=?)').run(batchId);
    db.prepare('DELETE FROM preference_revisions WHERE preference_id IN (SELECT id FROM preferences WHERE batch_id=?)').run(batchId);
    const removedPreferences=db.prepare('DELETE FROM preferences WHERE batch_id=?').run(batchId).changes;
    db.prepare("UPDATE import_batches SET status='reverted',reverted_at=? WHERE id=?").run(now(),batchId);
    return {batchId,status:'reverted',removedUsage,revokedRatings,removedPreferences};
  });
}
