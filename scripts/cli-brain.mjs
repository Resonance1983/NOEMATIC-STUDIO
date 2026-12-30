#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProjectContract } from './contract.mjs';
import { direct, resolveProjectStudioDir, writeJsonAtomic } from './core.mjs';
import { buildPiggybackAuditBlock, PENDING_VERIFY_MARKER } from './verify-queue.mjs';
import { resolveLang, t } from './i18n.mjs';

export function parseArgs(argv, lang = resolveLang()) {
  const first = argv[0];
  const mode = first === '--help' || first === '-h' ? 'help' : first;
  const opts = {
    mode,
    project: '',
    cwd: '',
    cli: '',
    model: '',
    input: '',
    prompt: '',
    promptFile: '',
    output: '',
    sandbox: '',
    timeout: 600,
    dryRun: false,
    overrideContract: false,
    noPendingVerify: false,
    json: false,
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') opts.project = argv[++i] || '';
    else if (a === '--cwd') opts.cwd = argv[++i] || '';
    else if (a === '--cli') opts.cli = String(argv[++i] || '').toLowerCase();
    else if (a === '--model' || a === '-m') opts.model = argv[++i] || '';
    else if (a === '--input' || a === '-i') opts.input = argv[++i] || '';
    else if (a === '--prompt' || a === '-p') opts.prompt = argv[++i] || '';
    else if (a === '--prompt-file') opts.promptFile = argv[++i] || '';
    else if (a === '--output' || a === '-o') opts.output = argv[++i] || '';
    else if (a === '--sandbox') opts.sandbox = argv[++i] || '';
    else if (a === '--timeout') {
      const seconds = Number(argv[++i]);
      if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new Error(t('cliBrain.timeoutPositive', {}, lang));
      }
      opts.timeout = Math.min(3600, Math.max(10, Math.round(seconds)));
    }
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--override-contract') opts.overrideContract = true;
    else if (a === '--no-pending-verify') opts.noPendingVerify = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.mode = 'help';
  }
  return opts;
}

function isUsableCodexExe(exePath) {
  if (!exePath || !fs.existsSync(exePath)) return false;
  const lower = exePath.toLowerCase();
  if (lower.includes('.sandbox-bin')) {
    const hostHelper = path.join(path.dirname(exePath), 'codex-code-mode-host.exe');
    return fs.existsSync(hostHelper);
  }
  return true;
}

function resolveWindowsAppxCodex() {
  try {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-AppxPackage -Name "*Codex*" -ErrorAction SilentlyContinue | ForEach-Object { $p = Join-Path $_.InstallLocation "app\\resources\\codex.exe"; if (Test-Path $p) { $p } } | Select-Object -First 1',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 6000 },
    );
    const candidate = (res.stdout || '').trim().split(/\r?\n/)[0]?.trim();
    if (candidate && fs.existsSync(candidate)) return candidate;
  } catch {
    // ignore Appx lookup failure
  }
  return undefined;
}

function resolveExecutable(name, lang) {
  if (!['claude', 'codex'].includes(name)) throw new Error(t('cliBrain.unsupportedCli', { cli: name }, lang));
  if (process.platform === 'win32') {
    if (name === 'codex') {
      const envBin = process.env.NOEMATIC_CODEX_BIN || process.env.CODEX_BIN || '';
      if (envBin && fs.existsSync(envBin)) {
        return { command: envBin, prefixArgs: [], resolvedFrom: envBin };
      }
    }
    const locations = (process.env.PATH || '').split(path.delimiter)
      .map((dir) => dir.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);
    const find = (dirs, extensions, predicate = null) => {
      for (const dir of dirs) {
        for (const extension of extensions) {
          const candidate = path.resolve(dir, name + extension);
          try {
            if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
              if (!predicate || predicate(candidate)) return candidate;
            }
          } catch {
            // Other PATH locations can still contain a usable CLI.
          }
        }
      }
      return undefined;
    };
    // Keep the native executable preference. Resolve PATH entries directly so
    // short-name Windows directories and non-ASCII paths survive lookup.
    const exe = find(locations, ['.exe'], name === 'codex' ? isUsableCodexExe : null);
    if (exe) return { command: exe, prefixArgs: [], resolvedFrom: exe };
    if (name === 'codex') {
      const appxCodex = resolveWindowsAppxCodex();
      if (appxCodex) return { command: appxCodex, prefixArgs: [], resolvedFrom: appxCodex };
    }
    const npmLocations = [
      path.join(process.env.APPDATA || path.join((process.env.NOEMATIC_HOME_DIR||os.homedir()), 'AppData', 'Roaming'), 'npm'),
      path.join((process.env.NOEMATIC_HOME_DIR||os.homedir()), 'AppData', 'Local', 'Programs', 'nodejs'),
    ];
    const cmd = find(locations, ['.cmd', '.bat']) || find(npmLocations, ['.cmd']);
    if (cmd) {
      try {
        const body = fs.readFileSync(cmd, 'utf8');
        const dp0 = path.dirname(cmd);
        const match = body.match(/"%(?:~)?dp0%?\\([^"]+\.(?:m|c)?js)"/i);
        if (match) {
          const jsPath = path.join(dp0, match[1]);
          if (fs.existsSync(jsPath)) {
            return { command: process.execPath, prefixArgs: [jsPath], resolvedFrom: cmd };
          }
        }
      } catch {
        // fall through to cmd.exe
      }
      return { command: process.env.ComSpec || 'cmd.exe', prefixArgs: [], resolvedFrom: cmd, batch: true };
    }
  } else {
    const probe = spawnSync('which', [name], { encoding: 'utf8' });
    const executable = probe.stdout?.trim().split(/\r?\n/, 1)[0];
    if (executable) return { command: executable, prefixArgs: [], resolvedFrom: executable };
  }

  throw new Error(t('cliBrain.executableMissing', { cli: name }, lang));
}

function batchCommandArgs(batch, args, lang) {
  const parts = [batch, ...args];
  if (parts.some((part) => /["%!^&|<>\r\n]/.test(part))) {
    throw new Error(t('cliBrain.unsafeBatchArguments', {}, lang));
  }
  // /s strips the outer pair. Each inner pair preserves an argument with spaces.
  return ['/d', '/v:off', '/s', '/c', `"${parts.map((part) => `"${part}"`).join(' ')}"`];
}

export function buildInvocation(opts, contract, lang = resolveLang()) {
  let roleKey = opts.mode === 'audit' ? 'auditor' : opts.mode === 'exec' ? 'executor' : '';
  if (opts.mode === 'probe' && contract?.roles) {
    const preferred = contract.roles.auditor?.mode === 'external_cli' && (!opts.cli || contract.roles.auditor.cli === opts.cli)
      ? ['auditor', contract.roles.auditor]
      : null;
    const matched =
      preferred ||
      Object.entries(contract.roles).find(
        ([k, spec]) => k !== 'executor' && spec?.mode === 'external_cli' && (!opts.cli || spec.cli === opts.cli),
      ) ||
      Object.entries(contract.roles).find(
        ([, spec]) => spec?.mode === 'external_cli' && (!opts.cli || spec.cli === opts.cli),
      );
    if (matched) roleKey = matched[0];
  }
  const roleSpec = roleKey && contract?.roles?.[roleKey] ? contract.roles[roleKey] : null;

  let cli = opts.cli || (roleSpec?.mode === 'external_cli' ? roleSpec.cli : '');
  if (!cli) cli = opts.mode === 'audit' ? 'claude' : 'codex';

  let model = opts.model || (roleSpec?.mode === 'external_cli' ? roleSpec.model : '');
  if (roleSpec?.mode === 'external_cli' && !opts.overrideContract) {
    if (opts.cli && roleSpec.cli && opts.cli !== roleSpec.cli) {
      throw new Error(
        t('cliBrain.cliConflict', { project: contract.project, role: roleKey, locked: roleSpec.cli, requested: opts.cli }, lang),
      );
    }
    if (opts.model && roleSpec.model && opts.model !== roleSpec.model) {
      throw new Error(
        t('cliBrain.modelConflict', { project: contract.project, role: roleKey, locked: roleSpec.model, requested: opts.model }, lang),
      );
    }
  }

  let promptText = opts.prompt || '';
  if (opts.promptFile) {
    const pFile = path.resolve(opts.promptFile);
    if (!fs.existsSync(pFile)) throw new Error(t('cliBrain.fileMissing', { flag: '--prompt-file', file: pFile }, lang));
    promptText = fs.readFileSync(pFile, 'utf8');
  }

  const inputFile = opts.input ? path.resolve(opts.input) : '';
  if (inputFile && !fs.existsSync(inputFile)) {
    throw new Error(t('cliBrain.fileMissing', { flag: '--input', file: inputFile }, lang));
  }

  const workDir = path.resolve(opts.cwd || opts.project || process.cwd());
  const readOnly = opts.mode === 'audit' || opts.mode === 'probe';
  if (readOnly && opts.sandbox && opts.sandbox !== 'read-only') {
    throw new Error(t('cliBrain.sandboxConflict', { mode: opts.mode, sandbox: opts.sandbox }, lang));
  }
  if (opts.mode === 'audit' && roleSpec?.sandbox && roleSpec.sandbox !== 'read-only') {
    throw new Error(t('cliBrain.contractSandboxConflict', { role: roleKey, sandbox: roleSpec.sandbox, mode: opts.mode }, lang));
  }
  const sandbox = readOnly ? 'read-only' : opts.sandbox || roleSpec?.sandbox || 'workspace-write';

  if (opts.mode === 'probe') {
    promptText = promptText || 'Reply with exactly: OK_PROBE';
  }

  const resolved = resolveExecutable(cli, lang);
  let args = [];
  let stdinPath = null;
  let tempStdinDir = null;
  let tempStdinPath = null;
  let finalArgs;

  const createTempStdin = (text) => {
    tempStdinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-brain-'));
    const p = path.join(tempStdinDir, 'stdin.txt');
    fs.writeFileSync(p, text, { encoding: 'utf8', mode: 0o600 });
    return p;
  };

  const piggybackBlock =
    opts.mode === 'audit' && !opts.noPendingVerify
      ? buildPiggybackAuditBlock(workDir, { lang }) ||
        (opts.project && path.resolve(opts.project) !== workDir
          ? buildPiggybackAuditBlock(path.resolve(opts.project), { lang })
          : '')
      : '';
  let pendingVerifyAttached = false;

  if (cli === 'claude') {
    // Hard invariant: read-only / audit / probe ALWAYS forces --tools "" (NEVER --permission-mode plan!)
    if (model) args.push('--model', model);
    let instruction =
      promptText.trim() ||
      (opts.mode === 'audit'
        ? t('cliBrain.claudeAuditPrompt', {}, lang)
        : '');
    if (!instruction) throw new Error(t('cliBrain.claudePromptRequired', {}, lang));
    if (inputFile) {
      const inputContent = fs.readFileSync(inputFile, 'utf8');
      if (piggybackBlock && !inputContent.includes(PENDING_VERIFY_MARKER) && !instruction.includes(PENDING_VERIFY_MARKER)) {
        tempStdinPath = createTempStdin(`${inputContent}\n\n${piggybackBlock}`);
        stdinPath = tempStdinPath;
        pendingVerifyAttached = true;
      } else {
        stdinPath = inputFile;
      }
    } else if (piggybackBlock && !instruction.includes(PENDING_VERIFY_MARKER)) {
      instruction = `${instruction}\n\n${piggybackBlock}`;
      pendingVerifyAttached = true;
    }
    args.push('-p', instruction);
    if (readOnly) {
      args.push('--tools', '');
    }
    args.push('--output-format', 'text');
  } else if (cli === 'codex') {
    // A generic Windows batch wrapper can carry the equivalent TOML literal without nested quotes.
    const approval = resolved.batch ? "approval_policy='never'" : 'approval_policy="never"';
    args.push('exec', '-c', approval);
    if (model) args.push('-m', model);
    args.push('--sandbox', sandbox, '-C', workDir);
    if (opts.output) {
      args.push('-o', path.resolve(opts.output));
    }
    args.push('-'); // read prompt from stdin fd cleanly (zero cmd/PowerShell quoting or pipe issues!)
    if (resolved.batch) finalArgs = batchCommandArgs(resolved.resolvedFrom, args, lang);

    if (inputFile && promptText) {
      let combined = `${promptText.trim()}\n\n---\n\n${fs.readFileSync(inputFile, 'utf8')}`;
      if (piggybackBlock && !combined.includes(PENDING_VERIFY_MARKER)) {
        combined = `${combined}\n\n${piggybackBlock}`;
        pendingVerifyAttached = true;
      }
      tempStdinPath = createTempStdin(combined);
      stdinPath = tempStdinPath;
    } else if (inputFile) {
      const inputContent = fs.readFileSync(inputFile, 'utf8');
      if (piggybackBlock && !inputContent.includes(PENDING_VERIFY_MARKER)) {
        tempStdinPath = createTempStdin(`${inputContent}\n\n${piggybackBlock}`);
        stdinPath = tempStdinPath;
        pendingVerifyAttached = true;
      } else {
        stdinPath = inputFile;
      }
    } else if (promptText) {
      let combined = promptText;
      if (piggybackBlock && !combined.includes(PENDING_VERIFY_MARKER)) {
        combined = `${combined}\n\n${piggybackBlock}`;
        pendingVerifyAttached = true;
      }
      tempStdinPath = createTempStdin(combined);
      stdinPath = tempStdinPath;
    } else {
      throw new Error(t('cliBrain.codexPromptRequired', {}, lang));
    }
  } else {
    throw new Error(t('cliBrain.unsupportedCli', { cli }, lang));
  }

  return {
    cli,
    requestedModel: model || null,
    roleKey: roleKey || opts.mode,
    readOnly,
    sandbox: cli === 'codex' ? sandbox : null,
    workDir,
    command: resolved.command,
    args: finalArgs ?? (resolved.batch ? batchCommandArgs(resolved.resolvedFrom, args, lang) : [...resolved.prefixArgs, ...args]),
    windowsVerbatimArguments: resolved.batch === true,
    resolvedFrom: resolved.resolvedFrom,
    stdinPath,
    tempStdinDir,
    tempStdinPath,
    contractApplied: roleSpec?.mode === 'external_cli' && !opts.overrideContract,
    pendingVerifyAttached,
  };
}

function writeReceipt(projectRoot, receipt) {
  if (!projectRoot) return;
  try {
    const dir = resolveProjectStudioDir(projectRoot).dir;
    if (!fs.existsSync(dir)) return;
    writeJsonAtomic(path.join(dir, 'last-cli-brain.json'), receipt);
  } catch {
    // non-fatal
  }
}

async function runInvocation(inv, opts, contract, lang) {
  if (opts.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        {
          dryRun: true,
          mode: opts.mode,
          cli: inv.cli,
          requestedModel: inv.requestedModel,
          readOnly: inv.readOnly,
          sandbox: inv.sandbox,
          workDir: inv.workDir,
          contractApplied: inv.contractApplied,
          pendingVerifyAttached: inv.pendingVerifyAttached,
          command: inv.command,
          args: inv.args,
          stdinPath: inv.stdinPath,
        },
        null,
        2,
      )}\n`,
    );
    if (inv.tempStdinDir && fs.existsSync(inv.tempStdinDir)) {
      fs.rmSync(inv.tempStdinDir, { recursive: true, force: true });
    }
    return;
  }

  const startedAt = Date.now();
  let stdinFd = 'ignore';
  const stdoutChunks = [];
  const stderrChunks = [];

  try {
    if (inv.stdinPath) {
      stdinFd = fs.openSync(inv.stdinPath, 'r');
    }
    const childEnv = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' };
    const nodeDir = path.dirname(process.execPath);
    const pathKey = Object.keys(childEnv).find((k) => k.toLowerCase() === 'path') || 'PATH';
    const currentPath = String(childEnv[pathKey] || '');
    const parts = currentPath.split(path.delimiter).filter(Boolean);
    const hasNodeDir = parts.some((p) => (process.platform === 'win32' ? p.toLowerCase() === nodeDir.toLowerCase() : p === nodeDir));
    if (!hasNodeDir) {
      childEnv[pathKey] = currentPath ? `${nodeDir}${path.delimiter}${currentPath}` : nodeDir;
    }
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(inv.command, inv.args, {
        cwd: inv.workDir,
        stdio: [stdinFd, 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: inv.windowsVerbatimArguments,
        shell: false,
        env: childEnv,
      });

      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          } else {
            child.kill('SIGTERM');
          }
        } catch {
          // ignore
        }
        writeReceipt(opts.project || contract?.projectRoot, {
          mode: opts.mode,
          cli: inv.cli,
          requestedModel: inv.requestedModel,
          actualModel: null,
          routingStatus: 'unverified',
          resolvedFrom: inv.resolvedFrom,
          readOnly: inv.readOnly,
          sandbox: inv.sandbox,
          contractApplied: inv.contractApplied,
          project: contract?.project || null,
          exitCode: 124,
          incomplete: true,
          reason: `timeout>${opts.timeout}s`,
          durationMs: Date.now() - startedAt,
          finishedAt: new Date().toISOString(),
        });
        reject(new Error(t('cliBrain.timedOut', { seconds: opts.timeout }, lang)));
      }, opts.timeout * 1000);

      child.stdout.on('data', (chunk) => {
        stdoutChunks.push(chunk);
        if (!opts.json) process.stdout.write(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderrChunks.push(chunk);
        if (!opts.json) process.stderr.write(chunk);
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(code ?? 1);
      });
    });

    const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
    const stderrText = Buffer.concat(stderrChunks).toString('utf8');
    const durationMs = Date.now() - startedAt;
    const probeReplyMatches = opts.mode === 'probe' ? stdoutText.trim() === 'OK_PROBE' : null;

    if (opts.output && inv.cli === 'claude') {
      const outPath = path.resolve(opts.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, stdoutText, 'utf8');
    }

    const receipt = {
      mode: opts.mode,
      cli: inv.cli,
      requestedModel: inv.requestedModel,
      actualModel: null,
      routingStatus: 'unverified',
      resolvedFrom: inv.resolvedFrom,
      readOnly: inv.readOnly,
      readOnlyToolsDisabled: inv.cli === 'claude' && inv.readOnly,
      sandbox: inv.sandbox,
      contractApplied: inv.contractApplied,
      project: contract?.project || null,
      exitCode,
      ...(opts.mode === 'probe' ? { processAvailable: exitCode === 0, probeReplyMatches, probePassed: exitCode === 0 && probeReplyMatches } : {}),
      durationMs,
      finishedAt: new Date().toISOString(),
    };
    writeReceipt(opts.project || contract?.projectRoot, receipt);

    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ...receipt, stdout: stdoutText, stderr: stderrText }, null, 2)}\n`);
    }
    if (exitCode !== 0) {
      process.exitCode = exitCode;
    } else if (opts.mode === 'probe' && !probeReplyMatches) {
      if (!opts.json) process.stderr.write(`[cli-brain] ${t('cliBrain.unverifiedProbe', {}, lang)}\n`);
      process.exitCode = 1;
    }
  } finally {
    if (typeof stdinFd === 'number') {
      try {
        fs.closeSync(stdinFd);
      } catch {
        // ignore
      }
    }
    if (inv.tempStdinDir && fs.existsSync(inv.tempStdinDir)) {
      try {
        fs.rmSync(inv.tempStdinDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
}

function printHelp(lang) {
  process.stdout.write(`${t('cliBrain.help', {}, lang)}\n`);
}

async function main() {
  const lang = resolveLang();
  const opts = parseArgs(process.argv.slice(2), lang);
  if (!opts.mode || opts.mode === 'help' || !['audit', 'exec', 'probe'].includes(opts.mode)) {
    printHelp(lang);
    process.exit(opts.mode === 'help' ? 0 : 1);
  }
  const contract = opts.project ? loadProjectContract(opts.project, lang) : null;
  const inv = buildInvocation(opts, contract, lang);
  await runInvocation(inv, opts, contract, lang);
}

if (direct(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`[cli-brain] ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
