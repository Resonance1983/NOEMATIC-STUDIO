import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {assertLocalPath,check,getSetting,homes,transaction} from './db.mjs';
import {collectionPolicy,requireBoundProject} from './policy.mjs';
import {completeExtraction} from './coldstart.mjs';

export const MAX_QUEUE_ITEMS=500,MAX_QUEUE_BYTES=4*1024*1024,DEFAULT_TTL_MS=7*24*3600*1000,
  LEASE_MS=75000,BASE_BACKOFF_MS=1000,MAX_BACKOFF_MS=3600000,MAX_ATTEMPTS=8;
const keys=new WeakMap();
const channels=['primary','private_backup'];
const iso=ms=>new Date(ms).toISOString();
const clock=options=>new Date(options.nowFn?.()??Date.now()).getTime();
const offline=()=>({ok:false,errorCode:'NETWORK_DISABLED'});

function dpapi(op,data) {
  if(process.platform!=='win32') {
    check(process.env.STUDIO_V4_TEST_KEY==='1','DPAPI_UNAVAILABLE');
    return data;
  }
  try {
    const script=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security;
$data=[Convert]::FromBase64String($env:STUDIO_DPAPI_DATA);
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser;
if ($env:STUDIO_DPAPI_OP -eq 'protect') { $result=[Security.Cryptography.ProtectedData]::Protect($data,$null,$scope) }
else { $result=[Security.Cryptography.ProtectedData]::Unprotect($data,$null,$scope) };
[Convert]::ToBase64String($result)`;
    return Buffer.from(execFileSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',script],{env:{SystemRoot:process.env.SystemRoot,STUDIO_DPAPI_OP:op,STUDIO_DPAPI_DATA:data.toString('base64')},
        windowsHide:true,timeout:15000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim(),'base64');
  } catch {check(false,'DPAPI_FAILED');}
}
function dataKey(db,{create=false}={}) {
  if(keys.has(db)) return keys.get(db);
  // The database write lock also serializes first key creation across processes.
  return transaction(db,()=>{
    const file=path.join(homes.get(db),'collector.key');
    let key;
    if(fs.existsSync(file)) {
      assertLocalPath(file);
      const st=fs.lstatSync(file);
      check(st.isFile()&&st.nlink===1&&st.size<=16384,'UNSAFE_PATH');
      key=dpapi('unprotect',fs.readFileSync(file));
    } else {
      check(create&&!db.prepare('SELECT 1 FROM collector_queue WHERE length(payload_enc)>0 LIMIT 1').get(),'COLLECTOR_KEY_MISSING');
      key=randomBytes(32);
      fs.writeFileSync(file,dpapi('protect',key),{mode:0o600,flag:'wx'});
    }
    check(key.length===32,'INVALID_COLLECTOR_KEY');
    keys.set(db,key);
    return key;
  });
}
function encrypt(db,envelope) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',dataKey(db,{create:true}),iv);
  const bytes=Buffer.concat([cipher.update(JSON.stringify(envelope),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
}
function decrypt(db,row) {
  const bytes=Buffer.from(row.payload_enc);
  check(row.key_ver===1&&bytes.length>=28,'INVALID_QUEUE_PAYLOAD');
  const decipher=createDecipheriv('aes-256-gcm',dataKey(db),bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
}
export function decryptQueuePayloadForTest(db,row) {return decrypt(db,row).job.payload;}

// Used both at admission and immediately before each transport invocation.
export function collectorPolicy(db,job) {
  check(!getSetting(db,'paused'),'COLLECTION_PAUSED');
  check(['perf','pref','extract'].includes(job.kind),'INVALID_COLLECTOR_KIND');
  let policy;
  if(job.projectId!=null||job.projectRoot!=null) {
    const root=job.projectRoot??db.prepare('SELECT root_path FROM projects WHERE id=?').get(job.projectId)?.root_path;
    const project=requireBoundProject(db,root);
    check(job.projectId==null||project.id===job.projectId,'UNBOUND_PROJECT');
    policy={...collectionPolicy(project),projectId:project.id,privacyMode:project.privacy_mode};
    check(policy.privacyClass&&(job.kind==='perf'?policy.perf:job.kind==='pref'?policy.pref:policy.perf||policy.pref),'COLLECTION_DISABLED');
  } else {
    check(['standard','project_only'].includes(job.privacyClass),'INVALID_PRIVACY_CLASS');
    policy={privacyClass:job.privacyClass,privacyMode:job.privacyClass==='project_only'?'private':'standard',projectId:null,perf:true,pref:true,allowedChannels:channels};
  }
  // Explicitly private jobs retain their original restriction even after a policy upgrade.
  if(job.privacyClass==='project_only'||policy.privacyClass==='project_only') {
    policy.privacyClass='project_only';policy.allowedChannels=['private_backup'];policy.privacyMode='private';
  }
  return policy;
}
function endpoints(db) {
  const apis=getSetting(db,'apis')??{};
  return {primary:apis.primary??{},private_backup:apis.privateBackup??{}};
}
function prepareJob(db,job) {
  const policy=collectorPolicy(db,job);
  check(job.payload!==undefined,'INVALID_QUEUE_PAYLOAD');
  return {job:{kind:job.kind,projectId:policy.projectId,privacyClass:policy.privacyClass,payload:job.payload,
    batchId:job.batchId??null,eventId:job.eventId??null},allowedChannels:policy.allowedChannels,
    endpoints:endpoints(db),policyRev:getSetting(db,'policyRev'),endpointRev:getSetting(db,'endpointRev')};
}
function reverify(db,envelope,options={}) {
  const policy=collectorPolicy(db,envelope.job);
  envelope.allowedChannels=envelope.allowedChannels.filter(channel=>policy.allowedChannels.includes(channel));
  envelope.job.privacyClass=policy.privacyClass;
  check(envelope.allowedChannels.length,'COLLECTION_DISABLED');
  const current=endpoints(db);
  for(const channel of envelope.allowedChannels) {
    const before=envelope.endpoints[channel],after=current[channel];
    if((before.endpoint??'')===''&&before.status!=='online'&&options.allowInitialEndpoint===true) {
      envelope.endpoints[channel]={...after};
    } else check((before.endpoint??'')===(after.endpoint??'')&&
      !(before.status==='online'&&after.status!=='online'),'ENDPOINT_CHANGED');
  }
  if(envelope.job.batchId) check(envelope.job.kind==='extract'&&db.prepare("SELECT 1 FROM import_batches WHERE id=? AND layer=2 AND status='active'").get(envelope.job.batchId),'BATCH_REVERTED');
  return {policy,current};
}
async function deliver(db,envelope,options,{stillClaimed=()=>true,persist=()=>{}}={}) {
  let errorCode='ENDPOINT_UNAVAILABLE';
  for(const channel of channels) {
    // Serialize final policy/endpoint checks with initiation of each transport call.
    // No database transaction is held while awaiting an asynchronous transport.
    let attempt;
    do {
      attempt=transaction(db,()=>{
        if(!stillClaimed()) return {lost:true};
        const previousClass=envelope.job.privacyClass;
        const previousEndpoints=JSON.stringify(envelope.endpoints);
        const {current}=reverify(db,envelope,options);
        if(previousEndpoints!==JSON.stringify(envelope.endpoints)) persist();
        if(previousClass!==envelope.job.privacyClass) {
          // Commit the new restriction before starting transport, even if the
          // process subsequently dies during the call.
          persist();
          return {narrowed:true};
        }
        if(!envelope.allowedChannels.includes(channel)) return null;
        const meta=current[channel];
        if(options.allowUnconfiguredInTest!==true&&(meta.status!=='online'||typeof meta.endpoint!=='string'||!meta.endpoint.trim())) return null;
        try {return {pending:(options.transport??offline)(channel,meta,envelope.job.payload)};}
        catch {return {failed:true};}
      });
    } while(attempt?.narrowed);
    if(attempt?.lost) return {ok:false,errorCode:'LEASE_LOST'};
    if(!attempt) continue;
    if(attempt.failed) {errorCode='TRANSPORT_FAILED';continue;}
    try {
      const result=await attempt.pending;
      if(result?.ok===true) return {ok:true,channelUsed:channel,data:result.data};
      errorCode=result?.errorCode==='NETWORK_DISABLED'?'NETWORK_DISABLED':'TRANSPORT_FAILED';
    } catch {errorCode='TRANSPORT_FAILED';}
  }
  return {ok:false,errorCode:options.transport?errorCode:'NETWORK_DISABLED'};
}
function enqueue(db,envelope,options) {
  return transaction(db,()=>{
    reverify(db,envelope,options);
    const time=clock(options),id=randomUUID();
    db.prepare('DELETE FROM collector_queue WHERE expires_at<=?').run(iso(time));
    const {n,bytes}=db.prepare('SELECT count(*) n,coalesce(sum(length(payload_enc)),0) bytes FROM collector_queue').get();
    const payload=encrypt(db,envelope);
    check(n<(options.maxItems??MAX_QUEUE_ITEMS)&&bytes+payload.length<=(options.maxBytes??MAX_QUEUE_BYTES),'QUEUE_CAPACITY_EXCEEDED');
    db.prepare('INSERT INTO collector_queue VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,envelope.job.eventId,envelope.job.privacyClass,
      JSON.stringify(envelope.allowedChannels),payload,1,envelope.policyRev,envelope.endpointRev,0,null,null,
      iso(time+(options.ttlMs??DEFAULT_TTL_MS)),'queued',iso(time));
    return {id,queued:true,status:'queued',allowedChannels:envelope.allowedChannels};
  });
}
export function enqueueJob(db,job,options={}) {return enqueue(db,prepareJob(db,job),options);}
export async function submitOrEnqueue(db,job,options={}) {
  const envelope=transaction(db,()=>prepareJob(db,job));
  if(options.enqueueOnly) return enqueue(db,envelope,options);
  const result=await deliver(db,envelope,options);
  if(result.ok) return {...result,queued:false};
  return {...enqueue(db,envelope,options),ok:false,errorCode:result.errorCode};
}
export function arbiterStatus(db) {
  const counts={queued:0,delivering:0,failed:0,revoked:0,expired:0};
  for(const row of db.prepare('SELECT status,count(*) n FROM collector_queue GROUP BY status').all()) {
    if(Object.hasOwn(counts,row.status)) counts[row.status]=row.n;
  }
  return {...counts,totalBytes:db.prepare('SELECT coalesce(sum(length(payload_enc)),0) n FROM collector_queue').get().n,
    maxItems:MAX_QUEUE_ITEMS,maxBytes:MAX_QUEUE_BYTES,keyVersion:1,dpapiProtected:process.platform==='win32',
    policyRev:getSetting(db,'policyRev'),endpointRev:getSetting(db,'endpointRev')};
}
function wipe(db,id,status,lease) {
  return db.prepare("UPDATE collector_queue SET status=?,payload_enc=?,lease_until=NULL,next_retry_at=NULL WHERE id=? AND status='delivering' AND lease_until=?")
    .run(status,Buffer.alloc(0),id,lease).changes;
}
export async function drainQueue(db,options={}) {
  const stats={paused:!!getSetting(db,'paused'),attempted:0,delivered:0,failed:0,revoked:0,expired:0};
  if(stats.paused) return stats;
  const time=clock(options),at=iso(time),maxAttempts=options.maxAttempts??MAX_ATTEMPTS;
  const limit=options.limit??MAX_QUEUE_ITEMS;
  check(Number.isSafeInteger(limit)&&limit>=0&&Number.isSafeInteger(maxAttempts)&&maxAttempts>0,'INVALID_INPUT');
  const rows=transaction(db,()=>{
    stats.expired=db.prepare("UPDATE collector_queue SET status='expired',payload_enc=?,lease_until=NULL,next_retry_at=NULL WHERE expires_at<=? AND status IN ('queued','failed','delivering')").run(Buffer.alloc(0),at).changes;
    db.prepare("UPDATE collector_queue SET status='queued',lease_until=NULL WHERE status='delivering' AND lease_until<=?").run(at);
    return db.prepare("SELECT id FROM collector_queue WHERE status IN ('queued','failed') AND attempts<? AND (next_retry_at IS NULL OR next_retry_at<=?) AND (lease_until IS NULL OR lease_until<=?) ORDER BY created_at,id LIMIT ?").all(maxAttempts,at,at,limit);
  });
  for(const {id} of rows) {
    if(getSetting(db,'paused')) {stats.paused=true;break;}
    const claimTime=clock(options),claimAt=iso(claimTime),lease=iso(claimTime+(options.leaseMs??LEASE_MS));
    // Claim only immediately before delivery so a slow first job cannot exhaust
    // the leases of subsequent jobs. The UPDATE is atomic across drainers.
    const row=db.prepare("UPDATE collector_queue SET status='delivering',lease_until=? WHERE id=? AND status IN ('queued','failed') AND attempts<? AND (next_retry_at IS NULL OR next_retry_at<=?) AND (lease_until IS NULL OR lease_until<=?) AND expires_at>? RETURNING *")
      .get(lease,id,maxAttempts,claimAt,claimAt,claimAt);
    if(!row) continue;
    const owns=()=>!!db.prepare("SELECT 1 FROM collector_queue WHERE id=? AND status='delivering' AND lease_until=? AND lease_until>? AND expires_at>?").get(row.id,lease,iso(clock(options)),iso(clock(options)));
    if(!owns()) continue;
    let envelope,result;
    try {
      envelope=decrypt(db,row);
      const persist=()=>{
        db.prepare('UPDATE collector_queue SET privacy_class=?,allowed_channels_json=?,payload_enc=? WHERE id=? AND lease_until=?')
          .run(envelope.job.privacyClass,JSON.stringify(envelope.allowedChannels),encrypt(db,envelope),row.id,lease);
      };
      transaction(db,()=>{reverify(db,envelope,options);persist();});
      stats.attempted++;
      result=await deliver(db,envelope,options,{stillClaimed:owns,persist});
      if(!owns()) continue;
      if(result.ok) {
        stats.delivered+=transaction(db,()=>{
          if(!owns()) return 0;
          reverify(db,envelope,options);
          if(envelope.job.kind==='extract'&&envelope.job.batchId) completeExtraction(db,envelope.job,result.data);
          return db.prepare('DELETE FROM collector_queue WHERE id=? AND lease_until=?').run(row.id,lease).changes;
        });
        continue;
      }
    } catch(error) {
      if(error.studioCode==='COLLECTION_PAUSED') {
        stats.paused=true;
        if(result?.ok) stats.revoked+=wipe(db,row.id,'revoked',lease);
        else db.prepare("UPDATE collector_queue SET status='queued',lease_until=NULL WHERE id=? AND lease_until=?").run(row.id,lease);
      } else stats.revoked+=wipe(db,row.id,'revoked',lease);
      continue;
    }
    const attempts=row.attempts+1,backoff=Math.min(options.maxBackoffMs??MAX_BACKOFF_MS,(options.baseBackoffMs??BASE_BACKOFF_MS)*2**(attempts-1));
    stats.failed+=db.prepare('UPDATE collector_queue SET status=?,attempts=?,next_retry_at=?,lease_until=NULL,privacy_class=?,allowed_channels_json=?,payload_enc=? WHERE id=? AND lease_until=?')
      .run(attempts>=maxAttempts?'failed':'queued',attempts,iso(clock(options)+backoff),envelope.job.privacyClass,JSON.stringify(envelope.allowedChannels),encrypt(db,envelope),row.id,lease).changes;
  }
  return stats;
}
export function purgeQueue(db,{status='all'}={}) {
  check(['all','queued','delivering','failed','revoked','expired'].includes(status),'INVALID_QUEUE_STATUS');
  return {removed:db.prepare('DELETE FROM collector_queue WHERE ?=\'all\' OR status=?').run(status,status).changes};
}
export function revokeBatchQueue(db,batchId) {
  for(const row of db.prepare('SELECT * FROM collector_queue WHERE length(payload_enc)>0').all()) {
    if(decrypt(db,row).job.batchId===batchId) db.prepare("UPDATE collector_queue SET status='revoked',payload_enc=?,lease_until=NULL,next_retry_at=NULL WHERE id=?").run(Buffer.alloc(0),row.id);
  }
}
