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
import {getSetting,migrateFromS2,openV4Db,setSetting,sha,verifyPrivateHome,withIdempotentTx} from './db.mjs';
import {bindProject,checkGitAction,checkWriteBoundary,evaluatePolicy,resolveProjectIdentity,setProjectPrivacy} from './policy.mjs';
import {computeModelScore,recordRatingEvent,recommendTeam,revokeRatingEvent,summarizeProjectRoles} from './scoring.mjs';
import {callTool,decidePreference} from './mcp.mjs';
import {applyConnection,previewConnection,uninstallConnection,verifyConnection} from './global-connect.mjs';
import {arbiterStatus,enqueueJob,submitOrEnqueue,drainQueue,purgeQueue,decryptQueuePayloadForTest} from './arbiter.mjs';
import {redactText,previewUsageImport,importUsageBatch,previewExtraction,runExtractionBatch,quickCalibrate,listImportBatches,revertImportBatch} from './coldstart.mjs';
import {createDispatcher} from './daemon.mjs';
import {setGuards} from './guards.mjs';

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
    code(()=>tool('studio_resume',{}),'UNBOUND_PROJECT');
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
    assert.equal(initial.dimensions.find(d=>d.id==='ui').name,'前端审美');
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
    assert.equal(snapshot.models.find(m=>m.id==='phase2-model').host,'codex');
    assert.equal(snapshot.models.find(m=>m.id==='split').ratings.length,0);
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
    code(()=>previewUsageImport(db,{host,sourceDir:home}),'UNSAFE_PATH');
    code(()=>importUsageBatch(db,args),'CONFIRMATION_REQUIRED');
    const batch=importUsageBatch(db,{...args,confirm:true});assert.equal(batch.inserted,2);
    const duplicate=importUsageBatch(db,{...args,confirm:true});assert.equal(duplicate.inserted,0);assert.equal(duplicate.skippedDuplicates,2);
    assert.equal(revertImportBatch(db,{batchId:batch.batchId,confirm:true}).removedUsage,2);
    assert.equal(listImportBatches(db).find(b=>b.id===batch.batchId).status,'reverted');
    code(()=>revertImportBatch(db,{batchId:batch.batchId,confirm:true}),'ALREADY_REVERTED');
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
} finally {
  db?.close();
  // SQLite backup snapshots are read-only. Clear the fixture's read-only bit for cleanup.
  const backups=path.join(home,'backups');
  if(fs.existsSync(backups)) for(const file of fs.readdirSync(backups)) fs.chmodSync(path.join(backups,file),0o600);
  assert.equal(path.dirname(lab),fs.realpathSync.native(process.env.STUDIO_TEST_ROOT||os.tmpdir()));
  assert.match(path.basename(lab),/^studio-v4-test-[A-Za-z0-9]{6}$/);
  fs.rmSync(lab,{recursive:true,force:true});
}
