import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {getSetting,migrateFromS2,openV4Db,setSetting,sha,verifyPrivateHome,withIdempotentTx,safeText} from './db.mjs';
import {bindProject,checkGitAction,checkWriteBoundary,evaluatePolicy,resolveProjectIdentity,setProjectPrivacy} from './policy.mjs';
import {canonicalHostKey,displayHostName,computeModelScore,modelScores,recordRatingEvent,recommendTeam,revokeRatingEvent,summarizeProjectRoles,resolveEffectiveScore} from './scoring.mjs';
import {callTool,decidePreference} from './mcp.mjs';
import {applyConnection,previewConnection,uninstallConnection,verifyConnection,detectHostEnvironment,detectAllHosts} from './global-connect.mjs';
import {maskApiKey,getSecretStatus,getApiKey,setApiKey,clearApiKey,testApiEndpoint,validateApiEndpoint,createLiveExtractorTransport} from './secrets.mjs';
import {arbiterStatus,enqueueJob,submitOrEnqueue,drainQueue,purgeQueue,decryptQueuePayloadForTest} from './arbiter.mjs';
import {normalizeModelRef,redactText,previewUsageImport,importUsageBatch,previewExtraction,previewLocalSnippets,runExtractionBatch,quickCalibrate,listImportBatches,revertImportBatch} from './coldstart.mjs';
import {createDispatcher} from './daemon.mjs';
import {setGuards} from './guards.mjs';
import {readCodexLocalQuota,refreshConnectedQuotas} from './quotas.mjs';

if(process.platform!=='win32') process.env.STUDIO_V4_TEST_KEY='1';

const lab=fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.STUDIO_TEST_ROOT||os.tmpdir(),'studio-v4-test-')));
const home=path.join(lab,'private'),root=path.join(lab,'project'),other=path.join(lab,'other');
fs.mkdirSync(root);fs.mkdirSync(other);
fs.writeFileSync(path.join(root,'plan.md'),'synthetic plan');
const gitMeta=path.join(lab,'git-meta');
fs.mkdirSync(gitMeta);
fs.writeFileSync(path.join(gitMeta,'HEAD'),'0123456789abcdef0123456789abcdef01234567\n');
fs.writeFileSync(path.join(root,'.git'),'gitdir: '+gitMeta+'\n');
fs.writeFileSync(path.join(other,'.git'),'gitdir: '+gitMeta+'\n');
let db,project,second;
const code=(fn,expected)=>assert.throws(fn,{studioCode:expected});
const tool=(name,args)=>callTool(db,name,args,'codex');
const rating=(eventId,modelId,score,options={})=>recordRatingEvent(db,{eventId,modelId,items:[{dimId:'code',score}],...options});
const count=table=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
function runProtocol(relative,args,requests) {
  const result=spawnSync(process.execPath,[fileURLToPath(new URL(relative,import.meta.url)),...args],{
    input:requests.map(q=>typeof q==='string'?q:JSON.stringify(q)).join('\n')+'\n',encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,windowsHide:true
  });
  assert.equal(result.status,0,result.stderr||String(result.error));
  return result.stdout.trim().split('\n').map(line=>JSON.parse(line));
}
try {
  await test('WAL, security, receipts and read-only S2 snapshot migration',()=>{
    code(()=>verifyPrivateHome('relative',{create:true}),'UNSAFE_PATH');
    code(()=>verifyPrivateHome('\\\\server\\share',{create:true}),'UNSAFE_PATH');
    db=openV4Db(home);
    const shared=path.join(lab,'shared');
    fs.mkdirSync(shared,{mode:0o755});
    code(()=>verifyPrivateHome(shared),'PRIVATE_DIRECTORY_REQUIRED');
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
    assert.equal(db.prepare('PRAGMA trusted_schema').get().trusted_schema,0);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
    assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,5000);
    assert.equal(count('dimensions'),7);assert.equal(count('auth_sources'),8);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n,19);
    const alias=path.join(lab,'alias');
    fs.symlinkSync(home,alias,process.platform==='win32'?'junction':'dir');
    code(()=>verifyPrivateHome(alias),'UNSAFE_PATH');
    fs.unlinkSync(alias);
    fs.writeFileSync(path.join(home,'unexpected'),'fixture',{mode:0o600});
    code(()=>verifyPrivateHome(home),'UNSAFE_PATH');
    fs.unlinkSync(path.join(home,'unexpected'));
    code(()=>verifyPrivateHome(home,{projectRoots:[lab]}),'STORAGE_PROJECT_OVERLAP');
    const reader=openV4Db(home,{readOnly:true});
    try {
      reader.exec('BEGIN');
      assert.equal(getSetting(reader,'paused'),false);
      setSetting(db,'paused',true);
      assert.equal(getSetting(reader,'paused'),false);
      reader.exec('COMMIT');
      assert.equal(getSetting(reader,'paused'),true);
      setSetting(db,'paused',false);
    } finally {reader.close();}
    let calls=0;
    const result=()=>withIdempotentTx(db,'test','request',{secret:'synthetic-secret'},()=>{calls++;return {secret:'synthetic-secret'};});
    assert.deepEqual(result(),{ok:true});assert.deepEqual(result(),{ok:true});assert.equal(calls,1);
    assert(!db.prepare("SELECT result_json FROM receipts WHERE scope='test'").get().result_json.includes('synthetic-secret'));
    code(()=>withIdempotentTx(db,'test','request',{secret:'different'},()=>{}),'REQUEST_CONFLICT');
    const source=path.join(lab,'studio-v3.sqlite');
    const legacy=new DatabaseSync(source);
    const identity=resolveProjectIdentity(other);
    legacy.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,body TEXT)');
    legacy.prepare('INSERT INTO projects VALUES(?,?)').run(identity.projectId,JSON.stringify({worktree:identity.worktreeFp,history:[{id:'legacy-handoff',version:1,parent:0,goal:'legacy',architecture:'local',done:'done',open:'open',next:'next',at:'2026-01-01T00:00:00Z',hashes:[]}],notes:[{id:'legacy-note',revision:1,title:'legacy',body:'fixture'}],hub:{events:[{id:'legacy-rating',model:'legacy-model',host:'codex',dimension:'代码质量',value:9,at:0}]}}));
    legacy.close();
    const before=sha(fs.readFileSync(source)),mtime=fs.statSync(source).mtimeMs;
    const first=migrateFromS2(source,home);
    assert.equal(sha(fs.readFileSync(first.snapshot)),before);
    migrateFromS2(source,home);
    assert.equal(sha(fs.readFileSync(source)),before);assert.equal(fs.statSync(source).mtimeMs,mtime);
    assert.equal(count('handoffs'),1);assert.equal(count('notes'),1);assert.equal(count('rating_events'),1);
    code(()=>tool('studio_resume',{projectRoot:other}),'UNBOUND_PROJECT');
  });
  await test('explicit binding, worktree identity and privacy propagation',()=>{
    code(()=>tool('studio_resume',{projectRoot:root}),'UNBOUND_PROJECT');
    assert.deepEqual(tool('studio_resume',{}).boundProjects,[]);
    code(()=>bindProject(db,root),'BIND_CONFIRMATION_REQUIRED');
    project=bindProject(db,root,{confirm:true});
    second=bindProject(db,other,{confirm:true});
    assert.notEqual(project.id,second.id);assert.notEqual(project.worktree_fp,second.worktree_fp);
    assert.equal(project.privacy_mode,'standard');assert.equal(project.collect_perf,1);assert.equal(project.collect_pref,1);
    setProjectPrivacy(db,project.id,{collectPref:false});
    const silent=setProjectPrivacy(db,project.id,{privacyMode:'silent'});
    assert.deepEqual([silent.collect_perf,silent.collect_pref,silent.saved_perf,silent.saved_pref],[0,0,1,0]);
    code(()=>tool('studio_capture',{projectRoot:root,eventId:'silent',modelId:'m',items:[{dimId:'code',score:90}]}),'COLLECTION_DISABLED');
    const restored=setProjectPrivacy(db,project.id,{privacyMode:'private',collectPref:true});
    assert.deepEqual([restored.collect_perf,restored.collect_pref],[1,1]);
    const capture=tool('studio_capture',{projectRoot:root,eventId:'private',modelId:'m',preferenceCandidate:{text:'synthetic private preference'}});
    assert.deepEqual(capture.allowedChannels,['private_backup']);
    decidePreference(db,{id:capture.preferenceId,status:'active'});
    assert.equal(tool('studio_resume',{projectRoot:root}).preferences[0].privacy_class,'project_only');
    assert.equal(tool('studio_resume',{projectRoot:other}).preferences.length,0);
    const privateRating=tool('studio_capture',{projectRoot:root,eventId:'private-rating',modelId:'m',items:[{dimId:'ui',score:80}]});
    assert.equal(JSON.parse(db.prepare('SELECT summary FROM rating_events WHERE event_id=?').get(privateRating.rating.eventId).summary).privacyClass,'project_only');
    setSetting(db,'paused',true);
    code(()=>tool('studio_capture',{projectRoot:root,eventId:'paused',modelId:'m',preferenceCandidate:'fixture'}),'COLLECTION_PAUSED');
    setSetting(db,'paused',false);
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});
  });
  await test('six-tier policy contract boundaries',()=>{
    const contractDir=path.join(root,'.agents','agy-studio');
    fs.mkdirSync(contractDir,{recursive:true});
    fs.writeFileSync(path.join(contractDir,'contract.json'),JSON.stringify({boundaries:{forbiddenWriteRoots:['protected']},lanes:{protectedPaths:['plan.md']},git:{allowPush:false,blockDestructiveReset:true},roles:{executor:{model:'locked',host:'codex'}}}));
    const policy=evaluatePolicy({projectDir:root,globalGuards:{git:{allowPush:true,blockDestructiveReset:false},roles:{executor:{model:'other'}}},stageApproval:{git:{allowPush:true}}});
    assert.equal(checkWriteBoundary(policy,'protected/file').allowed,false);
    assert.equal(checkWriteBoundary(policy,'plan.md').allowed,false);
    assert.equal(checkWriteBoundary(policy,'ordinary.txt').allowed,true);
    assert.equal(checkGitAction(policy,'git push origin main').allowed,false);
    assert.equal(checkGitAction(policy,'git reset --hard HEAD').allowed,false);
    assert.equal(policy.roles.executor.model,'locked');
  });
  await test('scoring buckets, effort, splits, revocation and authority outage',()=>{
    assert.deepEqual(getSetting(db,'weights'),{authority:40,recent:20,history:40});
    assert.deepEqual(getSetting(db,'effortWeights'),{High:100,Medium:70,Low:45,unknown:60});
    for(let i=0;i<6;i++) rating('est-'+i,'established',90,{effort:'High',observedAt:new Date(2026,0,i+1).toISOString()});
    rating('import','established',60,{origin:'import',observedAt:'2027-01-01T00:00:00Z'});
    const score=computeModelScore(db,'established','code');
    assert.equal(score.buckets.recent.samples,5);assert.equal(score.buckets.history.samples,2);
    assert.equal(score.buckets.recent.score,90);assert.equal(score.preliminary,false);
    rating('outlier','outlier',100);
    assert.equal(computeModelScore(db,'outlier').preliminary,true);
    assert.equal(db.prepare("SELECT effort FROM rating_events WHERE event_id='outlier'").get().effort,'unknown');
    rating('weighted-high','weighted',100,{effort:'High'});
    rating('weighted-low','weighted',0,{effort:'Low'});
    const weighted=computeModelScore(db,'weighted','code').buckets.recent;
    assert(Math.abs(weighted.score-100/1.45)<1e-9);
    assert(Math.abs(weighted.nEff-1.45**2/(1+.45**2))<1e-9);
    rating('zero-confidence','zero-confidence',100,{items:[{dimId:'code',score:100,confidence:0}]});
    assert.equal(computeModelScore(db,'zero-confidence').total,null);
    rating('ineligible','ineligible',80,{recent_eligible:0});
    assert.equal(computeModelScore(db,'ineligible').buckets.history.samples,1);
    code(()=>recordRatingEvent(db,{eventId:'invalid',modelId:'m',items:[{dimId:'code',score:90,splitWeight:.3}]}),'INVALID_SPLIT_WEIGHT');
    recordRatingEvent(db,{eventId:'split',modelId:'split',effort:'Low',items:[{dimId:'code',score:80,splitWeight:.4},{dimId:'fix',score:70,splitWeight:.6}]});
    assert.equal(computeModelScore(db,'split').total,74);
    revokeRatingEvent(db,'split');
    assert.equal(computeModelScore(db,'split').total,null);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM model_ratings WHERE event_id='split' AND revoked=1").get().n,2);
    db.prepare("UPDATE auth_sources SET status='healthy' WHERE id='swebench'").run();
    db.prepare("INSERT INTO auth_scores(model_id,source_id,score,verified) VALUES('established','swebench',85,1)").run();
    const auth=computeModelScore(db,'established','code').buckets.authority;
    assert.equal(auth.score,85);assert.equal(auth.authConf,.6);assert.equal(auth.skippedSources.length,2);
    db.prepare("UPDATE auth_sources SET status='offline' WHERE id='swebench'").run();
    assert.equal(computeModelScore(db,'established','code').buckets.authority.score,null);
  });
  await test('Manager lock, independent auditor, confidence ranking, subagents',()=>{
    const hosts=[{host:'codex',connected:true,left_5h:80,left_week:80}];
    const models=[{modelId:'established',host:'codex'},{modelId:'outlier',host:'codex'}];
    const unavailable=recommendTeam(db,project.id,{models,hosts});
    assert.equal(unavailable.executor.reason,'LOCKED_MODEL_UNAVAILABLE');
    const locked=recommendTeam(db,project.id,{models:[...models,{modelId:'locked',host:'codex'}],hosts});
    assert.equal(locked.executor.modelId,'locked');assert.notEqual(locked.auditor.modelId,'locked');
    const recommended=recommendTeam(db,second.id,{models,hosts});
    assert.equal(recommended.executor.modelId,'established');assert.notEqual(recommended.executor.modelId,recommended.auditor.modelId);
    for(const [id,role,model] of [['run1','executor','Alpha'],['run2','executor','Alpha'],['run3','tester','Alpha'],['run4','tester','Beta']])
      db.prepare('INSERT INTO role_runs(id,project_id,role,actual_model,created_at) VALUES(?,?,?,?,?)').run(id,project.id,role,model,'2026-01-01');
    const summary=summarizeProjectRoles(db,project.id);
    assert.equal(summary.recordedRoles.find(r=>r.role==='executor').displayName,'Alpha × 2');
    assert.equal(summary.recordedRoles.find(r=>r.role==='tester').displayName,'多个子Agent');
    assert.equal(summary.unrecordedRoles.length,4);
  });
  await test('six-tool global MCP handshake, CRUD, conflicts and privacy',()=>{
    const rpc=(id,method,params)=>({jsonrpc:'2.0',id,method,params});
    const call=(id,name,args)=>rpc(id,'tools/call',{name,arguments:args});
    const requests=[rpc(1,'initialize',{protocolVersion:'2025-06-18'}),rpc(2,'tools/list'),
      call(3,'studio_resume',{projectRoot:lab}),
      call(4,'studio_handoff_save',{projectRoot:root,parentVersion:0,goal:'fixture',files:['plan.md']}),
      call(5,'studio_resume',{projectRoot:root}),
      call(6,'studio_note_save',{projectRoot:root,revision:0,title:'fixture',body:'note'}),
      call(7,'studio_notes',{projectRoot:root}),
      call(8,'studio_models',{projectRoot:root}),
      call(9,'studio_capture',{projectRoot:root,eventId:'mcp-event',modelId:'mcp-model',items:[{dimId:'code',score:90}]}),
      call(10,'studio_handoff_save',{projectRoot:root,parentVersion:1,goal:'api_key=synthetic-secret'}),
      call(11,'studio_resume',{projectRoot:other})];
    const replies=runProtocol('../live/stdio.mjs',['--v4',home,'codex'],requests);
    const data=index=>JSON.parse(replies[index-1].result.content[0].text);
    assert.equal(replies[0].result.serverInfo.version,'4.6.0');assert.equal(replies[1].result.tools.length,6);
    assert.equal(data(3).code,'UNBOUND_PROJECT');
    assert.equal(data(4).version,1);assert.equal(data(5).record.goal,'fixture');
    assert.equal(data(6).revision,1);assert.equal(data(7).length,1);
    assert(Array.isArray(data(8).scores));assert.equal(data(9).rating.count,1);
    assert.equal(data(10).code,'SENSITIVE_TEXT');assert.equal(data(11).preferences.length,0);
    fs.appendFileSync(path.join(root,'plan.md'),' updated');
    fs.writeFileSync(path.join(gitMeta,'HEAD'),'fedcba9876543210fedcba9876543210fedcba98\n');
    const drift=tool('studio_resume',{projectRoot:root});
    assert.deepEqual(drift.changed,['plan.md']);assert.equal(drift.gitChanged,true);
    const unbound=path.join(lab,'unbound');fs.mkdirSync(unbound);
    setProjectPrivacy(db,project.id,{privacyMode:'silent'});
    const blocked=runProtocol('../live/stdio.mjs',['--v4',home,'codex'],[
      call(1,'studio_resume',{projectRoot:unbound}),call(2,'studio_capture',{projectRoot:root,eventId:'blocked',modelId:'m',items:[{dimId:'code',score:100}]})]);
    assert.equal(JSON.parse(blocked[0].result.content[0].text).code,'UNBOUND_PROJECT');
    assert.equal(JSON.parse(blocked[1].result.content[0].text).code,'COLLECTION_DISABLED');
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});
  });
  await test('daemon protocol, CRUD, oversized frame, single instance and shutdown',async()=>{
    const rpc=(requestId,method,params={})=>({protocolVersion:1,requestId,method,params});
    const third=path.join(lab,'third');fs.mkdirSync(third);
    const replies=runProtocol('./daemon.mjs',[home],[rpc('health','health'),rpc('bind','project.bind',{projectRoot:third,confirm:true}),
      rpc('privacy','project.privacy.set',{projectRoot:third,privacyMode:'private'}),rpc('save','handoff.save',{projectRoot:third,parentVersion:0,goal:'daemon fixture'}),
      rpc('list','handoff.list',{projectRoot:third}),'x'.repeat(512*1024+1),rpc('end','shutdown')]);
    assert.equal(replies[0].result.healthy,true);assert.equal(replies[1].result.root_path,third);
    assert.equal(replies[2].result.privacy_mode,'private');assert.equal(replies[3].result.version,1);assert.equal(replies[4].result.length,1);
    assert.equal(replies[5].error.code,'MESSAGE_TOO_LARGE');assert.equal(replies[6].result.shutdown,true);
    // A persistent empty lock file is reusable and its OS lock releases on close.
    assert.equal(runProtocol('./daemon.mjs',[home],[rpc('health2','health'),rpc('end2','shutdown')])[0].result.healthy,true);
    const daemon=fileURLToPath(new URL('./daemon.mjs',import.meta.url));
    const child=spawn(process.execPath,[daemon,home],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    const closed=once(child,'close');
    const timeout=setTimeout(()=>child.kill(),20000);
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    try {
      child.stdin.write(JSON.stringify(rpc('live','health'))+'\n');
      assert.equal(JSON.parse((await lines.next()).value).result.healthy,true);
      const duplicate=spawnSync(process.execPath,[daemon,home],{input:JSON.stringify(rpc('duplicate','shutdown'))+'\n',encoding:'utf8',timeout:12000,windowsHide:true});
      assert.notEqual(duplicate.status,0);assert.match(duplicate.stderr,/DAEMON_ALREADY_RUNNING/,JSON.stringify(fs.readdirSync(home)));
      child.stdin.end(JSON.stringify(rpc('end3','shutdown'))+'\n');
      assert.equal(JSON.parse((await lines.next()).value).result.shutdown,true);
      assert.equal((await closed)[0],0);
    } finally {
      clearTimeout(timeout);
      if(child.exitCode===null) child.kill();
      await closed;
    }
  });
  await test('Phase 2 workspace RPCs, validation, persistence and schema compatibility',()=>{
    const rpc=(requestId,method,params={})=>({protocolVersion:1,requestId,method,params});
    const at='2026-12-01T00:00:00.000Z';
    db.prepare('INSERT INTO preferences(id,status,privacy_class,category,text,source_project,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run('phase2-pref','active','project_only','workflow','original fixture',project.id,at,at);
    db.prepare('INSERT INTO preferences(id,status,privacy_class,category,text,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run('phase2-pending','pending','standard','style','pending fixture',at,at);
    db.prepare('INSERT INTO usage_entries(id,host,source,project_id,label,tokens,observed_at) VALUES(?,?,?,?,?,?,?)')
      .run('usage-1','codex','fixture',project.id,'synthetic tokens',123,at);
    db.prepare('INSERT INTO usage_entries(id,host,source,label,tokens,observed_at) VALUES(?,?,?,?,?,?)')
      .run('usage-2','claude','other','synthetic tokens',456,at);
    db.prepare("INSERT INTO auth_scores(model_id,source_id,score,verified,raw_metric,unit) VALUES('auth-only','swebench',82,1,'82','percent')").run();
    // Simulate unchanged v1 databases with the old ID-based display names.
    db.prepare("UPDATE dimensions SET name=id WHERE id='ui'").run();
    db.prepare("UPDATE auth_sources SET name=id WHERE id='swebench'").run();
    const requests=[
      rpc('p2-initial','workspace.snapshot'),
      rpc('p2-settings','settings.set',{appearance:'frost',paused:false,weights:{authority:30,recent:30,history:40},effortWeights:{High:100,Medium:70,Low:0,unknown:60},apis:{primary:{provider:'fixture',endpoint:'https://example.invalid/v1'}},apiBudget:{limit:25}}),
      rpc('p2-invalid-weights','settings.set',{appearance:'obsidian',weights:{authority:0,recent:50,history:50}}),
      rpc('p2-invalid-effort','settings.set',{effortWeights:{High:101,Medium:70,Low:0,unknown:60}}),
      rpc('p2-invalid-budget','settings.set',{apiBudget:{limit:0}}),
      rpc('p2-secret','settings.set',{apis:{primary:{name:'sk-abcdefghijklmnopqrst'}}}),
      rpc('p2-secret-key','settings.set',{apis:{primary:{apiKey:'fixture'}}}),
      rpc('p2-dimension','dimensions.add',{name:'合成维度',sources:['swebench']}),
      rpc('p2-bad-source','dimensions.add',{name:'bad',sources:['missing']}),
      rpc('p2-toggle','auth_sources.toggle',{id:'swebench',status:'online'}),
      rpc('p2-bad-toggle','auth_sources.toggle',{id:'swebench',status:'invalid'}),
      rpc('p2-team','project.team.set',{projectId:project.id,teamMode:'locked',lockedRoles:{executor:'phase2-model'}}),
      rpc('p2-role','role_runs.record',{projectRoot:root,role:'executor',host:'codex',actualModel:'phase2-model',agentLabel:'fixture',mode:'high',status:'done'}),
      rpc('p2-bad-role','role_runs.record',{projectId:project.id,role:'invalid',actualModel:'fixture'}),
      rpc('p2-unbound','project.team.set',{projectId:'missing',teamMode:'auto'}),
      rpc('p2-quota','quotas.upsert',{host:'codex',connected:true,billingKind:'subscription',left5h:0,leftWeek:null,stale:false}),
      rpc('p2-bad-quota','quotas.upsert',{host:'codex',leftWeek:101}),
      rpc('p2-quotas','quotas.list'),
      rpc('p2-usage','usage.list',{host:'codex',source:'fixture'}),
      rpc('p2-guards','guards.set',{guards:{safety:{greenMaxFiles:4},efficiency:{contextPreset:'A',softK:120,hardK:160},quality:{noSelfAudit:false}}}),
      rpc('p2-bad-guards','guards.set',{guards:{efficiency:{hardK:10}}}),
      rpc('p2-revise1','preferences.revise',{id:'phase2-pref',text:'first revision',reason:'fixture'}),
      rpc('p2-revise2','preferences.revise',{id:'phase2-pref',text:'second revision'}),
      rpc('p2-verify','preferences.verify',{id:'phase2-pref'}),
      rpc('p2-snapshot','workspace.snapshot',{projectId:project.id,dimId:'code'}),
      rpc('p2-remove','preferences.remove',{id:'phase2-pref'}),
      rpc('p2-end','shutdown')
    ];
    const replies=new Map(runProtocol('./daemon.mjs',[home],requests).map(reply=>[reply.requestId,reply]));
    const result=id=>{const reply=replies.get(id);assert.equal(reply.ok,true,JSON.stringify(reply.error));return reply.result;};
    const error=id=>{const reply=replies.get(id);assert.equal(reply.ok,false);return reply.error.code;};
    const initial=result('p2-initial');
    assert.equal(initial.dimensions.find(d=>d.id==='ui').name,'界面与审美');
    assert.equal(initial.authSources.find(s=>s.id==='swebench').name,'SWE-bench Verified');
    assert.equal(initial.diagnostics.schemaVersion,1);
    assert.equal(initial.settings.apiBudget.limit,40);
    assert.equal(initial.guards.config.quality.noSelfAudit,true);
    assert.equal(initial.guards.config.safety.globalReadonly,'work/s0-baseline');
    assert.equal(result('p2-settings').appearance,'frost');
    for(const id of ['p2-invalid-weights','p2-invalid-effort','p2-invalid-budget','p2-secret','p2-secret-key','p2-bad-source','p2-bad-toggle','p2-bad-role','p2-unbound','p2-bad-quota','p2-bad-guards']) error(id);
    const dim=result('p2-dimension');assert.match(dim.id,/^custom_\w+_[a-f0-9]{8}$/);assert.equal(dim.builtin,false);
    assert.equal(result('p2-toggle').status,'online');
    assert.equal(result('p2-team').lockedRoles.executor,'phase2-model');
    const role=result('p2-role').summary.recordedRoles.find(r=>r.role==='executor');
    assert(role.breakdown.some(b=>b.modelName==='phase2-model'&&b.model==='phase2-model'&&b.labels.includes('fixture')));
    assert.equal(result('p2-guards').guards.safety.greenMaxFiles,4);
    const quota=result('p2-quota');assert.equal(quota.left5h,0);assert.equal(quota.leftWeek,null);assert.equal(quota.stale,false);
    assert.deepEqual(result('p2-quotas'),[quota]);
    assert.deepEqual(result('p2-usage').map(u=>u.id),['usage-1']);
    assert.equal(result('p2-revise1').revisions[0].revision,1);
    assert.equal(result('p2-revise2').revisions[0].revision,2);
    assert(result('p2-verify').verifiedAt);
    const snapshot=result('p2-snapshot');
    assert.equal(snapshot.settings.appearance,'frost');assert.equal(snapshot.settings.apiBudget.limit,25);
    assert.equal(snapshot.settings.apis.primary.endpoint,'https://example.invalid/v1');
    assert(snapshot.projects.every(p=>p.rootPath&&typeof p.collectPerf==='boolean'));
    assert(snapshot.projects.find(p=>p.id===project.id).gitChanged);
    assert(snapshot.projects.find(p=>p.name==='third').gitChanged===false);
    assert(snapshot.dimensions.some(d=>d.id===dim.id));
    assert.equal(snapshot.guards.config.efficiency.hardK,160);
    assert.equal(snapshot.guards.config.quality.noSelfAudit,true);
    assert.equal(snapshot.models.find(m=>m.id==='auth-only').host,'Unknown');
    assert.equal(snapshot.models.find(m=>m.id==='auth-only').authScores.swebench.verified,true);
    assert.equal(snapshot.models.find(m=>m.id==='phase2-model').host,'Codex');
    assert(!snapshot.models.some(m=>m.id==='split'));
    assert(snapshot.models.every(m=>Object.hasOwn(m.byDim,dim.id)));
    assert(snapshot.preferences.pending.some(p=>p.id==='phase2-pending'));
    assert.deepEqual(snapshot.preferences.history.find(p=>p.id==='phase2-pref').revisions.map(r=>r.revision),[2,1]);
    assert.equal(snapshot.usage.length,2);
    assert.equal(result('p2-remove').removed,true);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM preference_revisions WHERE preference_id='phase2-pref'").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM preferences WHERE id='phase2-pref'").get().n,0);
    assert.equal(result('p2-end').shutdown,true);
  });
  await test('JSON and TOML preview, conflict, install, rollback and uninstall',()=>{
    for(const host of ['antigravity','claude','codex']) {
      const dir=path.join(lab,host);fs.mkdirSync(dir);
      const toml=host==='codex';
      const targetPaths={configPath:path.join(dir,toml?'config.toml':'mcp_config.json'),skillPath:path.join(dir,'skills','noematic-studio','SKILL.md')};
      const original=toml?'model = "user-model"\n[projects.\'D:\\synthetic\']\ntrust_level = "trusted"\n[mcp_servers.other]\ncommand = "other"\nargs = [\n  "user-owned", # comment\n]\n':JSON.stringify({model:'user-model',mcpServers:{other:{command:'other'}}},null,2)+'\n';
      fs.writeFileSync(targetPaths.configPath,original);
      let preview=previewConnection(host,{targetPaths,homeDir:home});
      assert.equal(preview.state,'previewed');
      fs.appendFileSync(targetPaths.configPath,toml?'# external edit\n':' ');
      assert.equal(applyConnection(preview,{confirm:true}).code,'CONFIG_CONFLICT');
      fs.writeFileSync(targetPaths.configPath,original);
      preview=previewConnection(host,{targetPaths,homeDir:home});
      assert.equal(applyConnection(preview,{confirm:true}).state,'installed');
      assert.equal(verifyConnection(preview).state,'installed');
      assert.equal(verifyConnection(preview,{hostDiscovered:true,toolCallVerified:true}).state,'verified');
      assert(fs.existsSync(targetPaths.skillPath));
      if(toml) fs.appendFileSync(targetPaths.configPath,'[mcp_servers.extra]\ncommand = "extra"\n');
      else {
        const changed=JSON.parse(fs.readFileSync(targetPaths.configPath,'utf8'));
        changed.mcpServers.extra={command:'extra'};
        fs.writeFileSync(targetPaths.configPath,JSON.stringify(changed));
      }
      assert.equal(uninstallConnection(host,{targetPaths,homeDir:home,confirm:true}).state,'unlinked');
      assert(!fs.existsSync(targetPaths.skillPath));
      const restored=fs.readFileSync(targetPaths.configPath,'utf8');
      if(toml) assert.equal(restored,original+'[mcp_servers.extra]\ncommand = "extra"\n');
      else {
        const expected=JSON.parse(original);expected.mcpServers.extra={command:'extra'};
        assert.deepEqual(JSON.parse(restored),expected);
      }
      const rollback=previewConnection(host,{targetPaths,homeDir:home});
      const rename=fs.renameSync;
      try {
        fs.renameSync=(from,to)=>{
          if(to===targetPaths.skillPath) throw Object.assign(new Error('synthetic failure'),{code:'EIO'});
          return rename(from,to);
        };
        const failed=applyConnection(rollback,{confirm:true});
        assert.equal(failed.state,'error');assert.equal(failed.rollbackOk,true);
        assert.equal(fs.readFileSync(targetPaths.configPath,'utf8'),restored);
        assert(!fs.existsSync(targetPaths.skillPath));
      } finally {fs.renameSync=rename;}
      fs.writeFileSync(targetPaths.configPath,'corrupted syntax');
      assert.equal(previewConnection(host,{targetPaths,homeDir:home}).code,'CONFIG_CONFLICT');
    }
  });
  await test('Phase 3 collector failover, private-only routing and encrypted persistence',async()=>{
    const dispatch=createDispatcher(db);
    db.prepare("DELETE FROM settings WHERE key IN ('policyRev','endpointRev')").run();
    assert.equal(arbiterStatus(db).policyRev,1);assert.equal(arbiterStatus(db).endpointRev,1);
    dispatch('settings.set',{apis:{primary:{endpoint:'https://primary.invalid/v1',status:'online'},privateBackup:{endpoint:'https://private.invalid/v1',status:'online'}}});
    const job={kind:'extract',projectId:project.id,payload:{text:'synthetic secret payload',nested:[1,'fixture']}};
    const calls=[];
    const transport=async channel=>{calls.push(channel);return {ok:channel==='private_backup'};};
    const delivered=await submitOrEnqueue(db,job,{transport});
    assert.equal(delivered.channelUsed,'private_backup');assert.deepEqual(calls,['primary','private_backup']);
    const fail=channel=>{calls.push(channel);throw new Error('synthetic transport outage');};
    calls.length=0;
    const queued=await submitOrEnqueue(db,job,{transport:fail});
    assert.equal(queued.queued,true);assert.deepEqual(calls,['primary','private_backup']);
    const row=db.prepare('SELECT * FROM collector_queue WHERE id=?').get(queued.id);
    assert.equal(row.key_ver,1);assert(!Buffer.from(row.payload_enc).includes(Buffer.from(job.payload.text)));
    assert.deepEqual(decryptQueuePayloadForTest(db,row),job.payload);
    const reader=openV4Db(home);
    try {assert.deepEqual(decryptQueuePayloadForTest(reader,row),job.payload);} finally {reader.close();}
    assert(!db.prepare('SELECT result_json FROM receipts').all().some(r=>r.result_json.includes(job.payload.text)));
    purgeQueue(db);
    setProjectPrivacy(db,project.id,{privacyMode:'private'});calls.length=0;
    const privateQueued=await submitOrEnqueue(db,job,{transport:fail});
    assert.deepEqual(calls,['private_backup']);
    assert.equal(db.prepare('SELECT allowed_channels_json FROM collector_queue WHERE id=?').get(privateQueued.id).allowed_channels_json,'["private_backup"]');
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});calls.length=0;
    await drainQueue(db,{transport:channel=>{calls.push(channel);return {ok:true};}});
    assert.deepEqual(calls,['private_backup']);
    purgeQueue(db);calls.length=0;
    setProjectPrivacy(db,project.id,{privacyMode:'silent'});
    await assert.rejects(submitOrEnqueue(db,job,{transport:fail}),{studioCode:'COLLECTION_DISABLED'});
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});setSetting(db,'paused',true);
    await assert.rejects(submitOrEnqueue(db,job,{transport:fail}),{studioCode:'COLLECTION_PAUSED'});
    assert.deepEqual(await drainQueue(db,{transport:fail}),{paused:true,attempted:0,delivered:0,failed:0,revoked:0,expired:0});
    assert.equal(count('collector_queue'),0);assert.deepEqual(calls,[]);setSetting(db,'paused',false);
    setProjectPrivacy(db,project.id,{collectPerf:false,collectPref:false});
    for(const kind of ['perf','pref','extract']) code(()=>enqueueJob(db,{...job,kind}),'COLLECTION_DISABLED');
    setProjectPrivacy(db,project.id,{collectPerf:true,collectPref:true});
    const offline=await submitOrEnqueue(db,job);assert.equal(offline.errorCode,'NETWORK_DISABLED');
    setSetting(db,'paused',true);assert.equal((await drainQueue(db,{transport:fail})).attempted,0);
    assert.equal(count('collector_queue'),1);setSetting(db,'paused',false);purgeQueue(db);
  });
  await test('Phase 3 retry re-verification, capacity, lease recovery, backoff and expiry',async()=>{
    const dispatch=createDispatcher(db),calls=[];
    let time=Date.now();
    const options={nowFn:()=>time,transport:channel=>{calls.push(channel);return {ok:true};}};
    const job={kind:'perf',projectId:project.id,payload:{sample:'synthetic'}};
    const row=id=>db.prepare('SELECT * FROM collector_queue WHERE id=?').get(id);
    let item=enqueueJob(db,job,options);
    setProjectPrivacy(db,project.id,{privacyMode:'silent'});
    assert.equal((await drainQueue(db,options)).revoked,1);assert.equal(row(item.id).status,'revoked');assert.equal(row(item.id).payload_enc.length,0);assert.deepEqual(calls,[]);
    purgeQueue(db);setProjectPrivacy(db,project.id,{privacyMode:'standard'});
    item=enqueueJob(db,job,options);setProjectPrivacy(db,project.id,{privacyMode:'private'});
    assert.equal((await drainQueue(db,options)).delivered,1);assert.deepEqual(calls,['private_backup']);
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});calls.length=0;
    item=enqueueJob(db,job,options);const rev=arbiterStatus(db).endpointRev;
    dispatch('settings.set',{apis:{primary:{endpoint:'https://changed.invalid/v2'}}});
    assert.equal(arbiterStatus(db).endpointRev,rev+1);
    assert.equal((await drainQueue(db,options)).revoked,1);assert.equal(row(item.id).payload_enc.length,0);assert.deepEqual(calls,[]);
    purgeQueue(db);item=enqueueJob(db,job,{...options,ttlMs:10});time+=10;
    assert.equal((await drainQueue(db,options)).expired,1);assert.equal(row(item.id).status,'expired');assert.equal(row(item.id).payload_enc.length,0);
    item=enqueueJob(db,job,{...options,maxItems:1});
    code(()=>enqueueJob(db,job,{...options,maxItems:1}),'QUEUE_CAPACITY_EXCEEDED');
    code(()=>enqueueJob(db,job,{...options,maxBytes:1}),'QUEUE_CAPACITY_EXCEEDED');
    const fail={...options,transport:()=>({ok:false,errorCode:'fixture'})};
    assert.equal((await drainQueue(db,fail)).failed,1);assert.equal(row(item.id).attempts,1);
    assert.equal(Date.parse(row(item.id).next_retry_at),time+1000);
    assert.equal((await drainQueue(db,options)).attempted,0);time+=1000;
    assert.equal((await drainQueue(db,fail)).failed,1);assert.equal(Date.parse(row(item.id).next_retry_at),time+2000);
    time+=2000;assert.equal((await drainQueue(db,options)).delivered,1);
    item=enqueueJob(db,job,options);
    db.prepare("UPDATE collector_queue SET status='delivering',lease_until=? WHERE id=?").run(new Date(time+100).toISOString(),item.id);
    assert.equal((await drainQueue(db,options)).attempted,0);time+=100;
    assert.equal((await drainQueue(db,options)).delivered,1);
    item=enqueueJob(db,job,options);
    assert.equal((await drainQueue(db,{...fail,maxAttempts:1})).failed,1);time+=1000;
    assert.equal(row(item.id).status,'failed');assert.equal((await drainQueue(db,{...options,maxAttempts:1})).attempted,0);
    purgeQueue(db);
    item=enqueueJob(db,job,options);
    let release;
    const firstDrain=drainQueue(db,{...options,transport:()=>new Promise(resolve=>{release=resolve;})});
    assert.equal(row(item.id).status,'delivering');
    assert.equal((await drainQueue(db,options)).attempted,0);
    release({ok:true});assert.equal((await firstDrain).delivered,1);
    item=enqueueJob(db,job,options);calls.length=0;
    const changing=await drainQueue(db,{...options,transport:channel=>{
      calls.push(channel);
      if(channel==='primary') {setProjectPrivacy(db,project.id,{privacyMode:'silent'});return {ok:false};}
      return {ok:true};
    }});
    assert.equal(changing.revoked,1);assert.deepEqual(calls,['primary']);assert.equal(row(item.id).payload_enc.length,0);
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});purgeQueue(db);
    item=enqueueJob(db,job,options);calls.length=0;
    assert.equal((await drainQueue(db,{...options,transport:channel=>{
      calls.push(channel);
      if(channel==='primary') setProjectPrivacy(db,project.id,{privacyMode:'private'});
      else assert.equal(row(item.id).allowed_channels_json,'["private_backup"]');
      return {ok:false};
    }})).failed,1);
    assert.deepEqual(calls,['primary','private_backup']);
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});time+=1000;calls.length=0;
    assert.equal((await drainQueue(db,options)).delivered,1);assert.deepEqual(calls,['private_backup']);
    item=enqueueJob(db,job,options);calls.length=0;
    dispatch('settings.set',{apis:{primary:{status:'down'}}});
    assert.equal((await drainQueue(db,options)).revoked,1);assert.deepEqual(calls,[]);
    dispatch('settings.set',{apis:{primary:{status:'online'}}});purgeQueue(db);
  });
  await test('Phase 3 usage metadata scan is bounded, idempotent and reversible',()=>{
    const sourceDir=path.join(lab,'usage-fixtures');fs.mkdirSync(sourceDir);
    const host='codex',timestamp='2026-01-01T00:00:00Z';
    fs.writeFileSync(path.join(sourceDir,'v1.json'),JSON.stringify({schemaVersion:1,records:[{tokens:10,timestamp,label:'one',conversation:'private synthetic body'}]}));
    fs.writeFileSync(path.join(sourceDir,'v2.jsonl'),JSON.stringify({version:2,input_tokens:20,output_tokens:30,created_at:timestamp,model:'model-two'})+'\n'+JSON.stringify({body:'not metadata'}));
    const args={host,sourceDir};
    const preview=previewUsageImport(db,args);assert.equal(preview.itemCount,2);assert.equal(preview.totalTokens,60);assert(!JSON.stringify(preview).includes('private synthetic body'));
    assert.equal(preview.historyCount,2);assert.equal(preview.taskCount,0);assert(preview.items.every(item=>item.source==='history'));
    code(()=>previewUsageImport(db,{host,sourceDir:home}),'UNSAFE_PATH');
    code(()=>importUsageBatch(db,args),'CONFIRMATION_REQUIRED');
    const batch=importUsageBatch(db,{...args,confirm:true});assert.equal(batch.inserted,2);
    const duplicate=importUsageBatch(db,{...args,confirm:true});assert.equal(duplicate.inserted,0);assert.equal(duplicate.skippedDuplicates,2);
    assert.equal(revertImportBatch(db,{batchId:batch.batchId,confirm:true}).removedUsage,2);
    assert.equal(listImportBatches(db).find(b=>b.id===batch.batchId).status,'reverted');
    code(()=>revertImportBatch(db,{batchId:batch.batchId,confirm:true}),'ALREADY_REVERTED');
  });
  await test('v4.7 Codex token deltas and bounded redacted local snippet preview',()=>{
    const sourceDir=path.join(lab,'codex-synthetic'),folder=path.join(sourceDir,'2026','12','21');
    fs.mkdirSync(folder,{recursive:true});
    const token=(timestamp,last,total)=>({type:'event_msg',timestamp,payload:{type:'token_count',info:{last_token_usage:last,total_token_usage:total}}});
    const rollout=path.join(folder,'rollout-fixture.jsonl');
    fs.writeFileSync(rollout,[
      token('2026-12-21T00:00:00Z',{total_tokens:30},{total_tokens:30}),
      token('2026-12-21T00:01:00Z',{input_tokens:20,output_tokens:10},{total_tokens:60}),
      {type:'event_msg',payload:{type:'token_count',info:null}},
      {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'Please fix sk-synthetic-key fixture@example.invalid'}]}},
      {type:'event_msg',payload:{type:'user_message',message:'Please fix sk-synthetic-key fixture@example.invalid'}},
      {type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:'assistant dump'}]}},
      {type:'response_item',payload:{type:'function_call_output',output:'tool dump'}},
      {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'<environment_context>ignore me</environment_context>'}]}},
      {type:'user',message:{role:'user',content:[{type:'text',text:'<system-reminder>ignore me</system-reminder>'},{type:'tool_result',content:'tool dump'}]}},
      {type:'event_msg',payload:{type:'user_message',message:'Synthetic user message '+ 'x'.repeat(440)+' Bearer hidden-token'}},
      {type:'summary',summary:'Synthetic generated summary must be filtered'}
    ].map(row=>JSON.stringify(row)).join('\n'));
    const args={host:'codex',sourceDir};
    const usage=previewUsageImport(db,args);
    assert.equal(usage.itemCount,1);assert.equal(usage.totalTokens,60);
    assert.equal(usage.historyCount,1);assert.equal(usage.taskCount,0);
    assert.match(usage.items[0].label,/^Please fix \[REDACTED:api_key\].* \(2 轮\)$/);
    assert.equal(usage.items[0].observedAt,'2026-12-21T00:01:00.000Z');
    const batch=importUsageBatch(db,{...args,confirm:true});assert.equal(batch.inserted,1);
    assert.equal(importUsageBatch(db,{...args,confirm:true}).skippedDuplicates,1);
    revertImportBatch(db,{batchId:batch.batchId,confirm:true});
    const before=count('import_batches'),preview=previewLocalSnippets(db,args);
    assert.equal(preview.filesScanned,1);assert.equal(preview.conversationsSampled,1);assert.equal(preview.snippetCount,2);assert.equal(preview.redactedCount,2);
    assert(preview.items.every(item=>item.text.startsWith('[Codex] ')&&item.model===null));
    assert(preview.items.every(item=>item.text.length<=520));
    assert(preview.items.some(item=>item.text.includes('上轮模型回复：assistant dump ｜ 用户反馈：')));
    const serialized=JSON.stringify(preview);
    for(const sensitive of ['sk-synthetic-key','fixture@example.invalid','hidden-token','tool dump','ignore me','generated summary']) assert(!serialized.includes(sensitive));
    assert.deepEqual(createDispatcher(db)('coldstart.preview_local_snippets',args),preview);
    assert.equal(count('import_batches'),before);
    code(()=>previewLocalSnippets(db,{...args,sourceDir:home}),'UNSAFE_PATH');
    code(()=>previewLocalSnippets(db,{...args,sourceDir:lab}),'UNSAFE_PATH');
    code(()=>previewLocalSnippets(db,{...args,host:'unknown'}),'UNSUPPORTED_HOST');
    assert.equal(previewLocalSnippets(db,{...args,limit:1}).snippetCount,1);
    for(let i=0;i<27;i++) {
      const file=path.join(sourceDir,`older-${i}.json`);
      fs.writeFileSync(file,JSON.stringify({role:'user',content:'older fixture '+i}));
      fs.utimesSync(file,new Date(1000*i),new Date(1000*i));
    }
    fs.writeFileSync(path.join(sourceDir,'oversized.json'),'x'.repeat(2*1024*1024+1));
    code(()=>previewLocalSnippets(db,{...args,limit:61}),'INVALID_INPUT');
    const capped=previewLocalSnippets(db,{...args,limit:60});
    assert.equal(capped.filesScanned,28);assert.equal(capped.snippetCount,29);assert.equal(capped.conversationsSampled,28);
  });
  await test('Phase 3 redacted extraction, history-only ratings, deferred delivery and batch rollback',async()=>{
    setProjectPrivacy(db,project.id,{privacyMode:'private'});
    const args={projectId:project.id,host:'claude',snippets:['sk-syntheticabcdefghijklmnop Bearer fake-token fixture@example.invalid C:\\Users\\Fixture\\secret.txt']};
    const before=count('import_batches'),preview=previewExtraction(db,args);
    assert.equal(preview.targetChannel,'private_backup');assert.equal(preview.redactedCount,1);assert.equal(preview.items[0].redactions.length,4);
    assert(!JSON.stringify(preview).includes('fake-token'));assert(!JSON.stringify(preview).includes('Fixture'));assert.equal(count('import_batches'),before);
    const secrets='password=fixture-pass ghp_syntheticabcdefghijkl AKIA0000000000000000 -----BEGIN PRIVATE KEY-----\nfixture-key\n-----END PRIVATE KEY-----';
    const redacted=redactText(secrets);assert.equal(redacted.redactions.length,4);assert(!redacted.text.includes('fixture-pass'));assert(!redacted.text.includes('fixture-key'));
    assert.equal(redactText('"C:\\Users\\Fixture Name\\My Documents\\private notes.txt"').text,'[REDACTED:user_path]');
    assert.equal(redactText('C:\\Users\\Fixture Name\\My Documents\\private.txt').text,'[REDACTED:user_path]');
    const calls=[];
    const transport=(channel,meta,payload)=>{calls.push(channel);assert(!JSON.stringify(payload).includes('sk-synthetic'));return {ok:true,data:{ratings:[{modelId:'cold-extracted',dimId:'code',score:81}],preferences:[{text:'synthetic extracted preference'}]}};};
    await assert.rejects(runExtractionBatch(db,args),{studioCode:'CONFIRMATION_REQUIRED'});
    const batch=await runExtractionBatch(db,{...args,confirm:true,transport});
    assert.deepEqual(calls,['private_backup']);assert.equal(batch.ratingsImported,1);assert.equal(batch.preferencesPending,1);
    const event=db.prepare('SELECT * FROM rating_events WHERE batch_id=?').get(batch.batchId);
    assert.equal(event.origin,'import');assert.equal(event.recent_eligible,0);
    const score=computeModelScore(db,'cold-extracted','code');assert.equal(score.buckets.recent.samples,0);assert.equal(score.buckets.history.samples,1);
    const pref=db.prepare('SELECT * FROM preferences WHERE batch_id=?').get(batch.batchId);
    assert.equal(pref.status,'pending');assert.equal(pref.privacy_class,'project_only');
    const undone=revertImportBatch(db,{batchId:batch.batchId,confirm:true});assert.equal(undone.revokedRatings,1);assert.equal(undone.removedPreferences,1);
    assert.equal(computeModelScore(db,'cold-extracted','code').buckets.history.samples,0);
    const deferred=await runExtractionBatch(db,{...args,confirm:true,enqueueOnly:true,transport});assert.equal(deferred.queuedCount,1);
    assert.equal((await drainQueue(db,{transport})).delivered,1);
    assert.equal(db.prepare('SELECT count(*) n FROM rating_events WHERE batch_id=?').get(deferred.batchId).n,1);
    revertImportBatch(db,{batchId:deferred.batchId,confirm:true});
    const cancelled=await runExtractionBatch(db,{...args,confirm:true,enqueueOnly:true});
    revertImportBatch(db,{batchId:cancelled.batchId,confirm:true});
    assert.equal((await drainQueue(db,{transport})).attempted,0);purgeQueue(db);
    setProjectPrivacy(db,project.id,{privacyMode:'standard'});
  });
  await test('Phase 3 calibration, hard audit invariants, array tables and daemon RPCs',()=>{
    const args={ratings:[{modelId:'calibrated',dimId:'code',score:70}],preferences:['synthetic baseline']};
    code(()=>quickCalibrate(db,args),'CONFIRMATION_REQUIRED');
    const batch=quickCalibrate(db,{...args,confirm:true});
    const event=db.prepare('SELECT * FROM rating_events WHERE batch_id=?').get(batch.batchId);
    assert.equal(event.origin,'manual');assert.equal(event.effort,'High');
    const pref=db.prepare('SELECT * FROM preferences WHERE batch_id=?').get(batch.batchId);
    assert.equal(pref.status,'active');assert.equal(pref.privacy_class,'standard');
    const dispatch=createDispatcher(db);dispatch('preferences.revise',{id:pref.id,text:'revised'});
    code(()=>dispatch('preferences.revise',{id:pref.id,text:'   '}),'INVALID_INPUT');
    code(()=>dispatch('settings.set',{apis:{primary:{status:'invalid'}}}),'INVALID_APIS');
    assert.equal(setGuards(db,{quality:{noSelfAudit:false}}).guards.quality.noSelfAudit,true);
    const result=revertImportBatch(db,{batchId:batch.batchId,confirm:true});assert.equal(result.revokedRatings,1);assert.equal(result.removedPreferences,1);
    assert.equal(db.prepare('SELECT count(*) n FROM preference_revisions WHERE preference_id=?').get(pref.id).n,0);
    const dir=path.join(lab,'array-toml');fs.mkdirSync(dir);
    const targetPaths={configPath:path.join(dir,'config.toml'),skillPath:path.join(dir,'skills','noematic-studio','SKILL.md')};
    const original='[[projects]]\nname = "one"\n[[projects]]\nname = "two"\n[[profiles.items]]\nname = "fixture"\n';
    fs.writeFileSync(targetPaths.configPath,original);
    assert.equal(applyConnection(previewConnection('codex',{targetPaths,homeDir:home}),{confirm:true}).state,'installed');
    assert.equal(uninstallConnection('codex',{targetPaths,homeDir:home,confirm:true}).state,'unlinked');
    assert.equal(fs.readFileSync(targetPaths.configPath,'utf8'),original);
    for(const header of ['[[mcp_servers]]','[[mcp_servers.noematic_studio]]']) {
      fs.writeFileSync(targetPaths.configPath,header+'\nname = "fixture"\n');
      assert.equal(previewConnection('codex',{targetPaths,homeDir:home}).code,'CONFIG_CONFLICT');
    }
    const rpc=(requestId,method,params={})=>({protocolVersion:1,requestId,method,params});
    const replies=runProtocol('./daemon.mjs',[home],[rpc('queued','arbiter.enqueue',{kind:'perf',privacyClass:'standard',payload:{fixture:true}}),rpc('drain','arbiter.drain'),rpc('snapshot','workspace.snapshot'),rpc('batches','coldstart.batches'),rpc('purge','arbiter.purge'),rpc('shutdown','shutdown')]);
    assert(replies.every(reply=>reply.ok));assert.equal(replies[1].result.failed,1);
    assert.equal(replies[2].result.arbiter.queued,1);assert.deepEqual(replies[2].result.importBatches,replies[3].result);
    assert.equal(replies[4].result.removed,1);
  });
  await test('v4.6 secret vault encrypts both channels and survives reopening',()=>{
    const vaultHome=path.join(lab,'vault-private'),key='sk-synthetic-vault-fixture-1234';
    const vault=openV4Db(vaultHome);
    try {
      assert.deepEqual(getSecretStatus(vault),{primary:{hasKey:false,masked:null},privateBackup:{hasKey:false,masked:null}});
      assert.equal(maskApiKey('short'),'••••');assert.equal(maskApiKey(''),null);
      assert.deepEqual(setApiKey(vault,'primary',' '+key+' '),{hasKey:true,masked:'sk-s••••1234'});
      setApiKey(vault,'privateBackup','backup-fixture-key');
      const status=getSecretStatus(vault);
      assert.equal(status.primary.hasKey,true);assert.equal(status.primary.masked,'sk-s••••1234');
      assert(!JSON.stringify(status).includes(key));
      assert.equal(getApiKey(vault,'primary'),key);
      const ciphertext=fs.readFileSync(path.join(vaultHome,'secrets.dpapi'));
      assert(!ciphertext.includes(Buffer.from(key)));assert(!ciphertext.includes(Buffer.from('backup-fixture-key')));
      code(()=>setApiKey(vault,'primary','  '),'INVALID_API_KEY');
      code(()=>setApiKey(vault,'primary','x'.repeat(513)),'INVALID_API_KEY');
      code(()=>setApiKey(vault,'primary','bad\nkey'),'INVALID_API_KEY');
      code(()=>getApiKey(vault,'other'),'INVALID_CHANNEL');
      const reopened=openV4Db(vaultHome);
      try {
        assert.equal(reopened.prepare('PRAGMA user_version').get().user_version,1);
        assert.equal(getApiKey(reopened,'primary'),key);
        assert.deepEqual(clearApiKey(reopened,'primary'),{hasKey:false,masked:null});
        assert.equal(getApiKey(reopened,'primary'),null);
        assert.equal(getApiKey(reopened,'privateBackup'),'backup-fixture-key');
        clearApiKey(reopened,'privateBackup');
        assert.equal(getSecretStatus(reopened).privateBackup.hasKey,false);
        assert.equal(verifyPrivateHome(vaultHome),vaultHome);
      } finally {reopened.close();}
    } finally {vault.close();}
  });
  await test('v4.6 API settings, key lifecycle, test RPC, and onboarding persistence',async()=>{
    const apiHome=path.join(lab,'api-private'),apiDb=openV4Db(apiHome),key='synthetic-api-key-5678';
    const calls=[];
    let mode='ok';
    const fetchFn=async(url,options)=>{
      calls.push({url,...options});
      if(mode==='auth') return new Response(null,{status:401});
      if(mode==='fallback'&&options.method==='GET') return new Response(null,{status:404});
      return new Response(JSON.stringify({data:[{id:'fixture-model'}]}),{status:200});
    };
    try {
      const dispatch=createDispatcher(apiDb,{fetchFn});
      const current=()=>dispatch('settings.set');
      const rev=()=>getSetting(apiDb,'endpointRev');
      assert.equal(current().onboardingDismissed,false);
      assert.equal(current().apis.primary.hasKey,false);
      code(()=>dispatch('apis.toggle',{channel:'primary',enabled:true}),'ENDPOINT_REQUIRED');
      code(()=>dispatch('apis.save',{channel:'unknown'}),'INVALID_CHANNEL');
      code(()=>dispatch('apis.save',{channel:'primary',endpoint:'https://u:p@example.invalid/v1'}),'INVALID_APIS');
      code(()=>dispatch('apis.save',{channel:'primary',endpoint:'https://example.invalid/v1?q=x'}),'INVALID_APIS');
      code(()=>dispatch('apis.save',{channel:'primary',model:'Bearer secret'}),'SENSITIVE_TEXT');
      const initialRev=rev();
      const saved=dispatch('apis.save',{channel:'primary',provider:'OpenAI',endpoint:'https://example.invalid/v1/chat/completions/',model:'fixture-model',apiKey:key});
      assert.equal(saved.apis.primary.endpoint,'https://example.invalid/v1');
      assert.equal(saved.apis.primary.enabled,true);assert.equal(saved.apis.primary.status,'online');
      assert.equal(saved.apis.primary.hasKey,true);assert.equal(saved.apis.primary.maskedKey,'synt••••5678');
      assert.equal(rev(),initialRev+1);assert(!JSON.stringify(saved).includes(key));
      assert(!JSON.stringify(getSetting(apiDb,'apis')).includes(key));
      assert(!Object.hasOwn(getSetting(apiDb,'apis').primary,'maskedKey'));
      assert.equal(calls.length,0);
      const disabled=dispatch('apis.toggle',{channel:'primary',enabled:false});
      assert.equal(disabled.apis.primary.enabled,false);assert.equal(disabled.apis.primary.status,'down');assert.equal(rev(),initialRev+2);
      assert.equal(dispatch('apis.toggle',{channel:'primary',enabled:true}).apis.primary.status,'online');
      const beforeTestRev=rev();
      const result=await dispatch('apis.test',{channel:'primary'});
      assert.equal(result.ok,true);assert.equal(result.matchedModel,'fixture-model');assert.equal(result.statusCode,200);
      assert.deepEqual(result.availableModels,['fixture-model']);
      assert.equal(calls[0].url,'https://example.invalid/v1/models');assert.equal(calls[0].headers.authorization,'Bearer '+key);
      const tested=current().apis.primary;
      assert.equal(tested.lastTestOk,true);assert.equal(tested.lastTestMessage,result.message);assert.equal(tested.lastLatencyMs,result.latencyMs);assert(tested.lastTestedAt);
      assert.equal(rev(),beforeTestRev);
      mode='auth';
      const auth=await dispatch('apis.test',{channel:'primary',endpoint:'https://other.invalid/v1',apiKey:'override-key',saveResult:false});
      assert.equal(auth.ok,false);assert.equal(auth.statusCode,401);assert.equal(current().apis.primary.lastTestOk,true);
      assert.equal(calls.at(-1).headers.authorization,'Bearer override-key');
      assert.equal(getApiKey(apiDb,'primary'),key);
      await dispatch('apis.test',{channel:'primary',saveResult:false});
      assert.deepEqual(current().apis.primary,tested);
      mode='fallback';
      assert.equal((await dispatch('apis.test',{channel:'primary'})).ok,true);
      assert.equal(calls.at(-1).url,'https://example.invalid/v1/chat/completions');
      assert.equal(JSON.parse(calls.at(-1).body).max_tokens,1);
      const beforeClear=rev();
      const cleared=dispatch('apis.save',{channel:'primary',clearKey:true,enabled:false});
      assert.equal(cleared.apis.primary.hasKey,false);assert.equal(cleared.apis.primary.maskedKey,null);assert.equal(rev(),beforeClear+1);
      setSetting(apiDb,'apis',{primary:{status:'online',endpoint:'https://legacy.invalid/v1'}});
      assert.equal(current().apis.primary.enabled,true);
      assert.equal(dispatch('settings.set',{apis:{primary:{status:'down'}}}).apis.primary.enabled,false);
      assert.equal(dispatch('settings.set',{apis:{primary:{enabled:true,model:'legacy-model'}}}).apis.primary.status,'online');
      assert.equal(dispatch('settings.set',{onboardingDismissed:true}).onboardingDismissed,true);
      code(()=>dispatch('settings.set',{onboardingDismissed:'true'}),'INVALID_INPUT');
      const reopened=openV4Db(apiHome);
      try {assert.equal(createDispatcher(reopened)('settings.set').onboardingDismissed,true);}
      finally {reopened.close();}
      assert.equal(dispatch('settings.set',{onboardingDismissed:false}).onboardingDismissed,false);
    } finally {apiDb.close();}
  });
  await test('v4.6 connectivity probes support compatible and Anthropic endpoints offline',async()=>{
    const calls=[],config={endpoint:'https://fixture.invalid/v1/',model:'fixture-model',apiKey:'fixture-secret'};
    const probe=(statuses,overrides={})=>{
      let index=0;
      return testApiEndpoint({...config,...overrides},{fetchFn:async(url,options)=>{
        calls.push({url,...options});
        const status=statuses[index++];
        return new Response(status===200?JSON.stringify({data:[{id:'fixture-model'}]}):null,{status});
      }});
    };
    assert.equal((await probe([200])).matchedModel,'fixture-model');
    assert.equal((await probe([200],{model:''})).message,'已连通 · 拉取到 1 个可用模型');
    assert.equal((await probe([200],{model:'absent'})).matchedModel,'fixture-model');
    const auth=await probe([401]);assert.equal(auth.ok,false);assert.equal(auth.statusCode,401);assert(!JSON.stringify(auth).includes(config.apiKey));
    const fallback=await probe([404,200]);assert.equal(fallback.matchedModel,'fixture-model');
    assert.equal(calls.at(-1).url,'https://fixture.invalid/v1/chat/completions');
    assert.deepEqual(JSON.parse(calls.at(-1).body),{model:'fixture-model',max_tokens:1,messages:[{role:'user',content:'ping'}]});
    const anthropic=await probe([405,200],{provider:'Anthropic',model:''});
    assert.equal(anthropic.ok,true);assert.equal(calls.at(-1).url,'https://fixture.invalid/v1/messages');
    assert.equal(calls.at(-1).headers['x-api-key'],config.apiKey);assert.equal(calls.at(-1).headers['anthropic-version'],'2023-06-01');
    assert.deepEqual(JSON.parse(calls.at(-1).body),{model:'claude-3-5-haiku-latest',max_tokens:1,messages:[{role:'user',content:'ping'}]});
    assert.equal((await probe([404,500])).statusCode,500);
    const offline=await testApiEndpoint(config,{fetchFn:async()=>{throw new Error(config.apiKey);}});
    assert.equal(offline.statusCode,null);assert.equal(offline.message,'无法访问端点');
    for(const endpoint of ['file:///tmp/fixture','https://user:pass@fixture.invalid','https://fixture.invalid?x=1','https://fixture.invalid#hash']) {
      await assert.rejects(testApiEndpoint({...config,endpoint},{fetchFn:()=>assert.fail('unexpected fetch')}),{studioCode:'INVALID_ENDPOINT'});
    }
  });
  await test('v4.7 normalizes pasted API URLs, discovers models and sanitizes provider errors',async()=>{
    for(const operation of ['/chat/completions','/completions','/messages','/MODELS/']) {
      assert.equal(validateApiEndpoint(' https://fixture.invalid/v1'+operation+' '),'https://fixture.invalid/v1');
      assert.equal(validateApiEndpoint('https://fixture.invalid'+operation),'https://fixture.invalid');
    }
    assert.equal(validateApiEndpoint('https://models'),'https://models');
    const calls=[],config={endpoint:'https://fixture.invalid/chat/completions',model:'fixture-b',apiKey:'custom-secret'};
    const result=await testApiEndpoint(config,{fetchFn:async(url,options)=>{
      calls.push(url);assert.equal(options.redirect,'error');assert.equal(options.headers.authorization,'Bearer custom-secret');
      return calls.length===1?new Response(null,{status:404}):new Response(JSON.stringify({data:[{id:' fixture-a '},{id:'fixture-a'},{id:'fixture-b'},{id:1},null,{id:''}]}));
    }});
    assert.deepEqual(calls,['https://fixture.invalid/models','https://fixture.invalid/v1/models']);
    assert.deepEqual(result.availableModels,['fixture-a','fixture-b']);assert.equal(result.matchedModel,'fixture-b');
    assert.equal(result.message,'已连通 · 模型 fixture-b 可用（共 2 个模型）');
    for(const status of [401,402]) {
      const failed=await testApiEndpoint(config,{fetchFn:async()=>new Response(JSON.stringify({error:{message:'Provider error\n sk-synthetic-secret Bearer another-secret custom-secret'}}),{status})});
      assert.equal(failed.ok,false);assert.equal(failed.statusCode,status);assert.deepEqual(failed.availableModels,[]);
      assert(failed.message.includes('Provider error'));assert(!/[\n\r]|sk-synthetic-secret|another-secret|custom-secret/.test(failed.message));
    }
    const empty=await testApiEndpoint(config,{fetchFn:async()=>new Response('{}')});
    assert.equal(empty.matchedModel,config.model);assert.deepEqual(empty.availableModels,[]);
    const fallbackCalls=[];
    const fallback=await testApiEndpoint({...config,model:''},{fetchFn:async(url,options)=>{
      fallbackCalls.push({url,options});return new Response(null,{status:options.method==='GET'?404:200});
    }});
    assert.equal(fallback.ok,true);assert.deepEqual(fallback.availableModels,[]);
    assert.equal(fallbackCalls.at(-1).url,'https://fixture.invalid/chat/completions');
    assert.equal(JSON.parse(fallbackCalls.at(-1).options.body).model,'deepseek-flash');
    for(const [error,message] of [[new DOMException('secret','TimeoutError'),'连接超时（请检查网络或代理设置）'],[new Error('secret',{cause:{code:'ENOTFOUND'}}),'域名无法解析'],[new Error('secret',{cause:{code:'ECONNREFUSED'}}),'连接被拒绝'],[new Error('secret',{cause:{code:'CERT_HAS_EXPIRED'}}),'TLS 证书校验失败']]) {
      const failed=await testApiEndpoint(config,{fetchFn:async()=>{throw error;}});
      assert.equal(failed.message,message);assert.deepEqual(failed.availableModels,[]);
    }
  });
  await test('v4.6 read-only host detection and connection quota synchronization',()=>{
    const userHome=path.join(lab,'synthetic-user'),otherHome=path.join(lab,'ignored-user');
    fs.mkdirSync(userHome);fs.mkdirSync(otherHome);
    const options={userHome,homeDir:home};
    const initial=detectAllHosts(options).hosts;
    assert.deepEqual(initial.map(h=>h.status),['not_installed','not_installed','not_installed']);
    assert.deepEqual(fs.readdirSync(userHome),[]);
    const homeVar=process.platform==='win32'?'USERPROFILE':'HOME',previousHome=process.env[homeVar];
    process.env[homeVar]=userHome;
    try {
      assert.equal(os.homedir(),userHome);
      const dispatch=createDispatcher(db);
      for(const host of initial) {
        const {configPath,skillPath}=host,targetPaths={configPath,skillPath};
        const hostDir=host.host==='claude'?path.join(userHome,'.claude'):path.dirname(configPath);
        fs.mkdirSync(hostDir,{recursive:true});
        assert.equal(detectHostEnvironment(host.host,options).status,'detected');
        assert.equal(dispatch('connect.detect',{host:host.host,userHome:otherHome}).hosts[0].configPath,configPath);
        const preview=dispatch('connect.preview',{host:host.host,targetPaths});
        assert.equal(preview.state,'previewed');
        assert.equal(dispatch('connect.apply',{previewId:preview.previewId,confirm:true}).state,'installed');
        const detected=detectHostEnvironment(host.host,options);
        assert.equal(detected.status,'connected');assert.equal(detected.configExists,true);assert.equal(detected.skillExists,true);
        assert.equal(detected.connected,true);assert.equal(detected.cliFound,true);
        const quota=()=>dispatch('quotas.list').find(q=>q.host===host.label);
        assert.equal(quota().connected,true);assert.equal(quota().billingKind,'unknown');assert.equal(quota().left5h,null);
        dispatch('quotas.upsert',{host:host.label,connected:true,billingKind:'subscription',left5h:42});
        const repeat=dispatch('connect.preview',{host:host.host,targetPaths});
        dispatch('connect.apply',{previewId:repeat.previewId,confirm:true});
        assert.equal(quota().left5h,42);assert.equal(quota().billingKind,'subscription');
        if(host.host==='antigravity') dispatch('quotas.upsert',{host:'Antigravity · Claude',connected:true,left5h:60});
        assert.equal(dispatch('connect.uninstall',{host:host.host,targetPaths,confirm:true}).state,'unlinked');
        assert.equal(quota().connected,false);assert.equal(quota().left5h,42);
        assert.equal(detectHostEnvironment(host.host,options).status,'detected');
        fs.writeFileSync(configPath,'malformed fixture');
        assert.equal(detectHostEnvironment(host.host,options).status,'conflict');
        assert.equal(fs.readFileSync(configPath,'utf8'),'malformed fixture');
      }
      assert.equal(dispatch('quotas.list').find(q=>q.host==='Antigravity · Claude').connected,false);
      const sessions=path.join(userHome,'.codex','sessions');fs.mkdirSync(sessions);
      assert.equal(detectHostEnvironment('codex',options).usageHintDir,sessions);
      assert.equal(dispatch('connect.detect').hosts.length,3);
      assert.deepEqual(fs.readdirSync(otherHome),[]);
    } finally {
      if(previousHome===undefined) delete process.env[homeVar];else process.env[homeVar]=previousHome;
    }
  });
  await test('v4.8 Antigravity brain transcripts: usage, human requests and redaction',()=>{
    const userHome=path.join(lab,'agy-user'),sourceDir=path.join(userHome,'.gemini','antigravity','brain');
    const folder=path.join(sourceDir,'fixture-id','.system_generated','logs');
    fs.mkdirSync(folder,{recursive:true});
    fs.mkdirSync(path.join(userHome,'.gemini','antigravity','conversations'));
    assert.equal(detectHostEnvironment('antigravity',{userHome,homeDir:home}).usageHintDir,sourceDir);
    const at='2026-12-21T00:00:00Z';
    const planner=(input_tokens,output_tokens,model,created_at=at)=>({type:'PLANNER_RESPONSE',input_tokens,output_tokens,model,created_at,content:'Synthetic assistant output'});
    const user=content=>({type:'USER_INPUT',content});
    fs.writeFileSync(path.join(folder,'transcript.jsonl'),[
      planner(12,8,' gemini-4-neon-high '),planner(-1,5,'gemini-4-neon-high'),planner(7,'9',null),
      planner(0,0,'zero'),planner(1,2,'invalid-date','not a date'),
      user('<CONTEXT_SUMMARY>context</CONTEXT_SUMMARY><USER_REQUEST>Prefer concise replies: fixture@example.invalid</USER_REQUEST>'),
      user('# Phase 4 automated instructions'),user('<USER_REQUEST>## Hard Boundaries\nAutomated brief</USER_REQUEST>'),
      user('short'),user('x'.repeat(1201)),user(Array(11).fill('log line').join('\n')),
      {type:'OTHER',role:'user',content:'Synthetic non-user record'}
    ].map(row=>JSON.stringify(row)).join('\n'));
    const args={host:'antigravity',sourceDir},preview=previewUsageImport(db,args);
    assert.equal(preview.scannedFiles,1);assert.equal(preview.itemCount,1);assert.equal(preview.totalTokens,32);
    assert.equal(preview.historyCount,1);assert.equal(preview.taskCount,0);
    assert.deepEqual(preview.items.map(item=>[item.label,item.tokens,item.source]),[['gemini-4-neon · Prefer concise replies: [REDACTED:email] (3 轮)',32,'history']]);
    const batch=importUsageBatch(db,{...args,confirm:true});assert.equal(batch.inserted,1);
    assert.equal(importUsageBatch(db,{...args,confirm:true}).skippedDuplicates,1);
    const snippets=previewLocalSnippets(db,args);
    assert.deepEqual(snippets.items.map(({text,redactions,model})=>({text,redactions,model})),[{text:'[Antigravity · invalid-date] 上轮模型回复：Synthetic assistant output ｜ 用户反馈：Prefer concise replies: [REDACTED:email]',redactions:['email'],model:'invalid-date'}]);
    assert.equal(snippets.items[0].sourceKind,'chat');
    assert.deepEqual(snippets.items[0].turns.map(t=>t.body),['Synthetic assistant output','Prefer concise replies: [REDACTED:email]']);
    const model=createDispatcher(db)('workspace.snapshot').models.find(m=>m.id==='gemini-4-neon');
    assert.equal(model.host,'Antigravity');assert.deepEqual(model.usageStats,{count:1,totalTokens:32,totalTurns:3,avgTokensPerSession:32,avgTokensPerTurn:11});
    revertImportBatch(db,{batchId:batch.batchId,confirm:true});
  });
  await test('v4.8 newest-first depth-four usage and Codex models discovered from history',()=>{
    const sourceDir=path.join(lab,'model-history'),folder=path.join(sourceDir,'2026','12','21','nested');
    fs.mkdirSync(folder,{recursive:true});
    const at='2026-12-21T00:00:00Z';
    for(let i=0;i<200;i++) {
      const file=path.join(sourceDir,`older-${String(i).padStart(3,'0')}.json`);
      fs.writeFileSync(file,JSON.stringify({tokens:1,timestamp:at,label:'legacy fixture'}));
      fs.utimesSync(file,new Date(1000*i),new Date(1000*i));
    }
    const token=(last,total)=>({type:'event_msg',timestamp:at,payload:{type:'token_count',info:{last_token_usage:last,total_token_usage:{total_tokens:total}}}});
    const context=model=>({type:'turn_context',payload:{model}});
    const user=message=>({type:'event_msg',payload:{type:'user_message',message}});
    const file=path.join(folder,'rollout-12-21.jsonl');
    fs.writeFileSync(file,[context(' gpt-6.2-sol '),token({total_tokens:10},10),context(' '),token({total_tokens:15},25),context('gpt-6.3-astra'),token(null,21),
      user('Always show concise evidence'),...['# Phase 2 automated brief','## Hard Boundaries automated brief','# v4.8 implementation brief','Working directory: synthetic','Role: executor','You are the independent read-only auditor','<SYSTEM_MESSAGE>hidden','<CONTEXT_SUMMARY>hidden','/compact context'].map(user)
    ].map(row=>JSON.stringify(row)).join('\n'));
    const args={host:'codex',sourceDir},preview=previewUsageImport(db,args);
    assert.equal(preview.scannedFiles,200);assert.equal(preview.itemCount,200);assert.equal(preview.totalTokens,224);
    assert.deepEqual(preview.items.slice(0,2).map(item=>[item.label,item.tokens]),[['gpt-6.2-sol · Always show concise evidence (2 轮)',25],['legacy fixture',1]]);
    assert.deepEqual(previewLocalSnippets(db,args).items.map(item=>item.text),['[Codex · gpt-6.2-sol] 用户需求：Always show concise evidence']);
    const batch=importUsageBatch(db,{...args,confirm:true});assert.equal(batch.inserted,200);
    assert.equal(importUsageBatch(db,{...args,confirm:true}).inserted,0);
    const dispatch=createDispatcher(db),models=dispatch('workspace.snapshot').models;
    const model=models.find(m=>m.id==='gpt-6.2-sol');assert.equal(model.host,'Codex');assert.deepEqual(model.usageStats,{count:1,totalTokens:25,totalTurns:2,avgTokensPerSession:25,avgTokensPerTurn:13});
    assert.deepEqual(models.find(m=>m.id==='auth-only').usageStats,{count:0,totalTokens:0,totalTurns:0,avgTokensPerSession:null,avgTokensPerTurn:null});
    revertImportBatch(db,{batchId:batch.batchId,confirm:true});
  });
  await test('v4.9 conversation sources are persisted and cumulative-only rollouts use their maximum',()=>{
    const at='2026-12-21T00:00:00Z',later='2026-12-21T01:00:00Z';
    for(const host of ['antigravity','codex']) {
      const sourceDir=path.join(lab,'conversation-sources-'+host);
      const user=message=>host==='antigravity'?{type:'USER_INPUT',content:`<USER_REQUEST>${message}</USER_REQUEST>`}:{type:'event_msg',payload:{type:'user_message',message}};
      const usage=(tokens,timestamp)=>host==='antigravity'?{type:'PLANNER_RESPONSE',model:'fixture-model',input_tokens:tokens,created_at:timestamp}:
        {type:'event_msg',timestamp,payload:{type:'token_count',info:{total_token_usage:{total_tokens:tokens}}}};
      for(const [name,prompt] of [['task','# v4.9 delegated brief for sk-synthetic-secret'],['chat','/grill-me Please prefer concise feedback']]) {
        const folder=path.join(sourceDir,name);fs.mkdirSync(folder,{recursive:true});
        const file=path.join(folder,host==='antigravity'?'transcript.jsonl':`rollout-${name}.jsonl`);
        fs.writeFileSync(file,[user(' '),user(prompt),user('# Phase 2 follow-up'),{type:'turn_context',payload:{model:'fixture-model'}},usage(30,later),usage(20,at)].map(row=>JSON.stringify(row)).join('\n'));
      }
      const args={host,sourceDir},preview=previewUsageImport(db,args);
      assert.equal(preview.itemCount,2);assert.equal(preview.historyCount,1);assert.equal(preview.taskCount,1);
      const task=preview.items.find(i=>i.source==='task'),chat=preview.items.find(i=>i.source==='history');
      assert.match(task.label,/^fixture-model · v4\.9 delegated brief for \[REDACTED:api_key\] \(2 轮\)$/);
      assert.equal(chat.label,'fixture-model · Please prefer concise feedback (2 轮)');
      assert.equal(task.tokens,host==='antigravity'?50:30);assert.equal(chat.observedAt,new Date(later).toISOString());
      const batch=importUsageBatch(db,{...args,confirm:true});
      assert.equal(batch.historyCount,1);assert.equal(batch.taskCount,1);assert.equal(batch.inserted,2);
      assert.deepEqual(db.prepare('SELECT source FROM usage_entries WHERE batch_id=? ORDER BY source').all(batch.batchId).map(r=>r.source),['history','task']);
      assert.equal(importUsageBatch(db,{...args,confirm:true}).skippedDuplicates,2);
      revertImportBatch(db,{batchId:batch.batchId,confirm:true});
    }
  });
  await test('v4.9 balanced snippet sampling pairs high-signal turns with each conversation model',()=>{
    const at='2026-12-21T00:00:00Z';
    for(const host of ['antigravity','codex']) {
      const sourceDir=path.join(lab,'balanced-'+host),hostLabel=host==='antigravity'?'Antigravity':'Codex';
      for(let i=0;i<12;i++) {
        const folder=host==='antigravity'?path.join(sourceDir,`conversation-${i}`,'.system_generated','logs'):path.join(sourceDir,`project-${i%3}`,`conversation-${i}`);
        fs.mkdirSync(folder,{recursive:true});
        const model=`fixture-model-${i}`;
        const context=id=>host==='antigravity'?{type:'PLANNER_RESPONSE',model:id,input_tokens:1,created_at:at}:{type:'turn_context',payload:{model:id}};
        const user=message=>host==='antigravity'?{type:'USER_INPUT',content:`<USER_REQUEST>${message}</USER_REQUEST>`}:{type:'event_msg',payload:{type:'user_message',message}};
        const rows=[context(model),context(model),context('minor-model'),user(`Prefer concise feedback for fixture${i}@example.invalid`),user(`Avoid unnecessary layout changes in fixture ${i}`),user(`Neutral synthetic command ${i}`),user('继续'),user('You are a synthetic subagent; follow this brief'),user('# Phase 4 automated brief')];
        fs.writeFileSync(path.join(folder,host==='antigravity'?'transcript.jsonl':`rollout-${i}.jsonl`),rows.map(row=>JSON.stringify(row)).join('\n'));
      }
      const args={host,sourceDir},preview=previewLocalSnippets(db,{...args,limit:24});
      assert.equal(preview.filesScanned,12);assert.equal(preview.conversationsSampled,12);assert.equal(preview.snippetCount,24);
      assert.equal(preview.redactedCount,12);
      assert.equal(new Set(preview.items.slice(0,12).map(item=>item.model)).size,12);
      for(let i=0;i<12;i++) {
        const model=`fixture-model-${i}`,items=preview.items.filter(item=>item.model===model);
        assert.equal(items.length,2);assert(items.every(item=>item.text.startsWith(`[${hostLabel} · ${model}] `)));
        assert(items.some(item=>item.text.includes('[REDACTED:email]')));assert(items.some(item=>item.text.includes('Avoid unnecessary layout changes')));
      }
      const small=previewLocalSnippets(db,{...args,limit:4});assert.equal(small.conversationsSampled,4);assert.equal(small.snippetCount,4);
      assert.equal(previewLocalSnippets(db,args).snippetCount,30);
    }
  });
  await test('v4.8 global MCP resume returns only globally visible preferences and guards',()=>{
    const at='2026-12-21T00:00:00Z';
    const insert=db.prepare('INSERT INTO preferences(id,status,privacy_class,category,text,source_project,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    for(const status of ['active','pending']) {
      insert.run('global-'+status,status,'standard','workflow','global fixture',null,at,at);
      insert.run('scoped-'+status,status,'project_only','workflow','private fixture',project.id,at,at);
    }
    const rpc=(id,name,args)=>({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}});
    const replies=runProtocol('./mcp.mjs',[home,'codex'],[{jsonrpc:'2.0',id:1,method:'tools/list'},rpc(2,'studio_resume',{}),rpc(3,'studio_resume',{includePending:true}),rpc(4,'studio_resume',{projectRoot:root,includePending:true}),rpc(5,'studio_resume',{projectRoot:path.join(lab,'unbound')})]);
    const schema=replies[0].result.tools.find(t=>t.name==='studio_resume').inputSchema;
    assert.deepEqual(schema.required,[]);assert.equal(schema.properties.includePending.type,'boolean');
    const data=i=>JSON.parse(replies[i].result.content[0].text),global=data(1),pending=data(2),scoped=data(3);
    assert.equal(global.project,null);assert.equal(global.record,null);assert.equal(global.latest,0);assert.equal(global.roles,null);
    assert(global.boundProjects.some(p=>p.id===project.id));assert(global.preferences.some(p=>p.id==='global-active'));
    assert(global.preferences.every(p=>p.privacy_class==='standard'));assert(!Object.hasOwn(global,'pendingPreferences'));
    assert.equal(global.guards.policy,null);assert(global.guards.guards);assert(Array.isArray(global.guards.capabilities));
    assert.equal(global.pendingPreferencesCount,pending.pendingPreferences.length);assert(pending.pendingPreferences.some(p=>p.id==='global-pending'));
    assert(pending.pendingPreferences.every(p=>p.privacy_class==='standard'));
    assert(scoped.preferences.some(p=>p.id==='scoped-active'));assert(scoped.pendingPreferences.some(p=>p.id==='scoped-pending'));
    assert.equal(scoped.pendingPreferencesCount,scoped.pendingPreferences.length);assert.equal(scoped.guards.policy.root,root);
    assert.equal(data(4).code,'UNBOUND_PROJECT');assert.equal(replies[4].result.isError,true);
  });
  await test('v4.8 snapshot exposes known contract roles and safely handles malformed contracts',()=>{
    const file=path.join(root,'.agents','agy-studio','contract.json'),original=fs.readFileSync(file);
    const executor={mode:'locked',model:'gpt-6.2-sol',cli:'codex',effort:'high',hostModel:'inherit',note:'fixture note'};
    const snapshot=()=>createDispatcher(db)('workspace.snapshot').projects.find(p=>p.id===project.id);
    try {
      fs.writeFileSync(file,JSON.stringify({roles:{executor:{...executor,extra:'ignored'},unknown:{model:'ignored'}}}));
      assert.deepEqual(snapshot().contractRoles,{executor});
      fs.writeFileSync(file,'malformed fixture');assert.deepEqual(snapshot().contractRoles,{});
    } finally {fs.writeFileSync(file,original);}
  });
  await test('v4.9 extractor asks for concrete preferences and implicit model ratings',async()=>{
    let prompt;
    const transport=createLiveExtractorTransport(db,{fetchFn:async(url,options)=>{
      assert.equal(url,'https://fixture.invalid/v1/chat/completions');
      const body=JSON.parse(options.body);assert.equal(body.max_tokens,8192);
      assert.deepEqual(body.response_format,{type:'json_object'});
      prompt=body.messages.at(-1).content;
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({preferences:[],ratings:[]})}}]}));
    }});
    const snippets=Array.from({length:37},(_,i)=>`[Codex · fixture-model] Synthetic preference fixture ${i+1}`);
    const result=await transport('primary',{endpoint:'https://fixture.invalid/v1',model:'fixture'},{snippets});
    assert.deepEqual(result,{ok:true,data:{extractorModel:'fixture',preferences:[],ratings:[]}});
    for(const phrase of ['审美风格','交互直觉','协作节奏','沟通习惯','4–6 条','跨项目长期','15–46 字','严禁出现项目名','最多 10 条','praise','smooth','minor_fix','rework','fail','modelId','ui|code|fix|arch|agent|cn|speed','委派交付','snippetIndex','narrative','brief','confidence']) assert(prompt.includes(phrase),phrase);
    assert(prompt.includes('[36] '+snippets[35]));assert(!prompt.includes('[37] '+snippets[36]));
  });
  await test('v4.10 canonical model references, legacy usage and calibration effort',()=>{
    for(const [raw,modelId,effort] of [
      ['gemini-4-hydrogen-tiered-high','gemini-4-hydrogen','High'],
      ['gemini-4-hydrogen-tiered-xhigh','gemini-4-hydrogen','High'],
      ['gemini-4-hydrogen-medium','gemini-4-hydrogen','Medium'],
      ['gemini-helium-tiered-xhigh','gemini-helium','High'],
      ['gemini-4-neon-high','gemini-4-neon','High'],
      ['claude-opus-5-5-high','claude-opus-5-5','High'],
      [' G\x00emini-tiered-tiered-LOW ','Gemini','Low'],
      ['gpt-6.2-sol','gpt-6.2-sol','unknown'],
      ['model-high-tiered','model','unknown']
    ]) assert.deepEqual(normalizeModelRef(raw),{modelId,effort});
    assert.equal(normalizeModelRef('x'.repeat(90)+'-medium').modelId.length,80);
    const insert=db.prepare('INSERT INTO usage_entries(id,host,source,label,tokens,observed_at) VALUES(?,?,?,?,?,?)');
    insert.run('legacy-hydrogen-a','antigravity','history','gemini-4-hydrogen-tiered-high · legacy',12,'2026-12-21T00:00:00Z');
    insert.run('legacy-hydrogen-b','antigravity','history','gemini-4-hydrogen-medium · legacy',30,'2026-12-21T00:00:00Z');
    const snapshot=createDispatcher(db)('workspace.snapshot');
    assert.deepEqual(snapshot.models.filter(m=>m.id.startsWith('gemini-4-hydrogen')).map(m=>[m.id,m.usageStats]),[['gemini-4-hydrogen',{count:2,totalTokens:42,totalTurns:0,avgTokensPerSession:21,avgTokensPerTurn:null}]]);
    assert.equal(snapshot.diagnostics.schemaVersion,1);
    const batch=quickCalibrate(db,{confirm:true,ratings:[
      {modelId:'gemini-4-hydrogen-tiered-low',dimId:'code',score:80},
      {modelId:'claude-sonnet-5-5-high',effort:'Medium',dimId:'code',score:81}
    ]});
    assert.deepEqual(db.prepare('SELECT model_id,effort FROM rating_events WHERE batch_id=? ORDER BY model_id').all(batch.batchId).map(r=>({...r})),[
      {model_id:'claude-sonnet-5-5',effort:'Medium'},{model_id:'gemini-4-hydrogen',effort:'Low'}
    ]);
    revertImportBatch(db,{batchId:batch.batchId,confirm:true});
    db.prepare("DELETE FROM usage_entries WHERE id IN ('legacy-hydrogen-a','legacy-hydrogen-b')").run();
  });
  await test('v4.10 visible assistant context uses the preceding model and redacts both sides',()=>{
    for(const host of ['antigravity','codex']) {
      const agy=host==='antigravity',sourceDir=path.join(lab,'paired-'+host);
      fs.mkdirSync(sourceDir);
      const user=message=>agy?{type:'USER_INPUT',content:message}:{type:'event_msg',payload:{type:'user_message',message}};
      const context=model=>({type:'turn_context',payload:{model}});
      const assistant=content=>({type:'PLANNER_RESPONSE',model:'gemini-4-neon-tiered-high',content,thinking:'IGNORE_PRIVATE_THINKING'});
      const rows=agy?[
        user('Please use concise language in replies'),
        ...Array.from({length:3},()=>({type:'PLANNER_RESPONSE',model:'gemini-4-hydrogen-medium',content:''})),
        assistant('## Layout\nUse two columns with sk-synthetic-assistant'),
        {type:'PLANNER_RESPONSE',model:'gemini-4-carbon-high',content:'',thinking:'IGNORE_PRIVATE_THINKING'},
        user('Prefer one column, contact fixture@example.invalid'),
        user('Always include a clear conclusion')
      ]:[
        user('Please use concise language in replies'),
        context('gpt-6.2-sol'),context('gpt-6.2-sol'),context('gpt-6.2-sol'),
        context('gemini-4-neon-tiered-xhigh'),
        {type:'response_item',payload:{role:'assistant',content:[{type:'output_text',text:'## Layout\nUse two columns with sk-synthetic-assistant'},{type:'reasoning',text:'IGNORE_PRIVATE_THINKING'}]}},
        context('gpt-6.2-sol'),
        user('Prefer one column, contact fixture@example.invalid'),
        {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'Prefer one column, contact fixture@example.invalid'}]}},
        context('gpt-6.2-sol-medium'),
        {type:'event_msg',payload:{type:'agent_message',message:'Use a compact summary with password=synthetic-pass'}},
        user('Always include a clear conclusion')
      ];
      fs.writeFileSync(path.join(sourceDir,agy?'transcript.jsonl':'rollout-paired.jsonl'),rows.map(row=>JSON.stringify(row)).join('\n'));
      const preview=previewLocalSnippets(db,{host,sourceDir});
      assert.equal(preview.conversationsSampled,1);assert.equal(preview.snippetCount,3);
      const label=agy?'Antigravity':'Codex';
      const pair=preview.items.find(i=>i.text.includes('Prefer one column'));
      assert.equal(pair.text,`[${label} · gemini-4-neon · High] 上轮模型回复：Layout Use two columns with [REDACTED:api_key] ｜ 用户反馈：Prefer one column, contact [REDACTED:email]`);
      assert.deepEqual(pair.redactions,['api_key','email']);
      const first=preview.items.find(i=>i.text.includes('Please use concise'));
      assert(first.text.includes('用户需求：'));assert(first.text.length<=420);
      const last=preview.items.find(i=>i.text.includes('Always include'));
      assert.equal(agy?last.text.includes('用户需求：'):last.text.startsWith('[Codex · gpt-6.2-sol · Medium] 上轮模型回复：Use a compact summary with [REDACTED:credential] ｜ 用户反馈：'),true);
      assert.equal(preview.redactedCount,agy?1:2);
      for(const secret of ['sk-synthetic-assistant','fixture@example.invalid','synthetic-pass','IGNORE_PRIVATE_THINKING']) assert(!JSON.stringify(preview).includes(secret));
    }
  });
  await test('v4.10 extraction retries compatibility errors and reports safe queued diagnostics',async()=>{
    const apiDb=openV4Db(path.join(lab,'v410-api'));
    try {
      const endpoint='https://deepseek.invalid/v1',meta={endpoint,provider:'DeepSeek',model:'fixture'};
      createDispatcher(apiDb)('settings.set',{apis:{primary:{...meta,status:'online'}}});
      const preferences=[{category:'沟通习惯',text:'先简短给出结论，再按需要补充具体验证证据'}];
      const ratings=[{modelId:'gemini-4-neon-tiered-xhigh',dimId:'ui',score:91,effort:'High'},{modelId:'gemini-4-hydrogen-medium',dimId:'code',score:80}];
      const requests=[];
      const transport=createLiveExtractorTransport(apiDb,{fetchFn:async(url,options)=>{
        assert.equal(url,endpoint+'/chat/completions');
        requests.push(JSON.parse(options.body));
        if(requests.length===1) return new Response('response_format unsupported',{status:400});
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({preferences,ratings})}}]}));
      }});
      const args={host:'antigravity',snippets:['[Antigravity · gemini-4-neon · High] 上轮模型回复：布局已完成 ｜ 用户反馈：我喜欢这个布局'],confirm:true};
      const batch=await runExtractionBatch(apiDb,{...args,transport});
      assert.equal(requests.length,2);assert.deepEqual(requests[0].response_format,{type:'json_object'});
      assert(!Object.hasOwn(requests[1],'response_format'));assert.equal(requests[1].max_tokens,8192);
      assert.equal(batch.channelUsed,'primary');assert.equal(batch.ratingsImported,2);assert.equal(batch.preferencesPending,1);
      assert.deepEqual(apiDb.prepare('SELECT model_id,effort FROM rating_events WHERE batch_id=? ORDER BY model_id').all(batch.batchId).map(r=>({...r})),[
        {model_id:'gemini-4-hydrogen',effort:'Medium'},{model_id:'gemini-4-neon',effort:'High'}
      ]);
      assert.equal(apiDb.prepare('SELECT text FROM preferences WHERE batch_id=?').get(batch.batchId).text,preferences[0].text);
      for(const [errorCode,fetchFn] of [
        ['HTTP_400',async()=>new Response('synthetic provider secret',{status:400})],
        ['INVALID_EXTRACTOR_JSON',async()=>new Response('not JSON')],
        ['TRUNCATED_BY_REASONING',async()=>new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'',reasoning_content:'thinking'}}]}))],
        ['INVALID_EXTRACTOR_JSON',async()=>new Response(JSON.stringify({choices:[{message:{content:'{}'}}]}))],
        ['TIMEOUT',async()=>{throw new DOMException('synthetic provider secret','TimeoutError');}],
        ['TRANSPORT_FAILED',async()=>{throw new Error('synthetic provider secret');}]
      ]) {
        let calls=0;
        const failing=createLiveExtractorTransport(apiDb,{fetchFn:async(...params)=>{calls++;return fetchFn(...params);}});
        assert.deepEqual(await failing('primary',meta,args),{ok:false,errorCode});
        assert.equal(calls,errorCode==='HTTP_400'?2:1);
        const queued=await runExtractionBatch(apiDb,{...args,transport:failing});
        assert.equal(queued.queuedCount,1);assert.equal(queued.lastError,errorCode);
        assert.equal(queued.ratingsImported,0);assert.equal(queued.preferencesPending,0);
        revertImportBatch(apiDb,{batchId:queued.batchId,confirm:true});
      }
      const deferred=await runExtractionBatch(apiDb,{...args,enqueueOnly:true,transport});
      assert.equal(deferred.lastError,null);assert.equal(deferred.queuedCount,1);
      revertImportBatch(apiDb,{batchId:deferred.batchId,confirm:true});
      assert.equal(apiDb.prepare('PRAGMA user_version').get().user_version,1);
    } finally {apiDb.close();}
  });
  await test('v4.11 16 MiB conversation coverage and expanded redaction',()=>{
    const secrets=['eyJabcdefghijk.abcdefghijklmnop.abcdefghijklmn','postgresql://fixture:pass@db.invalid/schema','192.0.2.10:443','13800138000','D:\\fixture\\private\\notes.txt','file:///E:/fixture/private/notes.txt'];
    const redacted=redactText(secrets.join(' '));
    for(const type of ['jwt','db_uri','ip_addr','phone','local_path']) assert(redacted.text.includes('[REDACTED:'+type+']'),type);
    for(const secret of secrets) assert(!redacted.text.includes(secret));
    assert.equal(redactText('v1.2.3.4 [REDACTED:user_path]').text,'v1.2.3.4 [REDACTED:user_path]');
    for(const host of ['antigravity','codex']) {
      const agy=host==='antigravity',sourceDir=path.join(lab,'large-'+host),at='2026-12-21T00:00:00Z';
      fs.mkdirSync(sourceDir);
      const rows=agy?[
        {type:'USER_INPUT',content:'Always provide clear offline test evidence'},
        {type:'PLANNER_RESPONSE',model:'gemini-4-neon-high',content:'Synthetic visible response',input_tokens:20,created_at:at}
      ]:[
        {type:'turn_context',payload:{model:'gpt-6.2-sol'}},
        {type:'event_msg',payload:{type:'user_message',message:'Always provide clear offline test evidence'}},
        {type:'event_msg',timestamp:at,payload:{type:'token_count',info:{last_token_usage:{total_tokens:20}}}}
      ];
      rows.splice(1,0,{type:'synthetic_padding',content:'x'.repeat(3*1024*1024)});
      fs.writeFileSync(path.join(sourceDir,agy?'transcript.jsonl':'rollout-large.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n'));
      fs.writeFileSync(path.join(sourceDir,'oversized.json'),JSON.stringify({tokens:99,timestamp:at,content:'x'.repeat(2*1024*1024)}));
      const args={host,sourceDir},usage=previewUsageImport(db,args),preview=previewLocalSnippets(db,args);
      assert.equal(usage.itemCount,1);assert.equal(usage.skippedFiles,1);assert.equal(usage.totalTokens,20);
      assert.equal(preview.filesScanned,1);assert.equal(preview.snippetCount,1);
      const oversized=path.join(sourceDir,agy?'transcript.jsonl':'rollout-large.jsonl');
      fs.truncateSync(oversized,16*1024*1024+1);
      assert.equal(previewLocalSnippets(db,args).filesScanned,0);
      assert.equal(previewUsageImport(db,args).skippedFiles,2);
    }
  });
  await test('v4.11 samples distinct delegated deliveries alongside implicit-positive chat turns',()=>{
    const sourceDir=path.join(lab,'dual-signal');fs.mkdirSync(sourceDir);
    const user=message=>({type:'event_msg',payload:{type:'user_message',message}});
    const assistant=message=>({type:'event_msg',payload:{type:'agent_message',message}});
    const context=model=>({type:'turn_context',payload:{model}});
    const write=(name,rows)=>fs.writeFileSync(path.join(sourceDir,'rollout-'+name+'.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n'));
    const outcome='Completed normalization and offline tests.\n\nAll synthetic tests passed. '+ 'Evidence of correct behavior. '.repeat(12)+'fixture@example.invalid';
    write('task',[context('gpt-6.2-sol'),user('# v4.11 Backend Implementation Brief\nNormalize paths in D:\\fixture\\data\\test.json'),assistant('Intermediate response should not be used'),assistant(outcome),assistant(' ')]);
    const reply='Implemented the requested changes with all verification details.\n\n\n\n'+ 'Readable supporting detail. '.repeat(12)+' password=fixture-pass';
    const feedback='继续\n'+Array.from({length:12},(_,i)=>'验收下一步 '+i+'：保留证据').join('\n')+' 13800138000';
    write('chat',[context('gemini-4-neon-high'),user('Please implement a compact offline workflow'),assistant(reply),user(feedback),assistant(reply),user('好的')]);
    const preview=previewLocalSnippets(db,{host:'codex',sourceDir,limit:3});
    assert.equal(preview.conversationsSampled,2);assert.equal(preview.snippetCount,3);
    const task=preview.items.find(i=>i.sourceKind==='task'),chats=preview.items.filter(i=>i.sourceKind==='chat');
    assert(task.text.startsWith('[委派交付 · Codex · gpt-6.2-sol] 任务目标：'));assert.equal(task.effort,'unknown');
    assert(task.turns[0].body.includes('[REDACTED:local_path]'));assert(task.turns[1].body.includes('All synthetic tests passed'));
    assert(task.turns[1].body.length>200);assert(task.turns[1].body.includes('[REDACTED:email]'));
    assert(!JSON.stringify(task).includes('Intermediate response'));
    const pair=chats.find(i=>i.turns[1]?.body.includes('验收下一步'));
    assert(pair.turns[0].body.length>300);assert(pair.turns[0].body.includes('\n\n\n'));assert(!pair.turns[0].body.includes('\n\n\n\n'));
    assert(pair.turns[1].body.includes('[REDACTED:phone]'));assert(pair.turns[0].body.includes('[REDACTED:credential]'));
    assert(chats.some(i=>i.turns[1]?.body==='好的'));
    for(const value of ['fixture-pass','fixture@example.invalid','13800138000','D:\\fixture']) assert(!JSON.stringify(preview).includes(value));
    const agyDir=path.join(lab,'delegated-agy');fs.mkdirSync(agyDir);
    fs.writeFileSync(path.join(agyDir,'transcript.jsonl'),[
      {type:'SYSTEM_MESSAGE',content:'You are the subagent tasked with validating synthetic regression evidence.'},
      {type:'PLANNER_RESPONSE',model:'gemini-4-neon-high',content:outcome}
    ].map(r=>JSON.stringify(r)).join('\n'));
    const agy=previewLocalSnippets(db,{host:'antigravity',sourceDir:agyDir});
    assert.equal(agy.snippetCount,1);assert.equal(agy.items[0].sourceKind,'task');assert.equal(agy.items[0].effort,'High');
  });
  await test('v4.11 structured provenance round-trips through live mock, deferred queue and legacy snapshot',async()=>{
    const isolated=openV4Db(path.join(lab,'v411-provenance'));
    try {
      const dispatch=createDispatcher(isolated),bound=bindProject(isolated,root,{confirm:true});
      const meta={endpoint:'https://fixture.invalid/v1',provider:'Fixture Provider',model:'extractor-model'};
      dispatch('settings.set',{apis:{primary:{...meta,status:'online'}}});
      const snippets=[
        {text:'[Codex · fixture-model] 用户需求：Synthetic first snippet',turns:[{role:'你的需求（脱敏）',kind:'user',body:'first source'}]},
        {text:'[委派交付 · Codex · gpt-6.2-sol] task outcome fixture',sourceKind:'task',turns:[{role:'委派任务目标 fixture@example.invalid',kind:'user',body:'Task goal\n'+ '目标'.repeat(400)},{role:'模型交付结果',kind:'assistant',body:'Delivered all tests. password=fixture-pass'}]}
      ];
      const data={ratings:[{modelId:'gpt-6.2-sol',effort:'unknown',dimId:'code',score:89,confidence:0.75,sourceTag:'委派交付',brief:'单测验证一次全部通过',narrative:'完成委派测试，交付结果满足要求。',relatedPref:'重视测试证据',snippetIndex:2}],
        preferences:[{category:'协作节奏',text:'提供完整可复查的测试证据',narrative:'用户习惯在交付时确认测试证据。',snippetIndex:2}]};
      let prompt;
      const transport=createLiveExtractorTransport(isolated,{fetchFn:async(url,options)=>{
        assert.equal(url,meta.endpoint+'/chat/completions');prompt=JSON.parse(options.body).messages.at(-1).content;
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(data)}}]}));
      }});
      const args={host:'codex',snippets,confirm:true};
      const preview=previewExtraction(isolated,args);assert.equal(preview.items[1].turns[0].body.length,700);
      assert(!JSON.stringify(preview).includes('fixture-pass'));assert(!JSON.stringify(preview).includes('fixture@example.invalid'));
      const immediate=await runExtractionBatch(isolated,{...args,transport});
      assert.equal(immediate.ratingsImported,1);assert.equal(immediate.preferencesPending,1);
      assert(prompt.includes('[2] '+snippets[1].text));assert(!prompt.includes('fixture-pass'));
      const queued=await runExtractionBatch(isolated,{...args,projectId:bound.id,enqueueOnly:true});
      const job=isolated.prepare('SELECT * FROM collector_queue').get();
      assert.deepEqual(decryptQueuePayloadForTest(isolated,job).snippetTurns[1],preview.items[1].turns);
      assert.equal(queued.queuedCount,1);assert.equal((await drainQueue(isolated,{transport})).delivered,1);
      recordRatingEvent(isolated,{eventId:'legacy-rating',modelId:'legacy-model',summary:'Legacy summary',items:[{dimId:'code',score:75,reason:'Legacy reason'}]});
      quickCalibrate(isolated,{confirm:true,preferences:[{text:'Legacy preference',rationale:'Legacy rationale'}]});
      let snap=dispatch('workspace.snapshot');
      const imported=snap.models.find(m=>m.id==='gpt-6.2-sol').ratings;
      assert.equal(imported.length,2);
      for(const rating of imported) {
        const {brief,narrative,sourceTag,relatedPref,confidence}=data.ratings[0];
        assert.deepEqual({brief:rating.brief,narrative:rating.narrative,sourceTag:rating.sourceTag,relatedPref:rating.relatedPref,confidence:rating.confidence},{brief,narrative,sourceTag,relatedPref,confidence});
        assert.equal(rating.extractorModel,'Fixture Provider · extractor-model');assert.equal(rating.reason,brief);
        assert.deepEqual(rating.turns,preview.items[1].turns);
      }
      for(const p of snap.preferences.pending) {
        assert.equal(p.rationale,data.preferences[0].narrative);assert.equal(p.narrative,p.rationale);
        assert.equal(p.extractorModel,'Fixture Provider · extractor-model');assert.deepEqual(p.turns,preview.items[1].turns);
      }
      const accepted=snap.preferences.pending[0].id;
      dispatch('preferences.decide',{id:accepted,status:'active'});
      snap=dispatch('workspace.snapshot');
      assert.deepEqual(snap.preferences.history.find(p=>p.id===accepted).turns,preview.items[1].turns);
      assert.equal(snap.preferences.history.find(p=>p.text==='Legacy preference').rationale,'Legacy rationale');
      assert.equal(snap.models.find(m=>m.id==='legacy-model').ratings[0].narrative,'Legacy summary');
      assert.equal(snap.diagnostics.schemaVersion,1);assert(Buffer.byteLength(JSON.stringify(snap))<440*1024);
      const longTurns=[{role:'任务目标',kind:'user',body:'目标'.repeat(350)},{role:'交付结果',kind:'assistant',body:'完成'.repeat(350)}];
      const many=await runExtractionBatch(isolated,{host:'codex',confirm:true,snippets:[{text:snippets[1].text,turns:longTurns}],
        transport:()=>({ok:true,data:{ratings:Array.from({length:110},()=>({...data.ratings[0],snippetIndex:1}))}})});
      assert.equal(many.ratingsImported,110);
      snap=dispatch('workspace.snapshot');
      assert(Buffer.byteLength(JSON.stringify(snap))<450*1024);
      assert(snap.diagnostics.provenanceTurnsOmitted>0);
      assert(snap.models.find(m=>m.id==='gpt-6.2-sol').ratings.some(r=>r.turns?.[0].body===longTurns[0].body));
    } finally {isolated.close();}
  });
  await test('v4.11 authority sync is idempotent and confirmed reset is atomic',async()=>{
    const isolatedHome=path.join(lab,'v411-reset'),isolated=openV4Db(isolatedHome);
    try {
      const dispatch=createDispatcher(isolated),bound=bindProject(isolated,root,{confirm:true});
      dispatch('settings.set',{appearance:'frost'});
      setApiKey(isolated,'primary','fixture-vault-key');
      const authority=dispatch('auth_sources.sync');
      assert.equal(authority.syncedSources,8);assert.equal(authority.syncedScores,80);assert.equal(authority.snapshotVersion,'curated-2026-12');
      assert.equal(dispatch('auth_sources.sync').syncedScores,80);
      let snap=dispatch('workspace.snapshot');
      assert.equal(snap.authSources.length,8);assert(snap.authSources.every(s=>s.modelCount===10&&s.status==='online'&&s.focus!=='benchmark'));
      assert.equal(snap.models.length,10);assert(snap.models.every(m=>m.overall.buckets.authority.score>0));
      assert.equal(dispatch('auth_sources.toggle',{id:'swebench',status:'down'}).modelCount,10);
      dispatch('auth_sources.sync');
      const batch=quickCalibrate(isolated,{confirm:true,ratings:[{modelId:'fixture',dimId:'code',score:80}],preferences:['Fixture preference']});
      for(const scope of ['ratings.revoke','preferences.decide','handoff.save']) withIdempotentTx(isolated,scope,'reset-fixture',{},()=>({ok:true}));
      dispatch('preferences.revise',{id:isolated.prepare('SELECT id FROM preferences').get().id,text:'Revised fixture preference'});
      isolated.prepare('INSERT INTO usage_entries(id,host,source,label,tokens,observed_at) VALUES(?,?,?,?,?,?)').run('fixture-usage','codex','history','fixture',20,'2026-12-21T00:00:00Z');
      const eventId=isolated.prepare('SELECT event_id FROM rating_events WHERE batch_id=?').get(batch.batchId).event_id;
      enqueueJob(isolated,{kind:'perf',privacyClass:'standard',eventId,payload:{fixture:true}});
      const tables=['model_ratings','rating_events','preference_revisions','preferences','usage_entries','import_batches','collector_queue'];
      const counts=()=>tables.map(t=>isolated.prepare('SELECT COUNT(*) n FROM '+t).get().n);
      const before=counts();assert(before.every(n=>n===1));
      code(()=>dispatch('studio.reset_data',{confirm:'true'}),'CONFIRMATION_REQUIRED');assert.deepEqual(counts(),before);
      isolated.exec("CREATE TRIGGER fixture_abort BEFORE DELETE ON usage_entries BEGIN SELECT RAISE(ABORT,'fixture reset failure'); END");
      assert.throws(()=>dispatch('studio.reset_data',{confirm:true}));assert.deepEqual(counts(),before);
      isolated.exec('DROP TRIGGER fixture_abort');
      assert.deepEqual(dispatch('studio.reset_data',{confirm:true}),{reset:true,removedRatings:1,removedPreferences:1,removedUsage:1,removedBatches:1,removedQueue:1});
      assert(counts().every(n=>n===0));
      snap=dispatch('workspace.snapshot');
      assert.equal(snap.settings.appearance,'frost');assert(snap.projects.some(p=>p.id===bound.id));assert.equal(getApiKey(isolated,'primary'),'fixture-vault-key');
      assert.equal(snap.authSources.length,8);assert.equal(snap.models.length,10);assert.equal(snap.diagnostics.schemaVersion,1);
      assert.equal(isolated.prepare('SELECT count(*) n FROM auth_scores').get().n,80);
      assert.equal(isolated.prepare("SELECT count(*) n FROM receipts WHERE scope IN ('rating','ratings.revoke','preferences.decide')").get().n,0);
      assert.equal(isolated.prepare("SELECT count(*) n FROM receipts WHERE scope='handoff.save'").get().n,1);
    } finally {isolated.close();}
  });
  await test('v4.12 Chinese-adjacent credential redaction and degenerate extraction entries',async()=>{
    const url='https://github.com/org/repo';
    for(const input of ['修复api_key:校验','api_key:空值，','api_key:','检查Bearer fixture-token。','prefix_api_key=fixture','prefixBearer fixture-token','api_\x00key:密钥','-----BEGIN PRIVATE KEY','SK-abcdefghijklmnop']) {
      const {text}=redactText(input+'。 '+url);
      assert.equal(safeText(text),text);
      assert(text.includes(url),text);
      assert(!text.includes('fixture-token'),text);
    }
    const isolated=openV4Db(path.join(lab,'v412-extraction'));
    try {
      createDispatcher(isolated)('settings.set',{apis:{primary:{endpoint:'https://fixture.invalid/v1',status:'online'}}});
      const batch=await runExtractionBatch(isolated,{host:'codex',confirm:true,snippets:['Synthetic evidence'],transport:()=>({ok:true,data:{
        ratings:[{modelId:'\x00 ',dimId:'code',score:86},{modelId:'fixture',dimId:'code',score:86,verdict:'smooth',brief:'修复api_key:校验，检查Bearer fixture-token。',narrative:'\x01 '+url}],
        preferences:[{text:' \x00 '},{text:'修复api_key:空值，'+url}]
      }})});
      assert.equal(batch.ratingsImported,1);assert.equal(batch.preferencesPending,1);
      const snap=createDispatcher(isolated)('workspace.snapshot');
      const rating=snap.models.find(m=>m.id==='fixture').ratings[0];
      assert.equal(rating.verdict,'smooth');assert.equal(rating.narrative,url);
      assert(!JSON.stringify(snap).includes('fixture-token'));
      const transport=createLiveExtractorTransport(isolated,{fetchFn:async(_url,options)=>{
        assert(JSON.parse(options.body).messages.at(-1).content.includes('性价比'));
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({ratings:[
          {modelId:'fixture',dimId:'code',score:80},
          {modelId:'fixture',dimId:'code',score:86,verdict:'praise'}
        ]})}}]}));
      }});
      const result=await transport('primary',{endpoint:'https://fixture.invalid/v1'},{snippets:['Synthetic evidence']});
      assert.equal(result.ok,true);
      assert.deepEqual(result.data.ratings.map(r=>r.verdict),['minor_fix','praise']);
      code(()=>quickCalibrate(isolated,{confirm:true,ratings:[{modelId:' ',dimId:'code',score:86}]}),'INVALID_INPUT');
    } finally {isolated.close();}
  });
  await test('v4.12 fresh and legacy v1 dimension labels',()=>{
    const expected={ui:'界面与审美',code:'代码编写',fix:'调试排错',arch:'方案与推理',agent:'长任务执行',cn:'理解与沟通',speed:'性价比'};
    const legacy={ui:'前端审美',code:'工程实现',fix:'缺陷修复',arch:'架构推理',agent:'自主执行',cn:'中文表达',speed:'效率稳定'};
    const dimHome=path.join(lab,'v412-dimensions');
    const fresh=openV4Db(dimHome);
    const names=handle=>Object.fromEntries(createDispatcher(handle)('workspace.snapshot').dimensions.filter(d=>d.builtin).map(d=>[d.id,d.name]));
    try {
      assert.deepEqual(names(fresh),expected);
      const update=fresh.prepare('UPDATE dimensions SET name=? WHERE id=?');
      for(const [id,name] of Object.entries(legacy)) update.run(name,id);
      update.run('ui','ui');
      fresh.prepare('INSERT INTO dimensions VALUES(?,?,?,?,?,?)').run('custom_fixture','工程实现','[]',0,0,7);
    } finally {fresh.close();}
    const reader=openV4Db(dimHome,{readOnly:true});
    try {
      assert.deepEqual(names(reader),expected);
      assert.equal(reader.prepare("SELECT name FROM dimensions WHERE id='code'").get().name,legacy.code);
    } finally {reader.close();}
    const upgraded=openV4Db(dimHome);
    try {
      assert.deepEqual(Object.fromEntries(upgraded.prepare('SELECT id,name FROM dimensions WHERE builtin=1').all().map(r=>[r.id,r.name])),expected);
      assert.equal(upgraded.prepare("SELECT name FROM dimensions WHERE id='custom_fixture'").get().name,'工程实现');
      assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version,1);
    } finally {upgraded.close();}
  });
  await test('v4.12 baseline-anchored verdict scores with legacy and manual compatibility',()=>{
    const isolated=openV4Db(path.join(lab,'v412-scores'));
    try {
      isolated.exec("UPDATE auth_sources SET status='healthy'");
      const insert=isolated.prepare('INSERT INTO auth_scores(model_id,source_id,score,verified) VALUES(?,?,?,1)');
      const seed=(id,baseline,verdict,score,count,sourceIds=['swebench','livecode','aider'])=>{
        for(const source of sourceIds) insert.run(id,source,baseline);
        for(let i=0;i<count;i++) recordRatingEvent(isolated,{eventId:id+'-'+i,modelId:id,origin:'import',effort:'High',
          summary:JSON.stringify({v:2,verdict}),items:[{dimId:'code',score}]});
        return computeModelScore(isolated,id,'code').total;
      };
      assert(seed('smooth',95,'smooth',86,5)>95);
      assert(seed('praise',95,'praise',94,1)>95.5);
      assert(seed('rework',95,'rework',66,3)<85);
      const low=seed('lower',78,'smooth',86,5,['swebench']);
      assert(Math.abs(low-82.8)<0.3&&low<95);
      assert.equal(resolveEffectiveScore({origin:'manual',score:71,summary:'{"v":2,"verdict":"praise"}'},95),71);
      assert.equal(resolveEffectiveScore({origin:'import',score:85,confidence:0.75,summary:JSON.stringify({localOnly:true,summary:'{"v":2}'})},95),96.5);
      assert.equal(resolveEffectiveScore({origin:'import',score:85,confidence:0.75,summary:'legacy direct'},95),85);
      assert.equal(resolveEffectiveScore({origin:'import',score:80,summary:'{"v":2,"verdict":"minor_fix"}'},95),92);
      assert.equal(resolveEffectiveScore({origin:'live',score:30,summary:'{"v":2,"verdict":"fail"}'},95),45);
    } finally {isolated.close();}
  });
  await test('v4.12 snapshot token efficiency and dimension-anchored rating evidence',()=>{
    const isolated=openV4Db(path.join(lab,'v412-efficiency'));
    try {
      isolated.exec("UPDATE auth_sources SET status='healthy'");
      const auth=isolated.prepare('INSERT INTO auth_scores(model_id,source_id,score,verified,raw_metric) VALUES(?,?,?,1,?)');
      auth.run('fixture','swebench',95,null);auth.run('fixture','aa_index',88,'$0.20/task');
      const usage=isolated.prepare('INSERT INTO usage_entries(id,host,source,label,tokens,observed_at) VALUES(?,?,?,?,?,?)');
      usage.run('a','codex','history','fixture · first (2 轮)',100,'2026-12-21T00:00:00Z');
      usage.run('b','codex','history','fixture · second (3 轮)',200,'2026-12-21T00:00:00Z');
      usage.run('c','codex','history','fixture · session only',300,'2026-12-21T00:00:00Z');
      for(const [id,origin,score,summary] of [['smooth','import',86,'{"v":2,"verdict":"smooth"}'],['legacy','import',66,'{"v":2}'],['manual','manual',75,null]]) {
        recordRatingEvent(isolated,{eventId:id,modelId:'fixture',origin,summary,items:[{dimId:'code',score}]});
      }
      const model=createDispatcher(isolated)('workspace.snapshot').models.find(m=>m.id==='fixture');
      assert.deepEqual(model.usageStats,{count:3,totalTokens:600,totalTurns:5,avgTokensPerSession:200,avgTokensPerTurn:60});
      assert.deepEqual(model.efficiency,{avgTokensPerSession:200,avgTokensPerTurn:60,passRate:0.667,aaCostLabel:'$0.20/task',valueScore:88,tier:'balanced'});
      const ratings=Object.fromEntries(model.ratings.map(r=>[r.eventId,[r.verdict,r.effectiveScore]]));
      assert.deepEqual(ratings,{smooth:['smooth',96.5],legacy:['rework',66],manual:[null,75]});
    } finally {isolated.close();}
  });
  await test('v4.12 DPAPI cache hits, rotation, clearing and external replacement',t=>{
    const vaultHome=path.join(lab,'v412-cache'),vault=openV4Db(vaultHome),file=path.join(vaultHome,'secrets.dpapi');
    try {
      setApiKey(vault,'primary','fixture-first-key');
      const first=fs.readFileSync(file);
      const read=fs.readFileSync;
      let reads=0;
      t.mock.method(fs,'readFileSync',(name,...args)=>{
        if(name===file) reads++;
        return read(name,...args);
      });
      assert.equal(getApiKey(vault,'primary'),'fixture-first-key');
      getSecretStatus(vault);assert.equal(reads,0);
      setApiKey(vault,'primary','fixture-second-key');
      assert.equal(getApiKey(vault,'primary'),'fixture-second-key');assert.equal(reads,0);
      clearApiKey(vault,'primary');
      assert.equal(getApiKey(vault,'primary'),null);assert.equal(reads,0);
      fs.unlinkSync(file);
      assert.equal(getApiKey(vault,'primary'),null);
      fs.writeFileSync(file,first,{mode:0o600});
      assert.equal(getApiKey(vault,'primary'),'fixture-first-key');assert.equal(reads,1);
      getSecretStatus(vault);assert.equal(reads,1);
      fs.utimesSync(file,new Date(1000),new Date(1000));
      assert.equal(getApiKey(vault,'primary'),'fixture-first-key');assert.equal(reads,2);
    } finally {vault.close();}
  });
  await test('v4.12 old Codex quota readings survive transient misses',()=>{
    const isolated=openV4Db(path.join(lab,'v412-quota')),sessionsDir=path.join(lab,'quota-sessions');
    try {
      fs.mkdirSync(sessionsDir);
      const timestamp='2020-01-01T00:00:00.000Z',file=path.join(sessionsDir,'fixture.jsonl');
      fs.writeFileSync(file,JSON.stringify({timestamp,payload:{rate_limits:{primary:{used_percent:25}}}}));
      assert.equal(readCodexLocalQuota({sessionsDir}).stale,false);
      const dispatch=createDispatcher(isolated);
      dispatch('quotas.upsert',{host:'Codex',connected:true});
      const first=refreshConnectedQuotas(isolated,{sessionsDir})[0];
      assert.equal(first.left_5h,75);assert.equal(first.fetched_at,timestamp);
      fs.unlinkSync(file);
      const missed=refreshConnectedQuotas(isolated,{sessionsDir})[0];
      assert.equal(missed.stale,0);assert.equal(missed.fetched_at,timestamp);assert.equal(missed.left_5h,75);
      isolated.exec("UPDATE quota_snapshots SET left_5h=NULL,left_week=NULL WHERE host='Codex'");
      assert.equal(refreshConnectedQuotas(isolated,{sessionsDir})[0].stale,1);
    } finally {isolated.close();}
  });
  await test('v4.12 emoji boundary truncation never emits lone UTF-16 surrogates',()=>{
    const isolated=openV4Db(path.join(lab,'v412-surrogate')),dir=path.join(lab,'surrogate-codex');
    try {
      fs.mkdirSync(dir);
      const assistant='a'.repeat(699)+'🚀'+'后续正常文本';
      const user='可以，继续推进下一步处理这个模块，非常清楚！';
      const lines=[
        JSON.stringify({type:'turn_context',payload:{model:'gpt-6.3-astra'}}),
        JSON.stringify({type:'response_item',payload:{role:'assistant',content:[{type:'output_text',text:assistant}]}}),
        JSON.stringify({type:'event_msg',payload:{type:'user_message',message:user}})
      ];
      fs.writeFileSync(path.join(dir,'rollout-2026-12-22T00-00-00.jsonl'),lines.join('\n'));
      const res=previewLocalSnippets(isolated,{host:'codex',sourceDir:dir,limit:10});
      assert.equal(res.snippetCount,1);
      const rawJson=JSON.stringify(res);
      assert.equal(/\\u[dD][89aAbBc-fC-F][0-9a-fA-F]{2}/.test(rawJson),false);
      assert.equal(res.items[0].turns[0].body.isWellFormed(),true);
      assert.equal(res.items[0].text.isWellFormed(),true);
    } finally {isolated.close();}
  });
  await test('v4.13 canonical hosts, quota penalties, unlocked roles and revoked models',()=>{
    const isolated=openV4Db(path.join(lab,'v413-hosts'));
    try {
      const bound=bindProject(isolated,other,{confirm:true});
      const dispatch=createDispatcher(isolated);
      for(const [id,host] of [['codex-fixture','codex'],['agy-fixture','antigravity'],['claude-fixture','claude']]) {
        recordRatingEvent(isolated,{eventId:id,modelId:id,host,items:[{dimId:'code',score:80}]});
      }
      assert.equal(canonicalHostKey('Claude Code'),'claude');
      assert.equal(displayHostName('Custom Host'),'Custom Host');
      const models=[{modelId:'codex-fixture',host:'codex'},{modelId:'agy-fixture',host:'antigravity'},{modelId:'claude-fixture',host:'claude'}];
      const hosts=[{host:'Codex',connected:true,left5h:10,leftWeek:10},{host:'Antigravity',connected:true,left_5h:80,left_week:80},{host:'Claude Code',connected:false}];
      assert.equal(recommendTeam(isolated,bound.id,{models,hosts}).executor.modelId,'agy-fixture');
      dispatch('project.team.set',{projectId:bound.id,teamMode:'locked',lockedRoles:{executor:{model:'codex-fixture',host:'Codex'},architect:null}});
      const team=recommendTeam(isolated,bound.id,{models,hosts,contract:{roles:{tester:null}}});
      assert.equal(team.executor.modelId,'codex-fixture');assert.equal(team.executor.locked,true);
      assert.equal(team.architect.modelId,'agy-fixture');assert.equal(team.architect.locked,false);
      isolated.prepare("UPDATE projects SET team_mode='auto' WHERE id=?").run(bound.id);
      assert.equal(recommendTeam(isolated,bound.id,{models,hosts}).executor.modelId,'agy-fixture');
      for(const host of hosts) dispatch('quotas.upsert',{host:host.host,connected:host.connected,left5h:host.left5h??host.left_5h,leftWeek:host.leftWeek??host.left_week,billingKind:'subscription'});
      assert.equal(callTool(isolated,'studio_models',{projectRoot:other,recommend:true},'codex').team.executor.modelId,'agy-fixture');
      isolated.prepare('INSERT INTO role_runs(id,project_id,role,host,actual_model,created_at) VALUES(?,?,?,?,?,?)').run('host-run',bound.id,'tester','Codex','run-fixture','2026-12-22');
      isolated.prepare('INSERT INTO usage_entries(id,host,label,tokens) VALUES(?,?,?,?)').run('host-usage','antigravity','usage-fixture · test',10);
      const snapshot=()=>dispatch('workspace.snapshot').models;
      const hostById=Object.fromEntries(snapshot().map(m=>[m.id,m.host]));
      assert.deepEqual(hostById,{'agy-fixture':'Antigravity','claude-fixture':'Claude Code','codex-fixture':'Codex','run-fixture':'Codex','usage-fixture':'Antigravity'});
      revokeRatingEvent(isolated,'claude-fixture');
      assert(!snapshot().some(m=>m.id==='claude-fixture'));
      assert(!modelScores(isolated).some(m=>m.modelId==='claude-fixture'));
    } finally {isolated.close();}
  });
  await test('v4.13 live drain delivers pre-config private jobs and honors extraction flags',async()=>{
    const isolated=openV4Db(path.join(lab,'v413-drain'));
    const previousOffline=process.env.STUDIO_OFFLINE_ONLY;
    delete process.env.STUDIO_OFFLINE_ONLY;
    try {
      const bound=bindProject(isolated,other,{confirm:true});
      setProjectPrivacy(isolated,bound.id,{privacyMode:'private'});
      const calls=[];
      const data={ratings:[{modelId:'queued-fixture',dimId:'code',score:86}],preferences:[{text:'Synthetic preference'}]};
      const dispatch=createDispatcher(isolated,{fetchFn:async url=>{
        calls.push(url);
        if(url.endsWith('/chat/completions')&&!url.endsWith('/v1/chat/completions')) return new Response(null,{status:404});
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(data)}}]}));
      }});
      const args={projectId:bound.id,host:'codex',confirm:true,snippets:['Synthetic evidence'],enqueueOnly:true};
      const ratings=await dispatch('coldstart.run_extract',{...args,includePrefs:false});
      const prefs=await dispatch('coldstart.run_extract',{...args,includeRatings:false});
      assert.equal(ratings.queuedCount,1);assert.equal(prefs.queuedCount,1);
      dispatch('settings.set',{apis:{primary:{endpoint:'https://primary.invalid',status:'online'},privateBackup:{endpoint:'https://private.invalid',status:'online'}}});
      const drained=await dispatch('arbiter.drain',{liveExtract:true});
      assert.equal(drained.delivered,2);assert.equal(drained.revoked,0);
      assert.deepEqual(calls,['https://private.invalid/chat/completions','https://private.invalid/v1/chat/completions','https://private.invalid/chat/completions','https://private.invalid/v1/chat/completions']);
      assert.equal(isolated.prepare('SELECT batch_id FROM rating_events').get().batch_id,ratings.batchId);
      assert.equal(isolated.prepare('SELECT batch_id FROM preferences').get().batch_id,prefs.batchId);
      const queued=await dispatch('coldstart.run_extract',args);assert.equal(queued.queuedCount,1);
      dispatch('settings.set',{apis:{privateBackup:{endpoint:'https://changed.invalid'}}});
      assert.equal((await dispatch('arbiter.drain',{liveExtract:true})).revoked,1);
      assert.equal(calls.length,4);
    } finally {
      if(previousOffline===undefined) delete process.env.STUDIO_OFFLINE_ONLY;else process.env.STUDIO_OFFLINE_ONLY=previousOffline;
      isolated.close();
    }
  });
  await test('v4.13 orphan secret temporary files permit opening and stale cleanup',()=>{
    const isolatedHome=path.join(lab,'v413-orphan');
    openV4Db(isolatedHome).close();
    const stale=path.join(isolatedHome,'secrets.dpapi.12345678-1234-1234-1234-123456789abc.tmp');
    fs.writeFileSync(stale,'synthetic',{mode:0o600});
    fs.utimesSync(stale,new Date(0),new Date(0));
    openV4Db(isolatedHome).close();
    assert(fs.existsSync(stale));
    const replies=runProtocol('./daemon.mjs',[isolatedHome],[{protocolVersion:1,requestId:'health',method:'health'},{protocolVersion:1,requestId:'shutdown',method:'shutdown'}]);
    assert.equal(replies[0].ok,true);assert(!fs.existsSync(stale));
  });
  await test('v4.13 redaction preserves ordinary identifiers and connectivity retries /v1',async()=>{
    const ordinary='task-manager desktop-v4 ask-user highs_lows disk-io mask-key';
    assert.equal(redactText(ordinary).text,ordinary);
    assert.equal(redactText(ordinary+' sk-synthetic-key ghp_synthetic_token').text,ordinary+' [REDACTED:api_key] [REDACTED:github_token]');
    const urls=[];
    const probe=await testApiEndpoint({endpoint:'https://fixture.invalid',model:'fixture'},{fetchFn:async(url,options)=>{
      urls.push(url);
      return new Response(null,{status:options.method==='POST'&&url.endsWith('/v1/chat/completions')?200:404});
    }});
    assert.equal(probe.ok,true);
    assert.deepEqual(urls,['https://fixture.invalid/models','https://fixture.invalid/v1/models','https://fixture.invalid/chat/completions','https://fixture.invalid/v1/chat/completions']);
  });
  await test('v4.13 overall rating bucket uses each dimension authority baseline',()=>{
    const isolated=openV4Db(path.join(lab,'v413-baselines'));
    try {
      isolated.exec("UPDATE auth_sources SET status='healthy'");
      const insert=isolated.prepare('INSERT INTO auth_scores(model_id,source_id,score,verified) VALUES(?,?,?,1)');
      insert.run('fixture','swebench',95);insert.run('fixture','webdev_arena',80);
      for(const dimId of ['code','ui']) recordRatingEvent(isolated,{eventId:dimId,modelId:'fixture',origin:'import',effort:'High',summary:'{"v":2,"verdict":"smooth"}',items:[{dimId,score:86}]});
      const model=createDispatcher(isolated)('workspace.snapshot').models.find(m=>m.id==='fixture');
      assert.equal(model.byDim.code.buckets.history.score,96.5);
      assert.equal(model.byDim.ui.buckets.history.score,86);
      assert.equal(model.overall.buckets.history.score,(96.5+86)/2);
      assert.equal(model.overall.buckets.history.score,model.ratings.reduce((sum,row)=>sum+row.effectiveScore,0)/2);
    } finally {isolated.close();}
  });
} finally {
  db?.close();
  // SQLite backup snapshots are read-only. Clear the fixture's read-only bit for cleanup.
  const backups=path.join(home,'backups');
  if(fs.existsSync(backups)) for(const file of fs.readdirSync(backups)) fs.chmodSync(path.join(backups,file),0o600);
  assert.equal(path.dirname(lab),fs.realpathSync.native(process.env.STUDIO_TEST_ROOT||os.tmpdir()));
  assert.match(path.basename(lab),/^studio-v4-test-[A-Za-z0-9]{6}$/);
  fs.rmSync(lab,{recursive:true,force:true});
}
