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
} finally {
  db?.close();
  // SQLite backup snapshots are read-only. Clear the fixture's read-only bit for cleanup.
  const backups=path.join(home,'backups');
  if(fs.existsSync(backups)) for(const file of fs.readdirSync(backups)) fs.chmodSync(path.join(backups,file),0o600);
  assert.equal(path.dirname(lab),fs.realpathSync.native(process.env.STUDIO_TEST_ROOT||os.tmpdir()));
  assert.match(path.basename(lab),/^studio-v4-test-[A-Za-z0-9]{6}$/);
  fs.rmSync(lab,{recursive:true,force:true});
}
