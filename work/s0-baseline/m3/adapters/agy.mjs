import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {contentHash as hash,object,requireThat as check} from '../core/protocol.mjs';

export const parserVersion=1;
const integer=n=>Number.isSafeInteger(n) && n>=0 && n<=1e12;
const opaque=s=>typeof s==='string' && s.length>0 && s.length<=256;
const fields=['input','output','cacheRead','cacheWrite','reasoning'];
const iso=s=>typeof s==='string' && /(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));
const rank={agy:1,receipt:2,api:3};

// Only this projection may leave the adapter. Transcript fields are observed
// components, never proof of non-overlap, actual route, or billable totals.
export function parseEvent(row,feed){
  if(!object(row))return {skip:'invalid'};
  const native=feed.kind==='agy';
  if(native && row.type!=='PLANNER_RESPONSE')
    return {skip:['USER_INPUT','TOOL_RESPONSE'].includes(row.type) && !('usage' in row || 'input_tokens' in row)?'notMetered':'unknown'};
  if(!native && row.schemaVersion!==1)return {skip:'unknown'};
  const semantics=native?'delta':row.semantics;
  if(semantics==='context')return {skip:'context'};
  if(!['delta','cumulative'].includes(semantics))return {skip:'unknown'};
  const observedAt=iso(row.observedAt)?new Date(row.observedAt).toISOString():null;
  if(feed.since && (!observedAt || Date.parse(observedAt)<feed.since || Date.parse(observedAt)>Date.now()))return {skip:'outsideWindow'};
  const u=native?{input:row.input_tokens,output:row.output_tokens,cacheRead:row.cache_read_tokens,
    cacheWrite:row.cache_write_tokens,reasoning:row.reasoning_tokens}:row.usage;
  if(!object(u) || !integer(u.input) || !integer(u.output) ||
    fields.some(f=>u[f]!=null&&!integer(u[f])))return {skip:'invalid'};
  const usage=Object.fromEntries(fields.map(f=>[f,u[f]??null]));
  const session=hash(feed.session);
  const request=native?row.request_id:row.providerRequestId;
  const local=native?row.step_index:row.eventKey;
  let eventKey,series=null,seq=null;
  if(semantics==='cumulative'){
    if(feed.secondary||feed.since||feed.window==='new')return {skip:'noBaseline'};
    if(!opaque(row.counterId)||!opaque(row.generation)||!integer(row.sequence))return {skip:'noCounter'};
    series=hash([feed.account,session,row.counterId,row.generation]);
    seq=row.sequence;
    eventKey=hash(['counter',series,seq]);
  }else if(opaque(request)){
    eventKey=hash(['request',feed.account,request]);
  }else{
    if(!(native?integer(local):opaque(local)))return {skip:'noId'};
    if(feed.secondary)return {skip:'unlinked'};
    eventKey=hash(['record',feed.account,session,feed.kind,local]);
  }
  const model=native?row.model:row.requestedModel;
  // An explicit, inclusive total is required for settlement.
  const total=!native && integer(row.totalTokens) && row.totalTokens>=u.input+u.output?row.totalTokens:null;
  if(!native && row.totalTokens!=null && total===null)return {skip:'invalid'};
  return {eventKey,semantics,series,seq,usage,total,session,observedAt,parserVersion,
    requestedModel:opaque(model)?hash(model):null,
    actualModel:!native&&opaque(row.actualModel)?hash(row.actualModel):null,
    quality:native?'observed-components':'reported',rank:rank[feed.kind],source:feed.kind};
}
const MAX=512*1024;
const LIMIT=256*1024;
function chunk(fd,start,n){
  const b=Buffer.alloc(n);
  check(fs.readSync(fd,b,0,n,start)===n,'STALE_DATA');
  return b;
}
function marker(fd,end){
  const n=Math.min(4096,end);
  return createHash('sha256').update(chunk(fd,0,n)).update(chunk(fd,end-n,n)).digest('hex');
}
export function fileKey(file){
  check(typeof file==='string' && /^[a-z]:[\\/]/i.test(file) && !file.slice(2).includes(':') &&
    path.isAbsolute(file) && file===path.resolve(file) && /\.jsonl$/i.test(file),'POLICY_DENIED');
  return hash(file);
}
function withFile(file,fn){
  check(fs.realpathSync.native(file)===file,'POLICY_DENIED');
  const st=fs.lstatSync(file,{bigint:true});
  check(st.isFile() && st.nlink===1n,'POLICY_DENIED');
  const fd=fs.openSync(file,'r');
  try{
    const cur=fs.fstatSync(fd,{bigint:true});
    check(cur.dev===st.dev && cur.ino===st.ino,'STALE_DATA');
    return fn(fd,Number(cur.size),hash([String(cur.dev),String(cur.ino),String(cur.birthtimeNs)]));
  }finally{fs.closeSync(fd)}
}
// A new-only grant starts at EOF without reading prior content.
export function atEnd(file){
  return withFile(file,(fd,size,identity)=>({identity,offset:size,parserVersion,origin:size}));
}
export function readBatch(file,feed,onRecord){
  check(fileKey(file)===feed.fileHash,'AUTH_REQUIRED');
  return withFile(file,(fd,size,identity)=>{
    const old=feed.cursor??{};
    const origin=old.origin??0;
    let pos=old.offset??0,discard=old.discard??false;
    const changed=old.identity && (identity!==old.identity || pos>size || old.parserVersion!==parserVersion ||
      (old.marker && markerAt(pos)!==old.marker));
    function markerAt(end){
      if(!origin)return marker(fd,end);
      const n=Math.min(4096,end-origin);
      return createHash('sha256').update(chunk(fd,end-n,n)).digest('hex');
    }
    if(changed){
      check(feed.window!=='new','STALE_DATA');
      pos=0;discard=false;
    }
    const data=chunk(fd,pos,Math.min(size-pos,MAX));
    let i=0;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    while(i<data.length){
      const j=data.indexOf(10,i);
      if(j===-1){
        if(discard||data.length-i>LIMIT){
          if(!discard)onRecord({skip:'oversized'});
          discard=true;i=data.length;
        }
        break;
      }
      if(discard)discard=false;
      else if(j-i>LIMIT)onRecord({skip:'oversized'});
      else {
        let record;
        try{
          const line=decoder.decode(data.subarray(i,j)).trim();
          if(line)record=parseEvent(JSON.parse(line),feed);
        }catch{record={skip:'malformed'}}
        if(record)onRecord(record);
      }
      i=j+1;
    }
    const offset=pos+i;
    return {cursor:{identity,offset,marker:markerAt(offset),origin,discard,parserVersion},
      reset:Boolean(changed),more:pos+data.length<size,partial:discard||i<data.length};
  });
}
