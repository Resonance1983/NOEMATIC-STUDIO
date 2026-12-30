#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { installLocal } from './install-local.mjs';
import { pluginRoot, readJsonSafe, direct, arg } from './core.mjs';
import { resolveLang, t } from './i18n.mjs';

export function packagePlugin({ source = pluginRoot(), outDir = path.join(source, 'dist'), filename = '' } = {}) {
  const absSource = path.resolve(source);
  const manifest = readJsonSafe(path.join(absSource, 'plugin.json'), {}) || {};
  const version = String(manifest.version || '0.0.0').trim();
  const rawName = filename ? path.basename(filename) : `noematic-studio-v${version}.zip`;
  const zipName = /\.zip$/i.test(rawName) ? rawName : `${rawName}.zip`;
  const absOutDir = path.resolve(outDir);
  const zipPath = path.join(absOutDir, zipName);
  const sumsPath = path.join(absOutDir, 'SHA256SUMS.txt');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-pkg-'));
  const stageDir = path.join(tmpRoot, 'noematic-studio');
  try {
    const staged = installLocal({ source: absSource, target: stageDir, force: true, noBackup: true, applyHookSettings: false });
    fs.mkdirSync(absOutDir, { recursive: true });
    if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });

    if (process.platform === 'win32') {
      const sysTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      const tarBin = fs.existsSync(sysTar) ? sysTar : 'tar.exe';
      execFileSync(tarBin, ['-a', '-c', '-f', zipPath, '-C', tmpRoot, 'noematic-studio'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else {
      execFileSync('zip', ['-rq', zipPath, 'noematic-studio'], {
        cwd: tmpRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    }

    const bytes = fs.readFileSync(zipPath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
    fs.writeFileSync(sumsPath, `${sha256}  ${zipName}\n`, 'utf8');
    return {
      ok: true,
      version,
      zipPath,
      sha256File: sumsPath,
      sha256,
      fileCount: staged.files.length,
      sizeBytes: bytes.length,
    };
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (direct(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(t('package.help', {}, resolveLang({ language: arg('--lang') })));
  } else {
    try {
      const res = packagePlugin({
        outDir: arg('--out-dir') || path.join(pluginRoot(), 'dist'),
        filename: arg('--name') || '',
      });
      console.log(JSON.stringify(res, null, 2));
    } catch (e) {
      console.error(e?.message || String(e));
      process.exitCode = 1;
    }
  }
}
