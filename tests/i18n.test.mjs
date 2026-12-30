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
import { loadAuthorityMatrix } from '../scripts/authority.mjs';
import { addPendingVerification } from '../scripts/verify-queue.mjs';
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

test('config CLI reports bilingual validation errors and detects installed hook drift', (t) => {
  const root = temp(t);
  const homeDir = path.join(root, 'home');
  const globalDir = path.join(homeDir, 'global');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(proj);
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

function localizedProject(t, lang) {
  const homeDir = temp(t);
  const globalDir = path.join(homeDir, '.agents', 'global');
  const cwd = path.join(homeDir, 'fixture-project');
  const studio = path.join(cwd, '.agents', 'noematic-studio');
  const contractFile = path.join(studio, 'contract.json');
  fs.mkdirSync(studio, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  fs.writeFileSync(path.join(globalDir, 'guard-config.json'), JSON.stringify({
    advisor: { display: { language: lang === 'en' ? 'zh' : 'en' } },
  }));
  const contract = {
    schemaVersion: 2,
    project: 'BilingualFixture',
    roles: { architect: { mode: 'subagent', hostModel: 'pro' } },
    boundaries: { protectedPaths: ['core/*.mjs'], forbiddenWriteRoots: ['locked'] },
  };
  fs.writeFileSync(contractFile, JSON.stringify(contract));
  const env = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir, NOEMATIC_LANG: lang };
  const run = (script, args, { input, status = 0, dir = path.join(REPO_ROOT, 'scripts'), envOverride = env } = {}) => {
    const result = spawnSync(process.execPath, [path.join(dir, script + '.mjs'), ...args], {
      cwd, env: envOverride, input: input === undefined ? undefined : JSON.stringify(input),
      encoding: 'utf8', timeout: 10000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    return result.stdout;
  };
  const hook = (script, mode, fields, options = {}) => JSON.parse(run(script, ['--hook', mode], {
    ...options, input: { cwd, ...fields },
  }));
  return { homeDir, globalDir, cwd, contractFile, contract, env, run, hook };
}

function assertLocalized(text, lang, expected) {
  assert.match(text, expected);
  if (lang === 'en') assert.doesNotMatch(text, /\p{Script=Han}/u);
  else assert.match(text, /\p{Script=Han}/u);
  assert.doesNotMatch(text, /(?:^|\s)(?:handoff|autoAccelerate|verifyQueue|cliBrain|shellGuard|contract)\.[a-z][A-Za-z]*(?=\s|$)/m);
}

for (const lang of ['en', 'zh']) {
  test('standalone global runtime is bilingual under NOEMATIC_LANG=' + lang, async (t) => {
    const f = localizedProject(t, lang);
    runSync({ homeDir: f.homeDir, globalDir: f.globalDir, targets: ['codex'] });
    const standaloneEnv = { ...f.env };
    delete standaloneEnv.NOEMATIC_GLOBAL_DIR;
    const options = { dir: f.globalDir, envOverride: standaloneEnv };

    await t.test('cli-brain help', () => {
      const help = f.run('cli-brain', ['--help'], options);
      assertLocalized(help, lang, lang === 'en' ? /Usage/i : /用法/);
      for (const verb of ['probe', 'audit', 'exec']) assert.ok(help.includes(verb), verb);
    });
    const shell = (CommandLine) => f.hook('shell-guard', 'pre-tool-use', {
      toolCall: { name: 'run_command', args: { CommandLine } },
    }, options);
    await t.test('shell-guard project Git push notice', () => {
      const push = shell('git push origin main');
      assert.equal(push.decision, 'deny');
      assertLocalized(push.reason, lang, lang === 'en' ? /BilingualFixture.*forbids git push/ : /BilingualFixture.*明确禁止 git push/);
    });
    await t.test('shell-guard rejects an LLM stdin pipe with a localized notice', () => {
      const pipe = shell('cat a.txt | codex exec -');
      assert.equal(pipe.decision, 'deny');
      assertLocalized(pipe.reason, lang, lang === 'en' ? /Blocked piping stdin/ : /已拦截通过管道/);
    });
    await t.test('cli-brain dry-run builds a read-only Claude audit with a localized prompt', () => {
      const bin = path.join(f.homeDir, 'bin');
      fs.mkdirSync(bin);
      const stub = path.join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude');
      fs.writeFileSync(stub, 'dry-run fixture', { mode: 0o755 });
      const result = JSON.parse(f.run('cli-brain', ['audit', '--cli', 'claude', '--dry-run'], {
        ...options,
        envOverride: { ...standaloneEnv, PATH: bin + path.delimiter + (standaloneEnv.PATH || '') },
      }));
      assert.equal(result.command, stub);
      assert.equal(result.readOnly, true);
      assert.deepEqual(result.args.slice(result.args.indexOf('--tools'), result.args.indexOf('--tools') + 2), ['--tools', '']);
      assertLocalized(result.args[result.args.indexOf('-p') + 1], lang, lang === 'en' ? /audit|review/i : /审计|审核/);
    });
    await t.test('cli-brain rejects an invalid timeout with a localized error', () => {
      const result = spawnSync(process.execPath, [
        path.join(f.globalDir, 'cli-brain.mjs'), 'audit', '--timeout', '0',
      ], { env: standaloneEnv, cwd: f.cwd, encoding: 'utf8', timeout: 10000 });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assertLocalized(result.stderr, lang, lang === 'en' ? /timeout.*(?:positive|greater than zero)/i : /(?:timeout|超时).*(?:正数|大于)/);
    });
  });

  test('project notices and injected prompts are localized under NOEMATIC_LANG=' + lang, async (t) => {
    const f = localizedProject(t, lang);
    addPendingVerification(f.cwd, { summary: 'Check the sidebar' });

    await t.test('handoff SessionStart contract and queue notices', () => {
      const output = f.hook('handoff', 'session-start', { lastUserInput: 'Inspect the sidebar' });
      const notices = output.injectSteps.map(({ systemMessage }) =>
        [systemMessage.systemMessage, systemMessage.metadata?.user_markdown].filter(Boolean).join('\n'),
      ).join('\n');
      assertLocalized(notices, lang, lang === 'en' ? /Pre-Work Gate/ : /动工确认/);
      assert.match(notices, /BilingualFixture/);
      assert.match(notices, /▶/);
      assert.match(notices, /Check the sidebar/);
    });
    await t.test('auto-accelerate contract and CodeGraph blocks', () => {
      fs.mkdirSync(path.join(f.cwd, '.codegraph'));
      fs.writeFileSync(path.join(f.cwd, '.codegraph', 'codegraph.db'), 'existing index');
      const output = f.hook('auto-accelerate', 'pre-tool-use', {
        toolCall: { name: 'invoke_subagent', args: { TypeName: 'noematic-studio-architect', Prompt: 'Inspect the sidebar [NO-PONYTAIL]' } },
      });
      assert.equal(output.decision, 'allow');
      const injected = output.overwrite?.Prompt;
      assertLocalized(injected, lang, /\[Noematic Studio Contract\]/);
      assert.match(injected, /BilingualFixture/);
      assert.match(injected, /\bpro\b/);
      assert.match(injected, /\[Noematic Studio CodeGraph\]/);
    });
    await t.test('contract-guard write and Pre-Work Gate notices', () => {
      const transcriptPath = path.join(f.homeDir, 'transcript.jsonl');
      const user = { type: 'USER_INPUT', step_index: 1 };
      fs.writeFileSync(transcriptPath, JSON.stringify(user) + '\n');
      const write = (Path) => f.hook('contract-guard', 'pre-tool-use', {
        transcriptPath, toolCall: { name: 'write_file', args: { Path } },
      });
      const forbidden = write('locked/app.mjs');
      const gate = write('docs/sidebar.md');
      const confirmed = [user, {
        type: 'PLANNER_RESPONSE', step_index: 2,
        tool_calls: [{ name: 'ask_question', args: { questions: [{ question: '▶ Start?', options: ['▶ Start', 'Hold'] }] } }],
      }, { type: 'GENERIC', step_index: 3, status: 'DONE', content: 'A1: ▶ Start' }];
      fs.writeFileSync(transcriptPath, confirmed.map((record) => JSON.stringify(record)).join('\n') + '\n');
      const protectedFile = write('core/app.mjs');
      assert.equal(protectedFile.decision, 'ask');
      assert.equal(forbidden.decision, 'deny');
      assert.equal(gate.decision, 'deny');
      assertLocalized(protectedFile.reason, lang, lang === 'en' ? /cannot directly edit protected file/ : /不得直接修改受保护文件/);
      assertLocalized(forbidden.reason, lang, lang === 'en' ? /Blocked write to read-only directory/ : /已拦截对只读禁止目录的写入/);
      assertLocalized(gate.reason, lang, lang === 'en' ? /Manager, stop editing/ : /Manager 请暂停编辑/);
    });
    await t.test('upstreams reports a localized CodeGraph index error', () => {
      const install = 'install-fixture';
      const shimDir = path.join(f.globalDir, install, 'node_modules', '@colbymchenry', 'codegraph');
      const project = path.join(f.homeDir, 'unindexed-project');
      fs.mkdirSync(shimDir, { recursive: true });
      fs.mkdirSync(project);
      fs.writeFileSync(path.join(shimDir, 'npm-shim.js'), '// Simulate a successful command that creates no index.\n');
      fs.writeFileSync(path.join(f.globalDir, 'codegraph.json'), JSON.stringify({ version: '1.0.0', install }));
      const output = JSON.parse(f.run('upstreams', ['graph', 'ensure', project, '--force'], {
        envOverride: { ...f.env, NOEMATIC_STUDIO_DATA: f.globalDir },
      }));
      assert.equal(output.status, 'unavailable');
      assertLocalized(output.warning, lang, lang === 'en'
        ? /CodeGraph failed to create a readable SQLite index/ : /CodeGraph 未能创建可读取的 SQLite 索引/);
    });
    await t.test('contract CLI validation errors', () => {
      fs.writeFileSync(f.contractFile, JSON.stringify({
        ...f.contract, preWorkGate: { enabled: 'yes' },
      }));
      const output = JSON.parse(f.run('contract', ['validate', f.cwd], { status: 1 }));
      assert.equal(output.valid, false);
      assert.equal(output.errors.length, 1);
      assertLocalized(output.errors[0], lang, lang === 'en' ? /preWorkGate\.enabled.*boolean/i : /preWorkGate\.enabled.*布尔/);
    });
    await t.test('verify-queue audit instructions', () => {
      const prompt = f.run('verify-queue', ['prompt', f.cwd]);
      assertLocalized(prompt, lang, lang === 'en' ? /latest code state/i : /最新代码状态/);
      assert.match(prompt, /pv-001.*Check the sidebar/);
    });
    await t.test('authority emits a localized offline fallback', async () => {
      const opts = {
        globalDir: f.globalDir, lang, forceRefresh: true, feedUrl: 'https://example.invalid/authority',
        fetchImpl: async () => { throw new Error('offline fixture'); },
      };
      const output = await loadAuthorityMatrix(opts);
      assert.equal(output.source, 'seed');
      assertLocalized(output.fallbackReason, lang, lang === 'en'
        ? /Authority feed unavailable; using local snapshot/ : /权威数据源不可用，使用本地快照/);
      const cliOutput = JSON.parse(f.run('authority', ['--refresh'], {
        envOverride: { ...f.env, NOEMATIC_OFFLINE: '1' },
      }));
      assert.equal(cliOutput.source, 'seed');
      assertLocalized(cliOutput.fallbackReason, lang, lang === 'en'
        ? /Authority feed unavailable; using local snapshot/ : /权威数据源不可用，使用本地快照/);
    });
  });
}
