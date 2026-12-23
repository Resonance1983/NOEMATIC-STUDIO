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

  assert.ok(JSON.parse(check('--status')).contextBudget);
  assert.match(check('--help'), /^用法: node scripts\/config-cli\.mjs \[选项\]（兼容旧入口 context-guard\.mjs）/);
  assert.match(JSON.parse(check('--set-preset', 'A')).contextBudget.activePreset, /^A /);
  const ttl = JSON.parse(check('--set-ttl', 'authority=12h', '--set-ttl', 'quota', '45m'));
  assert.equal(ttl.advisor.authorityTtlHours, 12);
  assert.equal(ttl.advisor.quotaTtlMinutes, 45);
  assert.equal(JSON.parse(check('--set-currency', 'USD')).advisor.display.currency, 'USD');
  const upsert = JSON.parse(check('--upsert-provider-file', providerPath));
  assert.ok(upsert.advisor.providers.some((p) => p.id === 'test-provider'));
  assert.ok(JSON.parse(check('--list-relays')).some((p) => p.id === 'test-provider'));
  assert.equal(JSON.parse(check('--doctor', dir)).projectDir, path.resolve(dir));
  assert.deepEqual(run('context-guard.mjs', ['--toggle-auto-inbox', 'on']),
    run('config-cli.mjs', ['--toggle-auto-inbox', 'on']));
  assert.equal(run('config-cli.mjs', ['--toggle-auto-inbox', 'on']).status, 1);
});

test('context guard stays within the Stage 1 line limit', () => {
  const source = fs.readFileSync(path.join(scripts, 'context-guard.mjs'), 'utf8');
  assert.ok(source.trimEnd().split(/\r?\n/).length <= 520);
});
