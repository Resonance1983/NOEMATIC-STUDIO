import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectCommand } from '../scripts/shell-guard.mjs';
import { runSync, runStatus } from '../scripts/sync-agents.mjs';
import { installLocal } from '../scripts/install-local.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-p2-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

test('shell-guard blocks stdin pipes, claude plan hang, and disallowed git push', (t) => {
  const proj = temp(t);
  fs.mkdirSync(path.join(proj, '.agents', 'noematic-studio'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.agents', 'noematic-studio', 'contract.json'), JSON.stringify({
    schemaVersion: 1, project: 'GuardProj', git: { allowPush: false, blockDestructiveReset: true },
  }));
  assert.equal(inspectCommand('Get-Content a.txt | codex exec -', { payload: { cwd: proj } }).decision, 'deny');
  assert.equal(inspectCommand('claude -p "audit" --permission-mode plan', { payload: { cwd: proj } }).decision, 'deny');
  const pushDeny = inspectCommand(`git -C "${proj}" push origin main`, { payload: { cwd: proj } });
  assert.equal(pushDeny.decision, 'deny');
  assert.match(pushDeny.reason, /noematic-studio[\\/]contract\.json/);
  assert.equal(inspectCommand(`git -C "${proj}" reset --hard HEAD`, { payload: { cwd: proj } }).decision, 'force_ask');
});

test('contract-guard enforces forbiddenWriteRoots and protectedPaths via PreToolUse', (t) => {
  const root = temp(t);
  const lockedDir = path.join(root, 'locked');
  fs.mkdirSync(path.join(root, '.agents', 'noematic-studio'), { recursive: true });
  fs.mkdirSync(lockedDir, { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'noematic-studio', 'contract.json'), JSON.stringify({
    schemaVersion: 1,
    project: 'CGProj',
    boundaries: { forbiddenWriteRoots: [lockedDir] },
    lanes: { enabled: true, protectedPaths: ['core/*.mjs'], onProtectedPath: 'ask' },
  }));
  const runHook = (target) => JSON.parse(execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'contract-guard.mjs'), '--hook', 'pre-tool-use'],
    { input: JSON.stringify({ cwd: root, toolCall: { name: 'write_file', args: { Path: target } } }), encoding: 'utf8' },
  ));
  assert.equal(runHook(path.join(lockedDir, 'a.txt')).decision, 'deny');
  assert.equal(runHook(path.join(root, 'core', 'main.mjs')).decision, 'ask');
  assert.equal(runHook(path.join(root, 'src', 'ok.mjs')).decision, 'allow');
});

test('workflow verdict rejects self-audit, fails on blocker, and passes warnings', (t) => {
  const dir = temp(t);
  const stageFile = path.join(dir, 'stage.json');
  const auditFile = path.join(dir, 'audit.json');
  fs.writeFileSync(stageFile, JSON.stringify({ id: 's1', checks: [{ id: 'AC-1', required: true }] }));
  const runVerdict = (obj) => {
    fs.writeFileSync(auditFile, JSON.stringify(obj));
    return JSON.parse(execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'workflow.mjs'), 'verdict', auditFile, stageFile], { encoding: 'utf8' }));
  };
  fs.writeFileSync(auditFile, JSON.stringify({ stage: 's1', revision: 'abc', auditor: 'exec-1', authors: ['exec-1'], checks: [{ id: 'AC-1', required: true, status: 'pass', evidence: 'ok' }], findings: [] }));
  assert.throws(() => execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'workflow.mjs'), 'verdict', auditFile, stageFile], { stdio: 'pipe' }), /审计者不能是该交付物的作者/);
  const blockerFail = runVerdict({ stage: 's1', revision: 'abc', auditor: 'aud-1', authors: ['exec-1'], checks: [{ id: 'AC-1', required: true, status: 'pass', evidence: 'ok' }], findings: [{ severity: 'blocker', summary: 'broken', evidence: 'a.mjs:1', action: 'fix' }] });
  assert.equal(blockerFail.verdict, 'FAIL');
  const withWarn = runVerdict({ stage: 's1', revision: 'abc', auditor: 'aud-1', authors: ['exec-1'], checks: [{ id: 'AC-1', required: true, status: 'pass', evidence: 'ok' }], findings: [{ severity: 'warning', summary: 'minor', evidence: 'b.mjs:2', action: 'polish' }] });
  assert.equal(withWarn.verdict, 'PASS WITH WARNINGS');
});

test('P2 fixes: context-guard incremental overrides & help, sync-agents outside-marker isolation & zh status, installer prune', (t) => {
  const root = temp(t);
  const homeDir = path.join(root, 'home');
  const globalDir = path.join(homeDir, 'global');
  const env = { ...process.env, NOEMATIC_HOME_DIR: homeDir, NOEMATIC_GLOBAL_DIR: globalDir };

  // context-guard --help exits 0 & single-flag change writes incremental override (not full default snapshot)
  const helpOut = execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'context-guard.mjs'), '--help'], { env, encoding: 'utf8' });
  assert.match(helpOut, /--set-budget/);
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'context-guard.mjs'), '--set-budget', 'saver'], { env, encoding: 'utf8' });
  const saved = JSON.parse(fs.readFileSync(path.join(globalDir, 'guard-config.json'), 'utf8'));
  assert.equal(saved.advisor.budgetMode, 'saver');
  assert.equal(saved.contextBudget, undefined);
  assert.equal(saved.shellGuard, undefined);

  // sync-agents status uses Chinese for missing PREFERENCES.md and does NOT duplicate handwritten bullets outside managed block
  const preStatus = runStatus({ homeDir, globalDir, platform: 'linux' });
  assert.ok(preStatus.pendingReasons.some((r) => /未初始化|not initialized|missing/i.test(r) && r.includes('PREFERENCES.md')));
  fs.mkdirSync(globalDir, { recursive: true });
  const pitPath = path.join(globalDir, 'GLOBAL_PITFALLS.md');
  fs.writeFileSync(pitPath, '# Personal Header\n- handwritten outside bullet\n\n<!-- NOEMATIC-GLOBAL-PITFALLS:START -->\n## 全局环境与 CLI 避坑铁律\n- custom inside bullet\n<!-- NOEMATIC-GLOBAL-PITFALLS:END -->\n', 'utf8');
  runSync({ homeDir, globalDir, platform: 'linux', refreshDefaultPitfalls: true });
  const afterPit = fs.readFileSync(pitPath, 'utf8');
  assert.equal((afterPit.match(/handwritten outside bullet/g) || []).length, 1);
  assert.match(afterPit, /custom inside bullet/);

  // installLocal upgrade removes stale files from target
  const src = path.join(root, 'src'), dst = path.join(root, 'dst');
  fs.mkdirSync(path.join(src, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(src, 'plugin.json'), '{}');
  fs.writeFileSync(path.join(src, 'scripts', 'a.mjs'), 'export const a = 1;');
  installLocal({ source: src, target: dst });
  fs.writeFileSync(path.join(dst, 'scripts', 'stale.mjs'), 'stale');
  installLocal({ source: src, target: dst, force: true, noBackup: true });
  assert.equal(fs.existsSync(path.join(dst, 'scripts', 'stale.mjs')), false);
});
