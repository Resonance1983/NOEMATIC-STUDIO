import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeLang, detectSystemLang, resolveLang, resolveDefaultCurrency } from '../scripts/i18n.mjs';
import { recommendPlan, formatPlanMarkdown } from '../scripts/model-advisor.mjs';
import { ensurePreferencesFile, parsePreferences, addPreference } from '../scripts/preferences.mjs';
import { runSync } from '../scripts/sync-agents.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-i18n-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

test('i18n: resolveLang priority and auto currency resolution', (t) => {
  const globalDir = temp(t);
  assert.equal(normalizeLang('zh-CN'), 'zh');
  assert.equal(normalizeLang('zh_Hans'), 'zh');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('auto'), null);

  assert.equal(detectSystemLang({ LANG: 'en_US.UTF-8' }), 'en');
  assert.equal(detectSystemLang({ LC_ALL: 'zh_CN.UTF-8' }), 'zh');

  fs.writeFileSync(path.join(globalDir, 'guard-config.json'), JSON.stringify({
    advisor: { display: { language: 'en', currency: 'auto' } },
  }));
  // Priority: explicit arg > NOEMATIC_LANG > guard-config > system locale
  assert.equal(resolveLang({ language: 'zh', globalDir, env: { NOEMATIC_LANG: 'en', LANG: 'en_US.UTF-8' } }), 'zh');
  assert.equal(resolveLang({ globalDir, env: { NOEMATIC_LANG: 'zh', LANG: 'en_US.UTF-8' } }), 'zh');
  assert.equal(resolveLang({ globalDir, env: { LANG: 'zh_CN.UTF-8' } }), 'en');

  // Auto currency follows resolved language; explicit currency overrides auto
  assert.equal(resolveDefaultCurrency({ currency: 'auto', globalDir, env: { NOEMATIC_LANG: 'en' } }), 'USD');
  assert.equal(resolveDefaultCurrency({ currency: 'auto', globalDir, env: { NOEMATIC_LANG: 'zh' } }), 'CNY');
  assert.equal(resolveDefaultCurrency({ currency: 'CNY', globalDir, env: { NOEMATIC_LANG: 'en' } }), 'CNY');
  assert.equal(resolveDefaultCurrency({ currency: 'USD', globalDir, env: { NOEMATIC_LANG: 'zh' } }), 'USD');
});

test('i18n: config-cli --set-language, --set-currency auto, and bilingual --help', (t) => {
  const dir = temp(t);
  const globalDir = path.join(dir, 'global');
  const runCfg = (args, lang) => execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), ...args],
    { env: { ...process.env, NOEMATIC_HOME_DIR: dir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang }, encoding: 'utf8' },
  );

  assert.match(runCfg(['--help'], 'en'), /^Usage: node scripts\/config-cli\.mjs/);
  assert.match(runCfg(['--help'], 'zh'), /^用法: node scripts\/config-cli\.mjs/);

  const setEn = JSON.parse(runCfg(['--set-language', 'en', '--set-currency', 'auto'], 'en'));
  assert.equal(setEn.advisor.display.language, 'en');
  assert.equal(setEn.advisor.display.currency, 'auto');

  const setZh = JSON.parse(runCfg(['--set-language', 'zh', '--set-currency', 'CNY'], 'zh'));
  assert.equal(setZh.advisor.display.language, 'zh');
  assert.equal(setZh.advisor.display.currency, 'CNY');
});

test('i18n: model-advisor bilingual Markdown and auto currency in en vs zh', async (t) => {
  const globalDir = temp(t);
  const nowMs = Date.parse('2026-12-23T06:00:00.000Z');
  const noProbe = () => ({ hosts: {}, agyCliInstalled: false, available: false, warnings: [] });

  const enPlan = await recommendPlan({
    globalDir, nowMs, fxRate: 7, lang: 'en', currency: 'auto', task: 'standard', budgetMode: 'balanced',
    providers: [{ id: 'gw', name: 'OpenRouter', kind: 'relay', enabled: true, allowModels: ['openai', 'anthropic'], multiplier: 1 }],
    probeQuotasImpl: noProbe,
  });
  assert.equal(enPlan.display.language, 'en');
  assert.equal(enPlan.display.currency, 'USD');
  const enMd = formatPlanMarkdown(enPlan, { lang: 'en' });
  assert.match(enMd, /^> Data Status: authority seed /);
  assert.match(enMd, /\| Role \| Recommended Model \| Provider Route \| Live Billing \/ Quota \| Rationale \|/);
  assert.match(enMd, /Gateway:OpenRouter/);
  assert.match(enMd, /Gateway PAYG · 1× \(\$/);

  const zhPlan = await recommendPlan({
    globalDir, nowMs, fxRate: 7, lang: 'zh', currency: 'auto', task: 'standard', budgetMode: 'balanced',
    providers: [{ id: 'gw', name: 'OpenRouter', kind: 'relay', enabled: true, allowModels: ['openai', 'anthropic'], multiplier: 1 }],
    probeQuotasImpl: noProbe,
  });
  assert.equal(zhPlan.display.language, 'zh');
  assert.equal(zhPlan.display.currency, 'CNY');
  const zhMd = formatPlanMarkdown(zhPlan, { lang: 'zh' });
  assert.match(zhMd, /^> 数据状态：权威分 seed /);
  assert.match(zhMd, /\| 角色 \| 推荐模型 \| 供给路由 \| 实时计费\/额度状态 \| 推荐理由 \|/);
  assert.match(zhMd, /中转:OpenRouter/);
  assert.match(zhMd, /中转按量 · 1× \(¥/);
});

test('i18n: preferences creates language-appropriate template and preserves existing file language', (t) => {
  const enDir = temp(t);
  const zhDir = temp(t);

  const enFile = ensurePreferencesFile({ globalDir: enDir, lang: 'en' });
  const enRaw = fs.readFileSync(enFile, 'utf8');
  assert.match(enRaw, /# Personal Cross-Project Preferences/);
  const enCat = parsePreferences(enRaw).categories[0].name;
  assert.equal(enCat, 'Visual & UX Aesthetics');

  // Editing an English PREFERENCES.md under zh runtime preserves English header/comments
  const prevLang = process.env.NOEMATIC_LANG;
  try {
    process.env.NOEMATIC_LANG = 'zh';
    assert.equal(addPreference({ globalDir: enDir, category: enCat, text: 'Keep tables compact' }).ok, true);
    assert.match(fs.readFileSync(enFile, 'utf8'), /# Personal Cross-Project Preferences/);
    assert.match(fs.readFileSync(enFile, 'utf8'), /<!-- Max 5 items per category -->/);

    // Creating Chinese PREFERENCES.md and editing under en runtime preserves Chinese header/comments
    const zhFile = ensurePreferencesFile({ globalDir: zhDir, lang: 'zh' });
    const zhCat = parsePreferences(fs.readFileSync(zhFile, 'utf8')).categories[0].name;
    assert.equal(zhCat, '视觉与交互审美');
    process.env.NOEMATIC_LANG = 'en';
    assert.equal(addPreference({ globalDir: zhDir, category: zhCat, text: '保持表格紧凑' }).ok, true);
    assert.match(fs.readFileSync(zhFile, 'utf8'), /# 个人跨项目偏好记录本/);
    assert.match(fs.readFileSync(zhFile, 'utf8'), /<!-- 每类上限 5 条 -->/);

    // CLI --lang zh overrides en runtime when creating a brand-new PREFERENCES.md
    const cliPrefDir = temp(t);
    const cliPrefFile = path.join(cliPrefDir, 'PREFERENCES.md');
    execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'preferences.mjs'), 'init', '--lang', 'zh', '--file', cliPrefFile],
      { env: { ...process.env, NOEMATIC_LANG: 'en' }, encoding: 'utf8' },
    );
    assert.match(fs.readFileSync(cliPrefFile, 'utf8'), /# 个人跨项目偏好记录本/);
  } finally {
    if (prevLang === undefined) delete process.env.NOEMATIC_LANG;
    else process.env.NOEMATIC_LANG = prevLang;
  }
});

test('i18n: context-guard & handoff hooks honor NOEMATIC_LANG over guard-config.json; sync-agents language switch has no duplication', (t) => {
  const root = temp(t);
  const homeDir = path.join(root, 'home');
  const globalDir = path.join(homeDir, 'global');
  const projectDir = path.join(root, 'proj');
  fs.mkdirSync(globalDir, { recursive: true });
  fs.mkdirSync(path.join(projectDir, '.agents', 'noematic-studio'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, '.agents', 'noematic-studio', 'PITFALLS.md'), '# Pitfalls\n');
  // Persist explicit language='zh' in guard-config.json; NOEMATIC_LANG=en must still override both hooks (Audit P1-1)
  fs.writeFileSync(path.join(globalDir, 'guard-config.json'), JSON.stringify({
    advisor: { display: { language: 'zh', currency: 'auto' } },
  }));

  const runDeny = (lang) => {
    const res = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'context-guard.mjs'), '--hook', 'pre-tool-use'],
      {
        env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang },
        input: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: 'demo.png' } } }),
        encoding: 'utf8',
      },
    );
    assert.equal(res.status, 0);
    return JSON.parse(res.stdout);
  };
  assert.match(runDeny('en').reason, /Noematic Studio image guard blocked a direct image read/);
  assert.match(runDeny('zh').reason, /Noematic Studio 图片守卫已拦截主会话直读图片/);

  const runSessionStart = (lang) => {
    const res = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'handoff.mjs'), '--hook', 'session-start'],
      {
        env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang },
        input: JSON.stringify({ cwd: projectDir, lastUserInput: 'hi' }),
        encoding: 'utf8',
      },
    );
    assert.equal(res.status, 0);
    return JSON.stringify(JSON.parse(res.stdout));
  };
  assert.match(runSessionStart('en'), /Noematic Studio L3 contract reminder/);
  assert.match(runSessionStart('zh'), /Noematic Studio L3 契约提示/);

  const runInitDry = (lang) => JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'init-project.mjs'), projectDir, '--dry-run'],
    { env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang }, encoding: 'utf8' },
  ));
  const enInit = runInitDry('en');
  assert.equal(enInit.onboarding.advisorSummary.language, 'zh');
  assert.ok(enInit.nextSteps.some((s) => s.includes('To build a local CodeGraph index')));
  const zhInit = runInitDry('zh');
  assert.ok(zhInit.nextSteps.some((s) => s.includes('如需提前建立本地代码图谱')));

  // sync-agents switching languages (both default refreshDefaultPitfalls=false and true) should not duplicate defaults
  const prevLang = process.env.NOEMATIC_LANG;
  try {
    process.env.NOEMATIC_LANG = 'zh';
    runSync({ homeDir, globalDir, platform: 'linux' });
    process.env.NOEMATIC_LANG = 'en';
    runSync({ homeDir, globalDir, platform: 'linux' });
    const pitKeep = fs.readFileSync(path.join(globalDir, 'GLOBAL_PITFALLS.md'), 'utf8');
    assert.equal((pitKeep.match(/^## /gm) || []).length, 1);
    runSync({ homeDir, globalDir, platform: 'linux', refreshDefaultPitfalls: true });
    const pitRefreshed = fs.readFileSync(path.join(globalDir, 'GLOBAL_PITFALLS.md'), 'utf8');
    assert.match(pitRefreshed, /## Global Environment & CLI Pitfalls/);
    assert.doesNotMatch(pitRefreshed, /外部 LLM CLI 经由 cli-brain 调用并如实核验/);
  } finally {
    if (prevLang === undefined) delete process.env.NOEMATIC_LANG;
    else process.env.NOEMATIC_LANG = prevLang;
  }
});

test('v1.5.0: bilingual shell-guard (incl. standalone global copy), contract-guard, config-cli errors, doctor hooksOutOfSync, and default authority feed', (t) => {
  const root = temp(t);
  const homeDir = path.join(root, 'home');
  const globalDir = path.join(homeDir, 'global');
  const proj = path.join(root, 'proj');
  const lockedDir = path.join(proj, 'locked');
  fs.mkdirSync(path.join(proj, '.agents', 'noematic-studio'), { recursive: true });
  fs.mkdirSync(lockedDir, { recursive: true });
  fs.writeFileSync(path.join(proj, '.agents', 'noematic-studio', 'contract.json'), JSON.stringify({
    schemaVersion: 1,
    project: 'V15Proj',
    boundaries: { forbiddenWriteRoots: [lockedDir] },
    lanes: { enabled: true, protectedPaths: ['core/*.mjs'], onProtectedPath: 'ask' },
    git: { allowPush: false, blockDestructiveReset: true },
  }));

  // 1. Standalone shell-guard in isolated globalDir (without i18n.mjs) renders bilingual reasons cleanly
  runSync({ homeDir, globalDir, platform: 'linux' });
  const standaloneShell = path.join(globalDir, 'shell-guard.mjs');
  const runStandaloneShell = (lang, cmd) => JSON.parse(execFileSync(
    process.execPath,
    [standaloneShell, '--hook', 'pre-tool-use'],
    {
      env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang },
      input: JSON.stringify({ cwd: proj, toolCall: { name: 'run_command', args: { CommandLine: cmd } } }),
      encoding: 'utf8',
    },
  ));
  assert.match(runStandaloneShell('en', `git -C "${proj}" push origin main`).reason, /\[Noematic Studio Git Guard\] Project contract \(V15Proj\) forbids git push/);
  assert.match(runStandaloneShell('zh', `git -C "${proj}" push origin main`).reason, /\[Noematic Studio Git 守卫\] 项目契约 \(V15Proj\) 明确禁止 git push/);
  assert.match(runStandaloneShell('en', 'cat a.txt | codex exec -').reason, /\[Noematic Studio Shell Guard\] Blocked piping stdin/);
  assert.match(runStandaloneShell('zh', 'cat a.txt | codex exec -').reason, /\[Noematic Studio Shell 守卫\] 已拦截通过管道/);

  // 2. contract-guard bilingual reasons for forbiddenWriteRoots and protectedPaths
  const runContractGuard = (lang, target) => JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'contract-guard.mjs'), '--hook', 'pre-tool-use'],
    {
      env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang },
      input: JSON.stringify({ cwd: proj, toolCall: { name: 'write_file', args: { Path: target } } }),
      encoding: 'utf8',
    },
  ));
  assert.match(runContractGuard('en', path.join(lockedDir, 'x.txt')).reason, /\[Noematic Studio Write Protection\] Blocked write/);
  assert.match(runContractGuard('zh', path.join(lockedDir, 'x.txt')).reason, /\[Noematic Studio 写保护红线\] 已拦截/);
  assert.match(runContractGuard('en', path.join(proj, 'core', 'a.mjs')).reason, /\[Noematic Studio Lane Guard\] Main-session Manager cannot directly edit protected file/);
  assert.match(runContractGuard('zh', path.join(proj, 'core', 'a.mjs')).reason, /\[Noematic Studio 黄道红线拦截\] 主会话 Manager 不得在绿道直接修改受保护文件/);

  // 3. config-cli bilingual validation errors + doctor hooksOutOfSync drift detection
  const badEn = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--set-budget', 'invalid'],
    { env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: 'en' }, encoding: 'utf8' },
  );
  assert.equal(badEn.status, 1);
  assert.match(badEn.stderr, /Unknown budget mode invalid/);
  const badZh = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--set-budget', 'invalid'],
    { env: { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: 'zh' }, encoding: 'utf8' },
  );
  assert.equal(badZh.status, 1);
  assert.match(badZh.stderr, /未知预算倾向 invalid/);

  const tmpHooks = path.join(root, 'hooks.json');
  fs.copyFileSync(path.join(REPO_ROOT, 'hooks.json'), tmpHooks);
  const envEn = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: 'en' };
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--toggle-image', 'off'], { env: envEn, encoding: 'utf8' });
  const docDrift = JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--hooks-file', tmpHooks, '--doctor', proj],
    { env: envEn, encoding: 'utf8' },
  ));
  assert.deepEqual(docDrift.L2_pluginGuards.hooksOutOfSync, ['noematic-studio-image-guard']);
  assert.match(docDrift.L2_pluginGuards.hooksSyncHint, /--sync-hooks/);

  execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--hooks-file', tmpHooks, '--sync-hooks'], { env: envEn, encoding: 'utf8' });
  const docClean = JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--hooks-file', tmpHooks, '--doctor', proj],
    { env: envEn, encoding: 'utf8' },
  ));
  assert.deepEqual(docClean.L2_pluginGuards.hooksOutOfSync, []);
  assert.equal(docClean.L2_pluginGuards.hooksSyncHint, null);

  // 4. Default authorityFeedUrl points to GitHub raw defaults/authority-models.json
  const defaults = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'defaults', 'guard-config.default.json'), 'utf8'));
  assert.match(defaults.advisor.authorityFeedUrl, /^https:\/\/raw\.githubusercontent\.com\/Resonance1983\/NOEMATIC-STUDIO\/main\/defaults\/authority-models\.json$/);

  // 5. P2-4 boundary assertions: standalone shell-guard reads guard-config.json when NOEMATIC_LANG is unset, and Chinese hooksSyncHint
  const envNoLang = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir };
  delete envNoLang.NOEMATIC_LANG;
  fs.writeFileSync(path.join(globalDir, 'guard-config.json'), JSON.stringify({
    advisor: { display: { language: 'en', currency: 'auto' } },
  }));
  const shellFromCfgEn = JSON.parse(execFileSync(
    process.execPath,
    [standaloneShell, '--hook', 'pre-tool-use'],
    {
      env: envNoLang,
      input: JSON.stringify({ cwd: proj, toolCall: { name: 'run_command', args: { CommandLine: `git -C "${proj}" push origin main` } } }),
      encoding: 'utf8',
    },
  ));
  assert.match(shellFromCfgEn.reason, /\[Noematic Studio Git Guard\] Project contract \(V15Proj\) forbids git push/);

  fs.writeFileSync(path.join(globalDir, 'guard-config.json'), JSON.stringify({
    advisor: { display: { language: 'zh', currency: 'auto' } },
  }));
  const shellFromCfgZh = JSON.parse(execFileSync(
    process.execPath,
    [standaloneShell, '--hook', 'pre-tool-use'],
    {
      env: envNoLang,
      input: JSON.stringify({ cwd: proj, toolCall: { name: 'run_command', args: { CommandLine: `git -C "${proj}" push origin main` } } }),
      encoding: 'utf8',
    },
  ));
  assert.match(shellFromCfgZh.reason, /\[Noematic Studio Git 守卫\] 项目契约 \(V15Proj\) 明确禁止 git push/);

  // Chinese hooksSyncHint when hooks.json drifts from guard-config.json
  const envZh = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: 'zh' };
  fs.copyFileSync(path.join(REPO_ROOT, 'hooks.json'), tmpHooks);
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--toggle-image', 'off'], { env: envZh, encoding: 'utf8' });
  const docDriftZh = JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'config-cli.mjs'), '--hooks-file', tmpHooks, '--doctor', proj],
    { env: envZh, encoding: 'utf8' },
  ));
  assert.deepEqual(docDriftZh.L2_pluginGuards.hooksOutOfSync, ['noematic-studio-image-guard']);
  assert.match(docDriftZh.L2_pluginGuards.hooksSyncHint, /检测到已安装插件 hooks\.json 与 guard-config\.json 开关不同步/);
  assert.match(docDriftZh.L2_pluginGuards.hooksSyncHint, /--sync-hooks/);
});
