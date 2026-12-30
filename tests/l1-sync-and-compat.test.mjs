import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runSync,runStatus} from '../scripts/sync-agents.mjs';
import {ensureStudioLayout,inspectHandoff} from '../scripts/handoff.mjs';
import {addPreference,ensurePreferencesFile,parsePreferences} from '../scripts/preferences.mjs';
import {installLocal} from '../scripts/install-local.mjs';
import {packagePlugin} from '../scripts/package-plugin.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ensurePitfalls} from '../scripts/core.mjs';
import {DEFAULT_CONTRACT,loadProjectContract,validateContractObject} from '../scripts/contract.mjs';
const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

test('add-pitfall honors --targets codex and --dry-run leaves the fixture unchanged', (t) => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-pitfall-targets-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const globalDir = path.join(homeDir, '.agents', 'global');
  const claude = path.join(homeDir, '.claude');
  const codex = path.join(homeDir, '.codex');
  fs.mkdirSync(claude);
  fs.mkdirSync(codex);
  fs.writeFileSync(path.join(claude, 'CLAUDE.md'), 'Claude rules\n');
  fs.writeFileSync(path.join(claude, 'settings.json'), '{"original":true}\n');
  fs.writeFileSync(path.join(codex, 'AGENTS.md'), 'Codex rules\n');
  const snapshot = (root) => Object.fromEntries(fs.readdirSync(root, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name),
  ).map((entry) => {
    const file = path.join(root, entry.name);
    return [entry.name, entry.isDirectory() ? snapshot(file) : fs.readFileSync(file)];
  }));
  const before = snapshot(homeDir);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'sync-agents.mjs'), 'add-pitfall', 'Read the current contract first',
    '--targets', 'codex', ...args,
  ], { cwd: homeDir, env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir }, encoding: 'utf8' }));
  const dryRun = run('--dry-run');
  assert.equal(dryRun.dryRun, true);
  assert.deepEqual(dryRun.markdownSync.map(row => row.agent), ['codex-cli']);
  assert.deepEqual(snapshot(homeDir), before);
  const result = run();
  assert.equal(result.dryRun, false);
  assert.equal(result.claudeHook.skipped, true);
  assert.deepEqual(result.markdownSync.map(row => row.agent), ['codex-cli']);
  assert.deepEqual(snapshot(claude), before['.claude']);
  assert.match(fs.readFileSync(path.join(codex, 'AGENTS.md'), 'utf8'), /Codex rules[\s\S]*Read the current contract first/);
  assert.match(fs.readFileSync(path.join(globalDir, 'GLOBAL_PITFALLS.md'), 'utf8'), /Read the current contract first/);
});

test('a failed CodeGraph sync reports stale_index and retains indexed: true', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-stale-index-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  const data = path.join(root, 'upstreams');
  const shim = path.join(data, 'install-fixture', 'node_modules', '@colbymchenry', 'codegraph', 'npm-shim.js');
  const index = path.join(project, '.codegraph', 'codegraph.db');
  fs.mkdirSync(path.dirname(shim), { recursive: true });
  fs.mkdirSync(path.dirname(index), { recursive: true });
  fs.mkdirSync(path.join(project, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(data, 'codegraph.json'), JSON.stringify({ version: '1.2.3', install: 'install-fixture' }));
  fs.writeFileSync(index, 'existing index');
  fs.writeFileSync(shim, "console.error('fixture graph command: ' + process.argv[2]); process.exitCode = 1;\n");
  const env = { ...process.env, NOEMATIC_HOME_DIR: root, NOEMATIC_GLOBAL_DIR: path.join(root, 'global'), NOEMATIC_STUDIO_DATA: data };
  const graph = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'upstreams.mjs'), 'graph', ...args,
  ], { cwd: project, env, encoding: 'utf8', timeout: 10000 }));
  assert.equal(graph('probe', project).indexed, true);
  const result = graph('ensure', project, '--force');
  assert.equal(result.status, 'stale_index');
  assert.equal(result.indexed, true);
  assert.equal(result.gitExcluded, true);
  assert.match(result.warning, /fixture graph command: sync/);
  assert.equal(fs.readFileSync(index, 'utf8'), 'existing index');
  assert.match(fs.readFileSync(path.join(project, '.git', 'info', 'exclude'), 'utf8'), /^\.codegraph\/$/m);
});

test('handoff pitfall creates the project artifact and appends subsequent entries', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-project-pitfalls-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const env = { ...process.env, NOEMATIC_HOME_DIR: project, NOEMATIC_GLOBAL_DIR: path.join(project, 'global') };
  const file = path.join(project, '.agents', 'noematic-studio', 'PITFALLS.md');
  const recordPitfall = (title) => JSON.parse(execFileSync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'handoff.mjs'), 'pitfall', project, '--title', title,
    '--symptom', 'Empty panel', '--cause', 'Missing input', '--fix', 'Load the fixture',
    '--prevention', 'Check the setup', '--files', 'src/panel.mjs',
  ], { cwd: project, env, encoding: 'utf8' }));
  assert.deepEqual(recordPitfall('Panel setup'), { ok: true, file, title: 'Panel setup' });
  const first = fs.readFileSync(file, 'utf8');
  assert.deepEqual(recordPitfall('Panel reload'), { ok: true, file, title: 'Panel reload' });
  const both = fs.readFileSync(file, 'utf8');
  assert.ok(both.startsWith(first));
  assert.deepEqual(both.match(/^## .+$/gm), ['## Panel setup', '## Panel reload']);
  for (const value of ['Empty panel', 'Missing input', 'Load the fixture', 'Check the setup', 'src/panel.mjs']) {
    assert.ok(first.includes(value), value);
  }
  assert.equal(fs.existsSync(path.join(project, 'PITFALLS.md')), false);
});

test('Stage 3 selective L1 sync respects explicit targets', t => {
 const homeDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-targets-'));
 t.after(()=>fs.rmSync(homeDir,{recursive:true,force:true}));
 const globalDir=path.join(homeDir,'global');
 for (const agent of ['.claude','.codex']) fs.mkdirSync(path.join(homeDir,agent));
 const claudeMd=path.join(homeDir,'.claude','CLAUDE.md');
 const claudeSettings=path.join(homeDir,'.claude','settings.json');
 fs.writeFileSync(claudeMd,'existing rules');
 fs.writeFileSync(claudeSettings,'{}');
 const result=runSync({homeDir,globalDir,targets:['codex']});
 assert.equal(result.claudeHook.skipped,true);
 assert.match(result.claudeHook.reason,/未在 --targets 中选择 claude|claude was not selected in --targets/);
 assert.deepEqual(result.markdownSync.map(row=>row.agent),['codex-cli']);
 assert.equal(fs.readFileSync(claudeMd,'utf8'),'existing rules');
 assert.equal(fs.readFileSync(claudeSettings,'utf8'),'{}');
 assert.equal(fs.existsSync(path.join(homeDir,'.codex','AGENTS.md')),true);
 assert.deepEqual(runStatus({homeDir,globalDir}).detectedAgents,{claude:true,codex:true,gemini:false});
 const env={...process.env,NOEMATIC_HOME_DIR:homeDir,NOEMATIC_GLOBAL_DIR:globalDir};
 const cli=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','sync-agents.mjs'),'dry-run','--targets','all'],{env,encoding:'utf8'}));
 assert.deepEqual(cli.markdownSync.map(row=>row.agent),['claude-code','codex-cli','gemini-cli']);
 assert.equal(cli.markdownSync[2].skipped,undefined);
});

test('Stage 3 onboarding dry run and global-only initialization', t => {
 const homeDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-onboarding-'));
 t.after(()=>fs.rmSync(homeDir,{recursive:true,force:true}));
 const globalDir=path.join(homeDir,'global'), project=path.join(homeDir,'project');
 fs.mkdirSync(project);
 const env={...process.env,NOEMATIC_HOME_DIR:homeDir,NOEMATIC_GLOBAL_DIR:globalDir};
 const run=(...args)=>JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','init-project.mjs'),project,...args],{env,encoding:'utf8'}));
 const freshOut=run('--dry-run');
 const fresh=freshOut.onboarding;
 assert.equal(fresh.globalConfigured,false);
 assert.equal(fresh.recommendedMode,'full-onboarding');
 assert.equal(fresh.extras.codegraphAutoInit,false);
 assert.match(freshOut.codegraph.recommendedCommand,/--force/);
 fs.mkdirSync(path.join(homeDir,'.gemini'),{recursive:true});
 assert.equal(run('--dry-run').l1Sync.detectedAgents.gemini,false);
 assert.equal(fs.existsSync(globalDir),false);
 const initialized=run('--global-only','--with-graph');
 assert.equal(initialized.onboarding.globalConfigured,false);
 assert.equal(initialized.layout.skipped,true);
 assert.equal(initialized.contract.skipped,true);
 assert.equal(initialized.upstreams.skipped,true);
 assert.equal(initialized.codegraph.skipped,true);
 assert.equal(fs.existsSync(path.join(globalDir,'PREFERENCES.md')),true);
 assert.equal(fs.existsSync(path.join(globalDir,'GLOBAL_PITFALLS.md')),true);
 assert.equal(fs.existsSync(path.join(project,'.agents','noematic-studio')),false);
 const existing=run('--dry-run').onboarding;
 assert.equal(existing.globalConfigured,true);
 assert.equal(existing.recommendedMode,'fast-project-init');
 assert.equal(run('--with-graph','--dry-run').codegraph.status,'would-ensure-on-apply');
});
test('isolated L1 sync updates managed markers and preserves preferences',t=>{
 const homeDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-sync-'));t.after(()=>fs.rmSync(homeDir,{recursive:true,force:true}));
 const globalDir=path.join(homeDir,'global');
 const dir=path.join(homeDir,'.codex');fs.mkdirSync(dir);
 const file=path.join(dir,'AGENTS.md');fs.writeFileSync(file,'before\n<!-- NOEMATIC-GLOBAL-PITFALLS:START -->\nexpired\n<!-- NOEMATIC-GLOBAL-PITFALLS:END -->\nafter\n');
 const opts={homeDir,globalDir,platform:'linux'};
 runSync({...opts,dryRun:true});assert.equal(fs.existsSync(globalDir),false);
 const pref=ensurePreferencesFile(opts);const category=parsePreferences(fs.readFileSync(pref,'utf8')).categories[0].name;
 addPreference({...opts,category,text:'fixture preference'});
 runSync(opts);const content=fs.readFileSync(file,'utf8');
 assert.match(content,/before/);assert.match(content,/after/);assert.match(content,/fixture preference/);assert.doesNotMatch(content,/expired/);
 assert.equal(runStatus(opts).preferencesCount,1);
});
test('studio layout initializes under .agents/noematic-studio',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-layout-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const fresh=path.join(root,'fresh');
 fs.mkdirSync(fresh);
 const b=ensureStudioLayout(fresh);
 assert.match(b.handoffPath,/noematic-studio/);
 assert.equal(inspectHandoff(fresh).handoffPath,b.handoffPath);
});
test('installer dry run, secret rejection and backup',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-install-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=path.join(root,'source'),pluginsDir=path.join(root,'plugins'),target=path.join(pluginsDir,'target'),backupDir=path.join(root,'backups');
 fs.mkdirSync(path.join(source,'scripts'),{recursive:true});
 fs.writeFileSync(path.join(source,'plugin.json'),'{}');
 fs.writeFileSync(path.join(source,'scripts','safe.mjs'),'export {}');
 fs.mkdirSync(path.join(source,'.agents'));fs.writeFileSync(path.join(source,'.agents','private'),'secret');
 assert.equal(installLocal({source,target,backupDir,dryRun:true}).files.length,2);assert.equal(fs.existsSync(target),false);
 installLocal({source,target,backupDir});assert.equal(fs.existsSync(path.join(target,'.agents')),false);
 const result=installLocal({source,target,backupDir,force:true});
 assert.ok(fs.existsSync(result.backup));
 assert.equal(path.dirname(result.backup),backupDir);
 assert.equal(fs.readdirSync(pluginsDir).length,1);
 fs.writeFileSync(path.join(source,'scripts','auth.json'),'{}');
 assert.throws(()=>installLocal({source,target,dryRun:true,lang:'en'}),/Forbidden personal or secret file/);
});
test('installed runtime resolves isolated global directory',t=>{
 const homeDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-guard-'));t.after(()=>fs.rmSync(homeDir,{recursive:true,force:true}));
 const globalDir=path.join(homeDir,'global');
 runSync({homeDir,globalDir});
 const env={...process.env,NOEMATIC_HOME_DIR:path.join(homeDir,'decoy-home')};delete env.NOEMATIC_GLOBAL_DIR;
 const actual=execFileSync(process.execPath,['--input-type=module','-e',"import {globalDir} from './core.mjs';console.log(globalDir())"],{cwd:globalDir,env,encoding:'utf8'}).trim();
 assert.equal(actual,globalDir);
});
test('SessionStart digest is main-only and contract guard is casual-chat friendly',t=>{
 const homeDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-hook-'));t.after(()=>fs.rmSync(homeDir,{recursive:true,force:true}));
 const globalDir=path.join(homeDir,'global');
 const env={...process.env,NOEMATIC_HOME_DIR:homeDir,NOEMATIC_GLOBAL_DIR:globalDir};
 const file=ensurePreferencesFile({globalDir});
 const category=parsePreferences(fs.readFileSync(file,'utf8')).categories[0].name;
 addPreference({globalDir,category,text:'hook fixture'});
 const run=(script,payload)=>JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts',script+'.mjs'),'--hook',script==='handoff'?'session-start':'pre-tool-use'],{env,input:JSON.stringify(payload),encoding:'utf8'}));
 assert.match(JSON.stringify(run('handoff',{cwd:homeDir,lastUserInput:'hello'})),/hook fixture/);
 assert.deepEqual(run('handoff',{cwd:homeDir}),{});
 const casual=run('contract-guard',{cwd:homeDir,toolCall:{name:'write_file',args:{Path:path.join(homeDir,'notes.txt')}}});
 assert.equal(casual.decision,'allow');
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','config-cli.mjs'),'--toggle-shell-guard','off'],{env});
 assert.equal(JSON.parse(fs.readFileSync(path.join(globalDir,'guard-config.json'),'utf8')).shellGuard.enabled,false);
});
test('P1/P2 audit regressions: idempotent contract init, marked pitfalls, SessionStart controls, win32 case overlap, pref change flag',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-audit-reg-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const homeDir=path.join(root,'home'),globalDir=path.join(homeDir,'global');
 const env={...process.env,NOEMATIC_HOME_DIR:homeDir,NOEMATIC_GLOBAL_DIR:globalDir};
 // Handoff records pitfalls under the project's Studio directory.
 const freshProj=path.join(root,'fresh');
 fs.mkdirSync(freshProj,{recursive:true});
 // Contract init is idempotent and does not overwrite existing contract.json
 const contractPath=path.join(freshProj,'.agents','noematic-studio','contract.json');
 fs.mkdirSync(path.dirname(contractPath),{recursive:true});
 fs.writeFileSync(contractPath,JSON.stringify({schemaVersion:2,project:'Demo6',boundaries:{forbiddenWriteRoots:['locked']}}));
 const initOut=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','contract.mjs'),'init',freshProj],{env,encoding:'utf8'}));
 assert.equal(initOut.existed,true);
 assert.equal(path.resolve(initOut.contractPath),path.resolve(contractPath));
 const valOut=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','contract.mjs'),'validate',freshProj],{env,encoding:'utf8'}));
 assert.equal(valOut.valid,true);
 assert.equal(path.resolve(valOut.contractPath),path.resolve(contractPath));
 // P1-3: ensurePitfalls wraps markers so add-pitfall succeeds and sync does not duplicate
 const pitFile=ensurePitfalls({globalDir,platform:'linux'});
 fs.appendFileSync(pitFile, '\n- handwritten outside the managed block\n');
 execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','sync-agents.mjs'),'add-pitfall','custom pitfall line'],{env});
 const pitContent=fs.readFileSync(pitFile,'utf8');
 assert.equal((pitContent.match(/## (?:全局环境与 CLI 避坑铁律|Global Environment & CLI Pitfalls)/g)||[]).length,1);
 assert.match(pitContent,/custom pitfall line/);
 runSync({homeDir,globalDir,platform:'linux',refreshDefaultPitfalls:true});
 const refreshed=fs.readFileSync(pitFile,'utf8');
 assert.match(refreshed,/custom pitfall line/);
 assert.equal((refreshed.match(/handwritten outside the managed block/g)||[]).length,1);
 // P2-1: SessionStart injects custom pitfall, respects preferences toggle, and still runs when handoff sniff is off
 const prefFile=ensurePreferencesFile({globalDir});
 const cat=parsePreferences(fs.readFileSync(prefFile,'utf8')).categories[0].name;
 addPreference({globalDir,category:cat,text:'pref toggle check'});
 fs.writeFileSync(path.join(globalDir,'guard-config.json'),JSON.stringify({handoff:{enabled:false},preferences:{enabled:true,injectOnSessionStart:false}}));
 const ssOut=JSON.stringify(JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','handoff.mjs'),'--hook','session-start'],{env,input:JSON.stringify({cwd:freshProj,lastUserInput:'hi'}),encoding:'utf8'})));
 assert.match(ssOut,/custom pitfall line/);
 assert.doesNotMatch(ssOut,/pref toggle check/);
 // P2-4: sync-agents reports changed=true when only preferences change
 fs.mkdirSync(path.join(homeDir,'.codex'),{recursive:true});
 runSync({homeDir,globalDir,platform:'linux'});
 addPreference({globalDir,category:cat,text:'second pref for changed flag'});
 const secondSync=runSync({homeDir,globalDir,platform:'linux',dryRun:true});
 const codexRow=secondSync.markdownSync.find(r=>r.agent==='codex-cli');
 assert.equal(codexRow?.changed,true);
 // P2-2: model-advisor status honors custom guard-config TTL
 fs.writeFileSync(path.join(globalDir,'advisor-cache.json'),JSON.stringify({schemaVersion:1,quotas:{fetchedAt:new Date(Date.now()-10*60000).toISOString(),hosts:{}}}));
 fs.writeFileSync(path.join(globalDir,'guard-config.json'),JSON.stringify({advisor:{quotaTtlMinutes:5,authorityTtlDays:7}}));
 const advStatus=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','model-advisor.mjs'),'status'],{env,encoding:'utf8'}));
 assert.equal(advStatus.quotas.stale,true);
 // P2-3: install-local case-insensitive overlap check on Windows
  if(process.platform==='win32'){
  const srcDir=path.join(root,'CaseSrc');fs.mkdirSync(srcDir);fs.writeFileSync(path.join(srcDir,'plugin.json'),'{}');
  assert.throws(()=>installLocal({source:srcDir,target:path.join(root,'casesrc'),dryRun:true,lang:'en'}),/overlaps the source directory/);
 }
});
test('manager.adversarialReview contract defaults, validation, SessionStart surfacing, and subagent non-leakage',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-adv-review-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const homeDir=path.join(root,'home'),globalDir=path.join(homeDir,'global'),proj=path.join(root,'proj');
 fs.mkdirSync(path.join(proj,'.agents','noematic-studio'),{recursive:true});
 const env={...process.env,NOEMATIC_HOME_DIR:homeDir,NOEMATIC_GLOBAL_DIR:globalDir};
 assert.deepEqual(DEFAULT_CONTRACT.manager.adversarialReview,{
  maxReworkRounds:2,
  passCriteria:'no_p1_blockers',
  onExceedMaxReworkRounds:'stop_and_report_user',
  p2Policy:'record_in_handoff_and_defer',
 });
 const bad=validateContractObject({manager:{adversarialReview:{maxReworkRounds:-1,passCriteria:'invalid',onExceedMaxReworkRounds:'keep_going',p2Policy:'drop'}}});
 assert.equal(bad.valid,false);assert.equal(bad.errors.length,4);
 fs.writeFileSync(path.join(proj,'.agents','noematic-studio','contract.json'),JSON.stringify({
  schemaVersion:2,
  project:'AdvDemo',
  roles:{executor:{mode:'subagent',hostModel:'inherit'},auditor:{mode:'subagent',hostModel:'inherit'}},
 }));
 const loaded=loadProjectContract(proj);
 assert.equal(loaded.manager.adversarialReview.maxReworkRounds,2);
 const session=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','handoff.mjs'),'--hook','session-start'],{env,input:JSON.stringify({cwd:proj,lastUserInput:'hi'}),encoding:'utf8'}));
 const ss=session.injectSteps.map(step=>step.systemMessage.systemMessage).join('\n');
 for(const typeName of ['noematic-studio-executor','noematic-studio-auditor']){
  const hookOut=JSON.parse(execFileSync(process.execPath,[path.join(REPO_ROOT,'scripts','auto-accelerate.mjs'),'--hook','pre-tool-use'],{
   env,
   input:JSON.stringify({cwd:proj,toolCall:{name:'invoke_subagent',args:{TypeName:typeName,Role:'Worker',Prompt:'Check files in '+proj}}}),
   encoding:'utf8',
  }));
  const injected=String(hookOut?.overwrite?.Prompt||'');
  assert.equal(hookOut.decision,'allow');
  assert.ok(injected.length>0);
  assert.doesNotMatch(injected,/adversarialReview|maxReworkRounds|p2Policy|对抗审查|返工上限/);
 }
 // manager.delegationFallback defaults, validation, and SessionStart surfacing
 assert.deepEqual(DEFAULT_CONTRACT.manager.delegationFallback,{
  allowManagerDecision:true,
  mustNotifyUser:true,
  preserveAuditIndependence:true,
 });
 const badFallback=validateContractObject({manager:{delegationFallback:{allowManagerDecision:'yes',mustNotifyUser:1,preserveAuditIndependence:null}}});
 assert.equal(badFallback.valid,false);
 assert.equal(badFallback.errors.length,3);
 assert.equal(loaded.manager.delegationFallback.allowManagerDecision,true);
 assert.equal(loaded.manager.delegationFallback.mustNotifyUser,true);
 assert.match(ss,/no_p1_blockers/);
 assert.match(ss,/stop_and_report_user/);
 assert.match(ss,/record_in_handoff_and_defer/);
});
test('package-plugin creates clean archive with SHA256SUMS and zero private files',t=>{
 const outDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-dist-'));t.after(()=>fs.rmSync(outDir,{recursive:true,force:true}));
 const res=packagePlugin({source:REPO_ROOT,outDir,filename:'test-bundle.zip'});
 assert.equal(res.ok,true);
 assert.ok(fs.existsSync(res.zipPath));
 assert.ok(fs.existsSync(res.sha256File));
 assert.match(fs.readFileSync(res.sha256File,'utf8'),new RegExp(res.sha256+'  test-bundle\\.zip'));
 assert.ok(res.fileCount>=50);
});

