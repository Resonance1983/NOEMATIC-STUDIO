import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../scripts/', import.meta.url));

test('config CLI direct entry and legacy entry produce equivalent results', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const globalDir = path.join(dir, 'global');
  const env = { ...process.env, NOEMATIC_HOME_DIR: dir, NOEMATIC_GLOBAL_DIR: globalDir };
  const configPath = path.join(globalDir, 'guard-config.json');
  const providerPath = path.join(dir, 'provider.json');
  fs.writeFileSync(providerPath, JSON.stringify({ id: 'test-provider', name: 'Test Provider', kind: 'relay' }));

  const run = (script, args) => {
    const result = spawnSync(process.execPath, [path.join(scripts, script), ...args], {
      env, cwd: dir, encoding: 'utf8', timeout: 15000,
    });
    assert.ifError(result.error);
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const check = (...args) => {
    const direct = run('config-cli.mjs', args);
    const saved = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;
    const legacy = run('context-guard.mjs', args);
    assert.deepEqual(legacy, direct);
    assert.equal(fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null, saved);
    assert.equal(direct.status, 0, direct.stderr);
    return direct.stdout;
  };

  const status = JSON.parse(check('--status'));
  assert.deepEqual(Object.keys(status).sort(), ['configPath','hooksPath','contextBudget','imageGuard','handoff','autoAccelerate','contractGuard','shellGuard','advisor','core','extras'].sort());
  assert.deepEqual(status.core, {
    advisor: status.advisor,
    contextBudget: { enabled: status.contextBudget.enabled, activePreset: status.contextBudget.activePreset },
    handoff: { enabled: status.handoff.enabled },
    contractGuard: status.contractGuard,
    shellGuard: status.shellGuard,
    contractAutoInject: status.autoAccelerate.contractAutoInject !== false,
  });
  assert.deepEqual(status.extras, {
    imageGuard: { enabled: status.imageGuard.enabled, autoCleanupInbox: status.imageGuard.autoCleanupInbox },
    codegraphAutoInit: false,
    ponytailAutoInject: Boolean(status.autoAccelerate.ponytailAutoInject),
    autoAccelerateEnabled: Boolean(status.autoAccelerate.enabled),
  });
  const defaults = JSON.parse(fs.readFileSync(path.join(scripts,'..','defaults','guard-config.default.json'),'utf8'));
  assert.equal(defaults.autoAccelerate.codegraphAutoInit,false);
  const help = check('--help');
  assert.match(help, /^(?:Usage: node scripts\/config-cli\.mjs \[options\] \(legacy entry: context-guard\.mjs\)|用法: node scripts\/config-cli\.mjs \[选项\]（兼容旧入口 context-guard\.mjs）)/);
  assert.match(help, /--set-language auto\|en\|zh/);
  assert.match(help, /--set-currency auto\|CNY\|USD/);
  assert.match(JSON.parse(check('--set-preset', 'A')).contextBudget.activePreset, /^A /);
  const ttl = JSON.parse(check('--set-ttl', 'authority=12h', '--set-ttl', 'quota', '45m'));
  assert.equal(ttl.advisor.authorityTtlHours, 12);
  assert.equal(ttl.advisor.quotaTtlMinutes, 45);
  assert.equal(JSON.parse(check('--set-currency', 'USD')).advisor.display.currency, 'USD');
  const upsert = JSON.parse(check('--upsert-provider-file', providerPath));
  assert.ok(upsert.advisor.providers.some((p) => p.id === 'test-provider'));
  assert.ok(JSON.parse(check('--list-relays')).some((p) => p.id === 'test-provider'));
  const doctor = JSON.parse(check('--doctor', dir));
  assert.equal(doctor.projectDir, path.resolve(dir));
  assert.deepEqual(Object.keys(doctor).sort(), ['pluginVersion','projectDir','L1_globalCrossAgent','L2_pluginGuards','L3_projectArtifacts','core','extras'].sort());
  const current = JSON.parse(check('--status'));
  assert.deepEqual(doctor.core,current.core);
  assert.deepEqual(doctor.extras,current.extras);
  assert.deepEqual(run('context-guard.mjs', ['--toggle-auto-inbox', 'on']),
    run('config-cli.mjs', ['--toggle-auto-inbox', 'on']));
  assert.equal(run('config-cli.mjs', ['--toggle-auto-inbox', 'on']).status, 1);
});

test('context guard stays within the Stage 1 line limit and uses zero heavy top-level imports', () => {
  const source = fs.readFileSync(path.join(scripts, 'context-guard.mjs'), 'utf8');
  assert.ok(source.trimEnd().split(/\r?\n/).length <= 500);
  assert.doesNotMatch(source, /^import\s+.*from\s+['"]\.\//m);
});

test('Stage 2: non-image read_file hook fast-path allows and config-cli --sync-hooks updates hooks.json', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-stage2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const globalDir = path.join(dir, 'global');
  const env = { ...process.env, NOEMATIC_HOME_DIR: dir, NOEMATIC_GLOBAL_DIR: globalDir };

  // Non-image PreToolUse & PostToolUse fast-path
  const preRes = spawnSync(process.execPath, [path.join(scripts, 'context-guard.mjs'), '--hook', 'pre-tool-use'], {
    env, input: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: 'README.md' } } }), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(preRes.status, 0);
  assert.equal(JSON.parse(preRes.stdout).decision, 'allow');

  const postRes = spawnSync(process.execPath, [path.join(scripts, 'context-guard.mjs'), '--hook', 'post-tool-use'], {
    env, input: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: 'README.md' } } }), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(postRes.status, 0);
  assert.deepEqual(JSON.parse(postRes.stdout), {});

  // --sync-hooks updates isolated hooks file without touching source repo hooks.json
  const tmpHooks = path.join(dir, 'hooks.json');
  fs.copyFileSync(path.join(scripts, '..', 'hooks.json'), tmpHooks);
  const syncRes = spawnSync(process.execPath, [
    path.join(scripts, 'config-cli.mjs'),
    '--toggle-image', 'off',
    '--toggle-accelerate', 'off',
    '--sync-hooks', '--hooks-file', tmpHooks,
  ], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(syncRes.status, 0, syncRes.stderr);
  const synced = JSON.parse(fs.readFileSync(tmpHooks, 'utf8'));
  assert.equal(synced['noematic-studio-image-guard'].enabled, false);
  assert.equal(synced['noematic-studio-auto-accelerate'].enabled, false);
  assert.equal(synced['noematic-studio-contract-guard'].enabled, true);

  // Audit P1-3: disabling handoff keeps SessionStart enabled; disabling contextBudget while imageGuard is on keeps PreInvocation enabled
  const syncShared = spawnSync(process.execPath, [
    path.join(scripts, 'config-cli.mjs'),
    '--toggle-handoff', 'off',
    '--toggle-context', 'off',
    '--toggle-image', 'on',
    '--sync-hooks', '--hooks-file', tmpHooks,
  ], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(syncShared.status, 0, syncShared.stderr);
  const syncedShared = JSON.parse(fs.readFileSync(tmpHooks, 'utf8'));
  assert.equal(syncedShared['noematic-studio-handoff'].enabled, true);
  assert.equal(syncedShared['noematic-studio-context-budget'].enabled, true);
  assert.equal(syncedShared['noematic-studio-image-guard'].enabled, true);

  // Audit P2-1: null stdin and omitted toolCall.name under read_file matcher behave safely
  const nullStdin = spawnSync(process.execPath, [path.join(scripts, 'context-guard.mjs'), '--hook', 'pre-tool-use'], {
    env, input: 'null', encoding: 'utf8', timeout: 10000,
  });
  assert.equal(nullStdin.status, 0);
  assert.equal(JSON.parse(nullStdin.stdout).decision, 'allow');
  const omittedNameImg = spawnSync(process.execPath, [path.join(scripts, 'context-guard.mjs'), '--hook', 'pre-tool-use'], {
    env, input: JSON.stringify({ toolCall: { args: { Path: 'shot.png' } } }), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(omittedNameImg.status, 0);
  assert.equal(JSON.parse(omittedNameImg.stdout).decision, 'deny');
});

test('v1.6.0: config-cli --set-plan, --set-pool-weight, same-command --set-language + --doctor refresh, and P2-2 localized errors', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-v16-cfg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const globalDir = path.join(dir, 'global');
  const baseEnv = { ...process.env, NOEMATIC_HOME_DIR: dir, NOEMATIC_GLOBAL_DIR: globalDir };
  delete baseEnv.NOEMATIC_LANG;

  const runCfg = (args, extraEnv = {}) => spawnSync(
    process.execPath,
    [path.join(scripts, 'config-cli.mjs'), ...args],
    { env: { ...baseEnv, ...extraEnv }, cwd: dir, encoding: 'utf8', timeout: 15000 },
  );

  // 1. --set-plan and --set-pool-weight (both id=val and two-token forms, plus reset)
  const setPlan = runCfg(['--set-plan', 'antigravity=ultra', '--set-plan', 'codex', 'plus', '--set-pool-weight', 'antigravity=4.5', '--set-pool-weight', 'codex', '1.5'], { NOEMATIC_LANG: 'en' });
  assert.equal(setPlan.status, 0, setPlan.stderr);
  const st1 = JSON.parse(setPlan.stdout);
  const agy1 = st1.advisor.providers.find((p) => p.id === 'antigravity');
  const codex1 = st1.advisor.providers.find((p) => p.id === 'codex');
  assert.equal(agy1.plan, 'ultra');
  assert.equal(agy1.poolWeight, 4.5);
  assert.equal(codex1.plan, 'plus');
  assert.equal(codex1.poolWeight, 1.5);

  const resetPlan = runCfg(['--set-plan', 'codex=none', '--set-pool-weight', 'antigravity', 'auto'], { NOEMATIC_LANG: 'en' });
  assert.equal(resetPlan.status, 0, resetPlan.stderr);
  const st2 = JSON.parse(resetPlan.stdout);
  assert.equal('poolWeight' in st2.advisor.providers.find((p) => p.id === 'antigravity'), false);
  assert.equal('plan' in st2.advisor.providers.find((p) => p.id === 'codex'), false);

  // Validation errors (localized in EN and ZH)
  const nonSubEn = runCfg(['--set-plan', 'deepseek=ultra'], { NOEMATIC_LANG: 'en' });
  assert.equal(nonSubEn.status, 1);
  assert.match(nonSubEn.stderr, /not a subscription provider/);
  const nonSubZh = runCfg(['--set-pool-weight', 'deepseek=2'], { NOEMATIC_LANG: 'zh' });
  assert.equal(nonSubZh.status, 1);
  assert.match(nonSubZh.stderr, /不是订阅制渠道/);
  const badWeight = runCfg(['--set-pool-weight', 'antigravity=99'], { NOEMATIC_LANG: 'en' });
  assert.equal(badWeight.status, 1);
  assert.match(badWeight.stderr, /between 0\.2 and 10/);
  const badPlan = runCfg(['--set-plan', 'antigravity=bad plan!'], { NOEMATIC_LANG: 'zh' });
  assert.equal(badPlan.status, 1);
  assert.match(badPlan.stderr, /无效订阅套餐名/);

  // P1-5: typos and unknown plan names fail with localized error listing supported plans; edu succeeds
  const typoPlanEn = runCfg(['--set-plan', 'antigravity=ulrta'], { NOEMATIC_LANG: 'en' });
  assert.equal(typoPlanEn.status, 1);
  assert.match(typoPlanEn.stderr, /Invalid subscription plan: ulrta/);
  assert.match(typoPlanEn.stderr, /edu/);
  assert.match(typoPlanEn.stderr, /ultra/);
  const unknownPlanZh = runCfg(['--set-plan', 'antigravity=unknown'], { NOEMATIC_LANG: 'zh' });
  assert.equal(unknownPlanZh.status, 1);
  assert.match(unknownPlanZh.stderr, /无效订阅套餐名: unknown/);
  assert.match(unknownPlanZh.stderr, /edu/);
  assert.match(unknownPlanZh.stderr, /ultra/);
  const eduPlan = runCfg(['--set-plan', 'codex=edu'], { NOEMATIC_LANG: 'en' });
  assert.equal(eduPlan.status, 0, eduPlan.stderr);
  assert.equal(JSON.parse(eduPlan.stdout).advisor.providers.find((p) => p.id === 'codex').plan, 'edu');

  // Help mentions --set-plan and --set-pool-weight
  const helpOut = runCfg(['--help'], { NOEMATIC_LANG: 'en' });
  assert.equal(helpOut.status, 0);
  assert.match(helpOut.stdout, /--set-plan/);
  assert.match(helpOut.stdout, /--set-pool-weight/);

  // 2. P2-2: --set-language + --doctor updates language immediately in the same command
  const tmpHooks = path.join(dir, 'hooks.json');
  fs.copyFileSync(path.join(scripts, '..', 'hooks.json'), tmpHooks);
  assert.equal(runCfg(['--set-language', 'zh', '--toggle-image', 'off']).status, 0);
  const docEn = runCfg(['--set-language', 'en', '--hooks-file', tmpHooks, '--doctor', dir]);
  assert.equal(docEn.status, 0, docEn.stderr);
  assert.match(JSON.parse(docEn.stdout).L2_pluginGuards.hooksSyncHint, /Installed hooks\.json differs from guard-config\.json/);
  const docZh = runCfg(['--set-language', 'zh', '--hooks-file', tmpHooks, '--doctor', dir]);
  assert.equal(docZh.status, 0, docZh.stderr);
  assert.match(JSON.parse(docZh.stdout).L2_pluginGuards.hooksSyncHint, /检测到已安装插件 hooks\.json 与 guard-config\.json 开关不同步/);

  // 3. P2-2: localized remaining 4 error strings in config-cli.mjs and sync-agents.mjs
  const missingHooksArgZh = runCfg(['--hooks-file'], { NOEMATIC_LANG: 'zh' });
  assert.equal(missingHooksArgZh.status, 1);
  assert.match(missingHooksArgZh.stderr, /--hooks-file 需要传入文件路径/);

  const badHooksFile = path.join(dir, 'broken-hooks.json');
  fs.writeFileSync(badHooksFile, JSON.stringify({}));
  const missingGroupZh = runCfg(['--sync-hooks', '--hooks-file', badHooksFile], { NOEMATIC_LANG: 'zh' });
  assert.equal(missingGroupZh.status, 1);
  assert.match(missingGroupZh.stderr, /缺少 Hook 分组/);

  const syncBadTargetZh = spawnSync(
    process.execPath,
    [path.join(scripts, 'sync-agents.mjs'), 'dry-run', '--targets', 'bogus'],
    { env: { ...baseEnv, NOEMATIC_LANG: 'zh' }, cwd: dir, encoding: 'utf8', timeout: 15000 },
  );
  assert.equal(syncBadTargetZh.status, 1);
  assert.match(syncBadTargetZh.stderr, /未知同步目标: bogus/);

  const syncMissingTargetsZh = spawnSync(
    process.execPath,
    [path.join(scripts, 'sync-agents.mjs'), 'dry-run', '--targets'],
    { env: { ...baseEnv, NOEMATIC_LANG: 'zh' }, cwd: dir, encoding: 'utf8', timeout: 15000 },
  );
  assert.equal(syncMissingTargetsZh.status, 1);
  assert.match(syncMissingTargetsZh.stderr, /--targets 需要传入逗号分隔的目标列表或 all/);
});
