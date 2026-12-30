import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectPreWorkGate, inspectTranscriptHead } from '../scripts/core.mjs';
import { validateContractObject } from '../scripts/contract.mjs';
import { installLocal } from '../scripts/install-local.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const confirm = '▶ Start work';
const hold = 'Hold or adjust the plan';
const gateQuestion = { question: 'Start with this plan?', options: [confirm, hold] };
const userInput = (step_index) => ({ type: 'USER_INPUT', step_index, content: 'Update the widget' });
const ask = (question, ...otherCalls) => ({
  type: 'PLANNER_RESPONSE',
  step_index: 2,
  tool_calls: [{ name: 'ask_question', args: { questions: JSON.stringify([question]) } }, ...otherCalls],
});
const answer = (reply, status = 'DONE') => ({ type: 'GENERIC', step_index: 3, status, content: 'A1: ' + reply });
const write = (Path, name = 'write_file') => ({ name, args: { Path } });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-guards-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project');
  const studio = path.join(cwd, '.agents', 'noematic-studio');
  const globalDir = path.join(root, '.agents', 'global');
  const transcriptPath = path.join(root, 'session.jsonl');
  fs.mkdirSync(studio, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  const env = {
    ...process.env, NOEMATIC_HOME_DIR: root, NOEMATIC_GLOBAL_DIR: globalDir,
    NOEMATIC_STUDIO_DATA: globalDir, NOEMATIC_OFFLINE: '1',
  };
  const hook = (script, toolCall, extra = {}) => JSON.parse(execFileSync(
    process.execPath, [path.join(REPO_ROOT, 'scripts', script + '.mjs'), '--hook', 'pre-tool-use'],
    { cwd: extra.cwd ?? cwd, env, input: JSON.stringify({ cwd, transcriptPath, toolCall, ...extra }), encoding: 'utf8' },
  ));
  return {
    root, cwd, studio, globalDir, transcriptPath,
    contract: (overrides = {}, projectDir = cwd) => {
      const contractDir = path.join(projectDir, '.agents', 'noematic-studio');
      fs.mkdirSync(contractDir, { recursive: true });
      fs.writeFileSync(path.join(contractDir, 'contract.json'), JSON.stringify({ schemaVersion: 2, project: 'Fixture', ...overrides }));
    },
    transcript: (...records) => fs.writeFileSync(transcriptPath, records.map(record => JSON.stringify(record)).join('\n') + '\n'),
    edit: (target, name) => hook('contract-guard', write(target, name)),
    batch: (...targets) => hook('contract-guard', { name: 'apply_edits', args: { edits: targets.map((path) => ({ path })) } }),
    delegate: (TypeName) => hook('auto-accelerate', {
      name: 'invoke_subagent', args: { TypeName, Prompt: 'Inspect the widget' },
    }),
    shell: (CommandLine, args = {}, extra = {}) => hook('shell-guard', { name: 'run_command', args: { CommandLine, ...args } }, extra),
  };
}

test('the current turn needs a completed ▶ confirmation before code or Markdown writes', async (t) => {
  const f = fixture(t);
  f.contract();
  const cases = [
    { name: 'before any card', records: [], decision: 'deny', reason: 'missing_prework_question' },
    {
      name: 'answered clarification card',
      records: [ask({ question: 'Which layout?', options: ['Grid', 'List'] }), answer('Grid')],
      decision: 'deny', reason: 'missing_prework_question',
    },
    {
      name: 'parallel confirmation card and edit',
      records: [ask(gateQuestion, write('src/widget.mjs'))],
      decision: 'deny', reason: 'missing_prework_question',
    },
    {
      name: 'answer step still pending',
      records: [ask(gateQuestion), answer(confirm, 'RUNNING')],
      decision: 'deny', reason: 'missing_prework_question',
    },
    {
      name: 'predefined hold option',
      records: [ask(gateQuestion), answer(hold)],
      decision: 'deny', reason: 'declined_option', notice: /chose to hold or adjust|选择了暂缓或调整/,
    },
    {
      name: 'predefined ▶ option',
      records: [ask(gateQuestion), answer(confirm)],
      decision: 'allow', reason: 'confirmed_option',
    },
    {
      name: 'custom Other reply to a question marked ▶',
      records: [
        ask({ question: '▶ Start with this plan?', options: ['Start work', hold] }),
        answer('Go ahead and keep the existing colors'),
      ],
      decision: 'allow', reason: 'custom_reply',
    },
    {
      name: 'new requirement after confirmation',
      records: [ask(gateQuestion), answer(confirm), userInput(4)],
      decision: 'deny', reason: 'missing_prework_question',
    },
  ];
  for (const { name, records, decision, reason, notice } of cases) {
    await t.test(name, () => {
      f.transcript(userInput(1), ...records);
      const gate = inspectPreWorkGate(f.transcriptPath);
      assert.equal(gate.available, true);
      assert.equal(gate.confirmed, decision === 'allow');
      assert.equal(gate.reason, reason);
      assert.equal(gate.userStep, [userInput(1), ...records].findLast(record => record.type === 'USER_INPUT').step_index);
      const code = f.edit('src/widget.mjs', 'edit_file');
      assert.equal(code.decision, decision);
      if (notice) assert.match(code.reason, notice);
      assert.equal(f.edit('docs/widget.md').decision, decision);
      assert.deepEqual(f.edit('.agents/noematic-studio/history/notes.md'), { decision: 'allow' });
    });
  }
});

test('a second ▶ card locks writes until confirmed, while a clarification keeps approval', (t) => {
  const f = fixture(t);
  f.contract();
  const firstConfirmation = [userInput(1), ask(gateQuestion), answer(confirm)];
  f.transcript(...firstConfirmation);
  assert.equal(f.edit('src/widget.mjs').decision, 'allow');

  const clarification = { ...ask({ question: 'Which layout?', options: ['Grid', 'List'] }), step_index: 4 };
  f.transcript(...firstConfirmation, clarification);
  assert.equal(inspectPreWorkGate(f.transcriptPath).confirmed, true);
  assert.equal(f.edit('src/widget.mjs').decision, 'allow');

  const secondCard = { ...ask(gateQuestion), step_index: 4 };
  f.transcript(...firstConfirmation, secondCard);
  assert.equal(inspectPreWorkGate(f.transcriptPath).reason, 'missing_prework_question');
  assert.equal(f.edit('src/widget.mjs').decision, 'deny');

  f.transcript(...firstConfirmation, secondCard, { ...answer(confirm), step_index: 5 });
  assert.equal(inspectPreWorkGate(f.transcriptPath).askStep, 4);
  assert.equal(f.edit('src/widget.mjs').decision, 'allow');
});

test('large subagent opening record exempts writes from the gate while forbidden roots still deny', (t) => {
  const f = fixture(t);
  f.contract({ boundaries: { forbiddenWriteRoots: ['locked'] } });
  const opening = JSON.stringify({
    type: 'GENERIC', content: '[Message] timestamp=2026-12-30T00:00:00Z sender=Manager ' + '界'.repeat(24 * 1024),
  });
  assert.ok(Buffer.byteLength(opening) > 40 * 1024);
  fs.writeFileSync(f.transcriptPath, opening + '\n');
  assert.deepEqual(inspectTranscriptHead(f.transcriptPath), {
    exists: true, lineCount: 1, sawUserInput: false, sawAgentMessage: true,
  });
  assert.equal(inspectPreWorkGate(f.transcriptPath).confirmed, false);
  assert.deepEqual(f.edit('src/widget.mjs'), { decision: 'allow' });
  const locked = f.edit('locked/widget.mjs');
  assert.equal(locked.decision, 'deny');
  assert.match(locked.reason, /forbiddenWriteRoots/);
});

test('auto-accelerate gates executor and self while read-only roles can start immediately', (t) => {
  const f = fixture(t);
  f.contract();
  f.transcript(userInput(1));
  const writeRoles = ['noematic-studio-executor', 'self'];
  const readRoles = ['research', 'noematic-studio-architect', 'noematic-studio-auditor'];
  for (const role of writeRoles) assert.equal(f.delegate(role).decision, 'deny', role);
  for (const role of readRoles) assert.equal(f.delegate(role).decision, 'allow', role);
  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  for (const role of [...writeRoles, ...readRoles]) assert.equal(f.delegate(role).decision, 'allow', role);
});

test('shell-guard gates cli-brain exec and allows probe and audit before confirmation', (t) => {
  const f = fixture(t);
  f.contract();
  f.transcript(userInput(1));
  const execCommands = ['cli-brain exec --cli codex', 'node scripts/cli-brain.mjs exec --cli codex'];
  for (const command of execCommands) assert.equal(f.shell(command).decision, 'deny', command);
  for (const mode of ['probe', 'audit']) {
    assert.equal(f.shell('cli-brain ' + mode + ' --cli codex').decision, 'allow');
  }
  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  for (const command of execCommands) assert.equal(f.shell(command).decision, 'allow', command);
});

test('shell-guard uses the run_command working directory when the session has no workspace', (t) => {
  const f = fixture(t);
  f.contract({ git: { allowPush: false } });
  f.transcript(userInput(1));
  const scratch = path.join(f.root, 'scratch');
  fs.mkdirSync(scratch);
  const session = { cwd: scratch, workspacePaths: [] };
  const commands = [
    ['cli-brain exec --prompt-file task.md', { Cwd: f.cwd }],
    ['node scripts/cli-brain.mjs exec --project . --prompt-file task.md', { Cwd: f.cwd }],
    ['cli-brain exec --cwd . --prompt-file task.md', { cwd: path.relative(scratch, f.cwd) }],
  ];
  for (const [command, args] of commands) {
    const result = f.shell(command, args, session);
    assert.equal(result.decision, 'deny', command);
    assert.match(result.reason, /▶/);
  }
  const push = f.shell('git push origin main', { Cwd: f.cwd }, session);
  assert.equal(push.decision, 'deny');
  assert.match(push.reason, /git\.allowPush=false/);

  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  for (const [command, args] of commands) assert.equal(f.shell(command, args, session).decision, 'allow', command);
});

test('the Pre-Work Gate denies unconfirmed and Hold turns on protected edits and mixed batches', (t) => {
  const f = fixture(t);
  const protectedFile = 'core/main.mjs';
  f.contract({ boundaries: { protectedPaths: [protectedFile], onProtectedPath: 'ask' } });
  for (const [records, notice] of [
    [[], /stop editing|请暂停编辑/],
    [[ask(gateQuestion), answer(hold)], /chose to hold or adjust|选择了暂缓或调整/],
  ]) {
    f.transcript(userInput(1), ...records);
    for (const result of [f.edit(protectedFile), f.batch(protectedFile, 'src/widget.mjs')]) {
      assert.equal(result.decision, 'deny');
      assert.match(result.reason, notice);
    }
  }
});

test('a confirmed edit batch receives the strictest protected-path decision across its contracts', (t) => {
  const f = fixture(t);
  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  f.contract({ boundaries: { protectedPaths: ['core/*.mjs'], onProtectedPath: 'ask' } });
  for (const [directory, onProtectedPath] of [['forced', 'force_ask'], ['denied', 'deny']]) {
    f.contract({ boundaries: { protectedPaths: ['core/*.mjs'], onProtectedPath } }, path.join(f.cwd, directory));
  }
  const askFile = 'core/main.mjs';
  const forcedFile = 'forced/core/main.mjs';
  const deniedFile = 'denied/core/main.mjs';
  assert.equal(f.batch(askFile, forcedFile).decision, 'force_ask');
  const denied = f.batch(askFile, forcedFile, deniedFile);
  assert.equal(denied.decision, 'deny');
  assert.match(denied.reason, /protectedPaths/);
});

test('an ignored gate path still enforces protected-path policy', (t) => {
  const f = fixture(t);
  const contractFile = '.agents/noematic-studio/contract.json';
  f.contract({
    preWorkGate: { ignorePaths: ['.agents/**'] },
    boundaries: { protectedPaths: [contractFile], onProtectedPath: 'ask' },
  });
  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  assert.equal(f.edit(contractFile).decision, 'ask');
  f.transcript(userInput(1));
  assert.equal(f.edit(contractFile).decision, 'ask');
  assert.equal(f.batch(contractFile, 'src/widget.mjs').decision, 'deny');
});

test('v2 contract protected paths enforce ask and deny and forbidden write roots take priority', (t) => {
  const f = fixture(t);
  f.transcript(userInput(1), ask(gateQuestion), answer(confirm));
  for (const onProtectedPath of ['ask', 'deny']) {
    f.contract({ boundaries: { protectedPaths: ['core/*.mjs', 'locked/**'], onProtectedPath, forbiddenWriteRoots: ['locked'] } });
    const protectedFile = f.edit('core/main.mjs');
    assert.equal(protectedFile.decision, onProtectedPath);
    assert.match(protectedFile.reason, /protectedPaths/);
    const forbiddenFile = f.edit('locked/a.txt');
    assert.equal(forbiddenFile.decision, 'deny');
    assert.match(forbiddenFile.reason, /forbiddenWriteRoots/);
    assert.deepEqual(f.edit('src/ok.mjs'), { decision: 'allow' });
  }
});

test('global forbidden roots and stray root artifacts are blocked without a project contract', (t) => {
  const f = fixture(t);
  assert.equal(fs.existsSync(path.join(f.studio, 'contract.json')), false);
  for (const artifact of ['HANDOFF.md', 'PITFALLS.md']) {
    const stray = f.edit(artifact);
    assert.equal(stray.decision, 'deny');
    assert.ok(stray.reason.includes(path.join(f.studio, artifact)));
    assert.deepEqual(f.edit('.agents/noematic-studio/' + artifact), { decision: 'allow' });
  }
  fs.writeFileSync(path.join(f.globalDir, 'guard-policy.json'), JSON.stringify({
    forbiddenWriteRoots: [path.join(f.cwd, 'locked')],
  }));
  const locked = f.edit('locked/notes.md');
  assert.equal(locked.decision, 'deny');
  assert.match(locked.reason, /forbiddenWriteRoots/);
  assert.deepEqual(f.edit('docs/notes.md'), { decision: 'allow' });
});

test('legacy lanes produce localized v2 upgrade errors', async (t) => {
  for (const [lang, message] of [['en', /upgrade|migrate/i], ['zh', /升级|迁移/]]) {
    await t.test(lang, () => {
      const legacy = validateContractObject({ schemaVersion: 1, lanes: { enabled: true } }, lang);
      assert.equal(legacy.valid, false);
      assert.equal(legacy.errors.length, 1);
      assert.match(legacy.errors[0], message);
      assert.match(legacy.errors[0], /\bv2(?:\.0(?:\.0)?)?\b/i);
      assert.doesNotMatch(legacy.errors[0], /^contract\./);
    });
  }
  assert.deepEqual(validateContractObject({ schemaVersion: 2, preWorkGate: { enabled: true } }), { valid: true, errors: [] });
});

test('shell-guard catches CLI stdin, wrapped pushes, and destructive Git variants', (t) => {
  const f = fixture(t);
  const pipes = [
    'cat diff.txt | /usr/local/bin/claude -p "audit"',
    String.raw`Get-Content a.txt | C:\Users\A\.local\bin\codex.exe exec -`,
    'Get-Content a.txt | codex exec -',
    'claude -p "audit" --permission-mode plan',
  ];
  for (const command of pipes) assert.equal(f.shell(command).decision, 'deny', command);

  const pushes = ['/usr/bin/git push origin main', 'env FOO=1 git push', 'git -C "' + f.cwd + '" push origin main'];
  for (const allowPush of [false, true]) {
    f.contract({ git: { allowPush, blockDestructiveReset: true } });
    for (const command of pushes) assert.equal(f.shell(command).decision, allowPush ? 'force_ask' : 'deny', command);
  }
  const destructive = [
    'git clean -d -f', 'git clean -x -f', 'git reset HEAD --hard', 'git checkout HEAD -- .',
    'git checkout main .', 'git branch -df feat', 'git branch --delete --force feat',
  ];
  for (const command of destructive) assert.equal(f.shell(command).decision, 'force_ask', command);
  for (const command of ['git clean -n', 'git status', 'git checkout -b new-branch', 'git branch -d merged']) {
    assert.equal(f.shell(command).decision, 'allow', command);
  }
});

test('forced install publishes configured hook states and prunes stale files', (t) => {
  const f = fixture(t);
  const previousGlobalDir = process.env.NOEMATIC_GLOBAL_DIR;
  process.env.NOEMATIC_GLOBAL_DIR = f.globalDir;
  t.after(() => {
    if (previousGlobalDir === undefined) delete process.env.NOEMATIC_GLOBAL_DIR;
    else process.env.NOEMATIC_GLOBAL_DIR = previousGlobalDir;
  });
  const source = path.join(f.root, 'source');
  const target = path.join(f.root, 'installed');
  fs.mkdirSync(path.join(source, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(source, 'plugin.json'), '{}');
  fs.writeFileSync(path.join(source, 'scripts', 'safe.mjs'), 'export {};');
  fs.copyFileSync(path.join(REPO_ROOT, 'hooks.json'), path.join(source, 'hooks.json'));
  installLocal({ source, target });
  const installedHooks = () => JSON.parse(fs.readFileSync(path.join(target, 'hooks.json'), 'utf8'));
  assert.equal(installedHooks()['noematic-studio-image-guard'].enabled, true);
  fs.writeFileSync(path.join(f.globalDir, 'guard-config.json'), JSON.stringify({ imageGuard: { enabled: false } }));
  fs.writeFileSync(path.join(target, 'scripts', 'stale.mjs'), 'stale');
  installLocal({ source, target, force: true, noBackup: true });
  assert.equal(installedHooks()['noematic-studio-image-guard'].enabled, false);
  assert.equal(installedHooks()['noematic-studio-contract-guard'].enabled, true);
  assert.equal(fs.existsSync(path.join(target, 'scripts', 'stale.mjs')), false);
});
