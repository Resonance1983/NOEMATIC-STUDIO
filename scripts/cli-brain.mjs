#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProjectContract, readJsonSafe, writeJsonAtomic, resolveProjectStudioDir } from './contract.mjs';

const PENDING_VERIFY_MARKER = '[Noematic Studio Pending Verifications]';
const MAX_INLINE_FIELD_CHARS = 240;
const MAX_LISTED_FILES = 20;

function sanitizeInlineText(value, maxChars = MAX_INLINE_FIELD_CHARS) {
  const cleaned = String(value || '')
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

// Keep cli-brain.mjs standalone-safe with only ./contract.mjs so ~/.agents/global/cli-brain.mjs works without extra synced modules.
function buildPiggybackAuditBlockStandalone(projectRoot) {
  if (!projectRoot) return '';
  const absRoot = path.resolve(projectRoot);
  const queuePath = path.join(resolveProjectStudioDir(absRoot).dir, 'pending-verifications.json');
  const raw = readJsonSafe(queuePath, null);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return '';
  const items = raw.items.filter(
    (e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id.trim() && typeof e.summary === 'string' && e.summary.trim(),
  );
  if (items.length === 0) return '';
  const lines = [`${PENDING_VERIFY_MARKER} ${items.length} low-risk change(s) queued for piggyback verification in this formal audit:`];
  for (const item of items) {
    const safeId = sanitizeInlineText(item.id, 64);
    const safeSummary = sanitizeInlineText(item.summary);
    const safeRisk = sanitizeInlineText(item.riskNote);
    const safeSelfCheck = sanitizeInlineText(item.selfCheck);
    const safeRev = sanitizeInlineText(item.rev || 'working-tree', 64) || 'working-tree';
    const cleanFiles = Array.isArray(item.files) ? item.files.map((f) => sanitizeInlineText(f, 160)).filter(Boolean) : [];
    const meta = [];
    if (cleanFiles.length > 0) {
      const shown = cleanFiles.slice(0, MAX_LISTED_FILES);
      const overflow = cleanFiles.length - shown.length;
      meta.push(`files: ${overflow > 0 ? `${shown.join(', ')} (+${overflow} more)` : shown.join(', ')}`);
    }
    if (safeRisk) meta.push(`risk: ${safeRisk}`);
    if (safeSelfCheck) meta.push(`self-check: ${safeSelfCheck}`);
    meta.push(`rev: ${safeRev}`);
    lines.push(`- [${safeId}] ${safeSummary} (${meta.join(' | ')})`);
  }
  lines.push(
    'Auditor instructions: alongside the main audit, inspect the **latest code state** for each item\'s risk focus and emit an explicit `pass` or `issue` verdict per item ID. Manager should clear passed items afterward via `verify-queue.mjs resolve "<project_dir>" --ids "<passed_ids>"`.',
  );
  return lines.join('\n');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function parseArgs(argv) {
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
      const t = Number(argv[++i]);
      if (!Number.isFinite(t) || t <= 0) {
        throw new Error('无效的 --timeout 数值，必须为正数（秒）');
      }
      opts.timeout = Math.min(3600, Math.max(10, Math.round(t)));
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

function resolveExecutable(name) {
  if (!['claude', 'codex'].includes(name)) throw new Error(`暂不支持的 CLI: ${name}（支持 claude | codex）`);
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

  throw new Error(`找不到本机外部 CLI "${name}"，请确认已安装并加入 PATH。`);
}

function batchCommandArgs(batch, args) {
  const parts = [batch, ...args];
  if (parts.some((part) => /["%!^&|<>\r\n]/.test(part))) {
    throw new Error('通用 .cmd/.bat 启动器无法安全传递本次参数，请改用 CLI 原生 .exe 或标准 npm 启动器。');
  }
  // /s strips the outer pair. Each inner pair preserves an argument with spaces.
  return ['/d', '/v:off', '/s', '/c', `"${parts.map((part) => `"${part}"`).join(' ')}"`];
}

export function buildInvocation(opts, contract) {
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
        `契约冲突：项目 ${contract.project} 的 ${roleKey} 锁定 CLI 为 ${roleSpec.cli}（请求了 ${opts.cli}）。如确需覆盖请显式加 --override-contract。`,
      );
    }
    if (opts.model && roleSpec.model && opts.model !== roleSpec.model) {
      throw new Error(
        `契约冲突：项目 ${contract.project} 的 ${roleKey} 锁定模型为 ${roleSpec.model}（请求了 ${opts.model}）。如确需覆盖请显式加 --override-contract。`,
      );
    }
  }

  let promptText = opts.prompt || '';
  if (opts.promptFile) {
    const pFile = path.resolve(opts.promptFile);
    if (!fs.existsSync(pFile)) throw new Error(`找不到 --prompt-file: ${pFile}`);
    promptText = fs.readFileSync(pFile, 'utf8');
  }

  const inputFile = opts.input ? path.resolve(opts.input) : '';
  if (inputFile && !fs.existsSync(inputFile)) {
    throw new Error(`找不到 --input 文件: ${inputFile}`);
  }

  const workDir = path.resolve(opts.cwd || opts.project || process.cwd());
  const readOnly = opts.mode === 'audit' || opts.mode === 'probe';
  if (readOnly && opts.sandbox && opts.sandbox !== 'read-only') {
    throw new Error(`安全冲突：${opts.mode} 只读模式禁止通过 --sandbox 指定 "${opts.sandbox}"`);
  }
  if (opts.mode === 'audit' && roleSpec?.sandbox && roleSpec.sandbox !== 'read-only') {
    throw new Error(`安全冲突：项目契约 ${roleKey}.sandbox="${roleSpec.sandbox}" 与只读模式 ${opts.mode} 冲突`);
  }
  const sandbox = readOnly ? 'read-only' : opts.sandbox || roleSpec?.sandbox || 'workspace-write';

  if (opts.mode === 'probe') {
    promptText = promptText || 'Reply with exactly: OK_PROBE';
  }

  const resolved = resolveExecutable(cli);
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
      ? buildPiggybackAuditBlockStandalone(workDir) ||
        (opts.project && path.resolve(opts.project) !== workDir
          ? buildPiggybackAuditBlockStandalone(path.resolve(opts.project))
          : '')
      : '';
  let pendingVerifyAttached = false;

  if (cli === 'claude') {
    // Hard invariant: read-only / audit / probe ALWAYS forces --tools "" (NEVER --permission-mode plan!)
    if (model) args.push('--model', model);
    let instruction =
      promptText.trim() ||
      (opts.mode === 'audit'
        ? '请严格按 stdin 提供的代码差异与验收清单执行独立只读审计，输出结构化 JSON 裁决。'
        : '');
    if (!instruction) throw new Error('claude 调用必须提供 --prompt 或 --prompt-file');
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
    args.push('exec');
    if (model) args.push('-m', model);
    args.push('--sandbox', sandbox, '-C', workDir);
    if (opts.output) {
      args.push('-o', path.resolve(opts.output));
    }
    args.push('-'); // read prompt from stdin fd cleanly (zero cmd/PowerShell quoting or pipe issues!)
    if (resolved.batch) finalArgs = batchCommandArgs(resolved.resolvedFrom, args);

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
      throw new Error('codex 调用必须提供 --prompt、--prompt-file 或 --input');
    }
  } else {
    throw new Error(`暂不支持的 CLI: ${cli}（支持 claude | codex）`);
  }

  return {
    cli,
    requestedModel: model || null,
    roleKey: roleKey || opts.mode,
    readOnly,
    sandbox: cli === 'codex' ? sandbox : null,
    workDir,
    command: resolved.command,
    args: finalArgs ?? (resolved.batch ? batchCommandArgs(resolved.resolvedFrom, args) : [...resolved.prefixArgs, ...args]),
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

async function runInvocation(inv, opts, contract) {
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
        reject(new Error(`cli-brain 执行超时（>${opts.timeout}s）`));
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
      if (!opts.json) process.stderr.write('[cli-brain] 进程退出成功，但探针回复与 OK_PROBE 不一致，实际路由未核实。\n');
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

function printHelp() {
  process.stdout.write(
    [
      'cli-brain — 统一外部 LLM CLI 安全包装器（消除 Windows PowerShell 管道死锁与只读参数坑）',
      '',
      '用法:',
      '  cli-brain audit --project "<dir>" --input "<bundle>" [--prompt "<指令>" | --prompt-file "<md>"] [--output "<out>"] [--no-pending-verify]',
      '  cli-brain exec  --project "<dir>" --prompt-file "<task.md>" [--cwd "<dir>"] [--sandbox workspace-write]',
      '  cli-brain probe --cli claude|codex [--model "<id>"] [--project "<dir>"]',
      '',
      '安全不变量:',
      '  1. 全程通过 OS 文件句柄喂入 UTF-8 stdin，绝不经过 PowerShell 管道（0 缓冲区死锁 / 0 乱码）。',
      '  2. claude audit/probe 强制注入 --tools "" --output-format text（绝不用会卡死的 --permission-mode plan）。',
      '  3. 传入 --project 时自动读取 .agents/noematic-studio/contract.json 并锁定模型与 CLI，防止静默降级。',
    ].join('\n') + '\n',
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.mode || opts.mode === 'help' || !['audit', 'exec', 'probe'].includes(opts.mode)) {
    printHelp();
    process.exit(opts.mode === 'help' ? 0 : 1);
  }
  const contract = opts.project ? loadProjectContract(opts.project) : null;
  const inv = buildInvocation(opts, contract);
  await runInvocation(inv, opts, contract);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main().catch((err) => {
    process.stderr.write(`[cli-brain] ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
