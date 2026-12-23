#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverContracts, loadGlobalPolicy, readJsonSafe, GLOBAL_AGENTS_DIR } from './contract.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(PLUGIN_ROOT, 'context-guard.config.json');

function loadShellGuardSettings() {
  const globalDir=GLOBAL_AGENTS_DIR;
  const sg={...readJsonSafe(path.join(PLUGIN_ROOT,'defaults','guard-config.default.json'),{})?.shellGuard,...readJsonSafe(CONFIG_PATH,{})?.shellGuard,...readJsonSafe(path.join(globalDir,'guard-config.json'),{})?.shellGuard};
  return {
    enabled: sg.enabled !== false,
    blockCliStdinPipe: sg.blockCliStdinPipe !== false,
    blockClaudePlanHang: sg.blockClaudePlanHang !== false,
    guardGitPush: sg.guardGitPush !== false,
    guardDestructiveGit: sg.guardDestructiveGit !== false,
  };
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function emitDecision(host, decision, reason = '') {
  if (host === 'claude') {
    if (decision === 'allow') {
      process.stdout.write('{}\n');
      return;
    }
    const mapped = decision === 'force_ask' ? 'ask' : decision;
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: mapped,
          permissionDecisionReason: reason,
        },
      })}\n`,
    );
    return;
  }

  if (decision === 'allow') {
    process.stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify({ decision, reason })}\n`);
}

function parseHookInput(payload) {
  // Antigravity format: { toolCall: { name: "run_command", args: { CommandLine: "..." } }, cwd, workspacePaths }
  if (payload?.toolCall && typeof payload.toolCall === 'object') {
    const toolName = String(payload.toolCall.name || '');
    const args = payload.toolCall.args || {};
    const command = String(args.CommandLine || args.commandLine || '');
    return { host: 'antigravity', toolName, command, payload };
  }
  // Claude Code format: { tool_name: "Bash", tool_input: { command: "..." }, cwd }
  if (typeof payload?.tool_name === 'string') {
    const toolName = payload.tool_name;
    const command = String(payload?.tool_input?.command || '');
    return {
      host: 'claude',
      toolName,
      command,
      payload: { cwd: payload.cwd || process.cwd(), workspacePaths: payload.cwd ? [payload.cwd] : [] },
    };
  }
  return { host: 'antigravity', toolName: '', command: '', payload };
}

function stripQuotedAndComments(raw, { posixQuoteEscape = process.platform !== 'win32' } = {}) {
  // Strip single/double quoted literals (preserving quoted paths to claude/codex/git executables) and # comments
  let out = '';
  let i = 0;
  const len = raw.length;
  const exePathRe = /(?:^|[/\\])((?:claude|codex|git)(?:\.(?:exe|cmd|ps1|bat))?)$/i;
  while (i < len) {
    const ch = raw[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        const c = raw[j];
        if (quote === '"' && (c === '`' || (posixQuoteEscape && c === '\\')) && j + 1 < len) {
          j += 2;
          continue;
        }
        if (quote === "'" && c === "'" && raw[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (c === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const inner = raw.slice(i + 1, j > i + 1 && raw[j - 1] === quote ? j - 1 : j);
      const exeMatch = !/[\r\n]/.test(inner) ? inner.match(exePathRe) : null;
      if (exeMatch) {
        out += exeMatch[1];
      } else if (/^plan$/i.test(inner) && /--permission-mode(?:\s+|=)$/.test(out)) {
        out += 'plan';
      } else {
        out += '""';
      }
      i = j;
      continue;
    }
    if (ch === '#' && (i === 0 || /[\s;&|]/.test(raw[i - 1]))) {
      while (i < len && raw[i] !== '\n') i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function resolveShellLang(env = process.env) {
  const norm = (raw) => {
    if (typeof raw !== 'string') return null;
    const m = raw.trim().toLowerCase().match(/^(zh|en)(?:[-_][a-z0-9]+)*$/);
    return m?.[1] ?? null;
  };
  const fromEnv = norm(env?.NOEMATIC_LANG);
  if (fromEnv) return fromEnv;
  const fromCfg = norm(readJsonSafe(path.join(GLOBAL_AGENTS_DIR, 'guard-config.json'), {})?.advisor?.display?.language);
  if (fromCfg) return fromCfg;
  const loc = env?.LC_ALL || env?.LC_MESSAGES || env?.LANG;
  const active = loc && !/^(C|POSIX)$/i.test(loc) ? loc : Intl.DateTimeFormat().resolvedOptions().locale;
  return /^zh/i.test(active) ? 'zh' : 'en';
}

const SHELL_MESSAGES = {
  stdinPipe: {
    en: '[Noematic Studio Shell Guard] Blocked piping stdin directly into claude/codex (causes buffer deadlocks or UTF-8 corruption in Windows PowerShell 5.1). Use the wrapper instead: cli-brain audit --project "<project_dir>" --input "<file>" or cli-brain exec --project "<project_dir>" --prompt-file "<file>".',
    zh: '[Noematic Studio Shell 守卫] 已拦截通过管道向 claude/codex 传入 stdin（Windows PowerShell 5.1 传大文本极易缓冲区死锁或乱码）。请改用统一包装器：cli-brain audit --project "<项目目录>" --input "<文件>" 或 cli-brain exec --project "<项目目录>" --prompt-file "<文件>"。',
  },
  claudePlanHang: {
    en: '[Noematic Studio Shell Guard] Blocked headless `claude -p --permission-mode plan` (hangs waiting for interactive approval). For read-only audits, use: cli-brain audit --project "<project_dir>" --input "<file>" (enforces --tools "").',
    zh: '[Noematic Studio Shell 守卫] 已拦截无头模式 `claude -p --permission-mode plan`（该组合会卡死等待交互权限）。纯只读审计必须改用：cli-brain audit --project "<项目目录>" --input "<文件>"（内部强制 --tools ""）。',
  },
  claudeMissingTools: {
    en: '[Noematic Studio Shell Guard] Detected headless read-only audit via `claude -p` without explicitly disabling tools (may hang on interactive permission prompts). Use: cli-brain audit --project "<project_dir>" --input "<file>" (or pass --tools "").',
    zh: '[Noematic Studio Shell 守卫] 检测到无头只读审计调用 `claude -p` 但未显式禁用工具（易触发交互权限挂死）。请改用：cli-brain audit --project "<项目目录>" --input "<文件>"（或显式添加 --tools ""）。',
  },
  gitPushDenied: {
    en: (project, contractPath) => `[Noematic Studio Git Guard] Project contract (${project}) forbids git push (git.allowPush=false). Obtain explicit user consent or update ${contractPath} first.`,
    zh: (project, contractPath) => `[Noematic Studio Git 守卫] 项目契约 (${project}) 明确禁止 git push（git.allowPush=false）。如需推送必须由用户显式授权或修改 ${contractPath}。`,
  },
  gitPushAsk: {
    en: '[Noematic Studio Git Guard] Detected remote `git push`. Confirm that the user explicitly authorized pushing.',
    zh: '[Noematic Studio Git 守卫] 检测到远程推送 `git push`，请确认是否已获得用户明确授权。',
  },
  gitDestructiveAsk: {
    en: '[Noematic Studio Git Guard] Detected a destructive Git operation that may permanently discard uncommitted changes or branch history. Confirm user authorization.',
    zh: '[Noematic Studio Git 守卫] 检测到破坏性 Git 操作（可能永久丢失未提交改动或分支历史），请用户确认授权。',
  },
};

export function inspectCommand(command, { host = 'antigravity', payload = {}, settings = loadShellGuardSettings(), lang = resolveShellLang() } = {}) {
  if (!settings.enabled || !command || !command.trim()) {
    return { decision: 'allow', reason: '' };
  }
  const activeLang = lang === 'zh' ? 'zh' : 'en';
  const cmd = command.trim();
  const posixQuoteEscape = host === 'claude' || process.platform !== 'win32';
  const sanitizedCmd = stripQuotedAndComments(cmd, { posixQuoteEscape });
  const segments = sanitizedCmd.split(/(?:[\r\n;]|&&|\|\|)+/);

  // Rule 1: Stdin pipe directly into claude or codex (PowerShell 5.1 deadlock / UTF-8 garble trap)
  if (
    settings.blockCliStdinPipe &&
    /\|\s*(?:&\s*)?(?:claude|codex)(?:\.(?:exe|cmd|ps1|bat))?(?:\s|$)/i.test(sanitizedCmd)
  ) {
    return {
      decision: 'deny',
      reason: SHELL_MESSAGES.stdinPipe[activeLang],
    };
  }

  // Rule 2 & 3: Headless claude -p checks per command segment (never exempted by cli-brain in another segment)
  if (settings.blockClaudePlanHang) {
    for (const seg of segments) {
      if (!seg.trim() || /\bcli-brain(?:\.mjs|\.cmd)?\b/i.test(seg)) continue;
      const isClaudePrint =
        /\bclaude(?:\.(?:exe|cmd|ps1|bat))?\b/i.test(seg) &&
        /(?:^|\s)(?:-p|--print)(?:\s|$)/i.test(seg);
      if (!isClaudePrint) continue;
      if (/--permission-mode(?:\s+|=)plan(?:\s|$)/i.test(seg)) {
        return {
          decision: 'deny',
          reason: SHELL_MESSAGES.claudePlanHang[activeLang],
        };
      }
      if (!/(?:^|\s)--tools(?:\s|=)/i.test(seg) && /(?:审计|审核|只读|audit|review)/i.test(cmd)) {
        return {
          decision: 'deny',
          reason: SHELL_MESSAGES.claudeMissingTools[activeLang],
        };
      }
    }
  }

  const globalPolicy = loadGlobalPolicy();

  // Rule 4: git push guard
  if (
    settings.guardGitPush &&
    /(?:^|[\r\n;&|]\s*)git(?:\.exe)?\s+(?:--[a-z-]+(?:=\S+)?\s+|-[A-Za-z](?:\s+\S+)?\s+)*push(?:\s|$)/i.test(sanitizedCmd)
  ) {
    const contracts = discoverContracts({ payload, text: cmd });
    const disallowing = contracts.find((c) => c.git && c.git.allowPush === false);
    if (disallowing) {
      return {
        decision: 'deny',
        reason: SHELL_MESSAGES.gitPushDenied[activeLang](disallowing.project, disallowing.contractPath),
      };
    }
    if (globalPolicy.requireAskOnGitPush) {
      return {
        decision: 'force_ask',
        reason: SHELL_MESSAGES.gitPushAsk[activeLang],
      };
    }
  }

  // Rule 5: Destructive git operations (honor either global policy or any project contract)
  const gitPrefix = '(?:^|[\\r\\n;&|]\\s*)git(?:\\.exe)?\\s+(?:--[a-z-]+(?:=\\S+)?\\s+|-[A-Za-z](?:\\s+\\S+)?\\s+)*';
  if (
    settings.guardDestructiveGit &&
    (new RegExp(`${gitPrefix}reset\\s+--hard(?:\\s|$)`, 'i').test(sanitizedCmd) ||
      new RegExp(`${gitPrefix}clean\\s+(?:-[a-zA-Z]*f|--force)(?:\\s|$)`, 'i').test(sanitizedCmd) ||
      new RegExp(`${gitPrefix}checkout\\s+(?:--\\s+)?(?:\\.|\\*)(?:\\s|$)`, 'i').test(sanitizedCmd) ||
      new RegExp(`${gitPrefix}restore\\s+(?:--worktree\\s+)?(?:\\.|--source\\b)`, 'i').test(sanitizedCmd) ||
      new RegExp(`${gitPrefix}branch\\s+-D(?:\\s|$)`, 'i').test(sanitizedCmd))
  ) {
    const contracts = discoverContracts({ payload, text: cmd });
    if (!globalPolicy.blockDestructiveReset && !contracts.some((c) => c.git?.blockDestructiveReset)) {
      return { decision: 'allow', reason: '' };
    }
    return {
      decision: 'force_ask',
      reason: SHELL_MESSAGES.gitDestructiveAsk[activeLang],
    };
  }

  return { decision: 'allow', reason: '' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  let activeHost = 'antigravity';
  try {
    const args = process.argv.slice(2);
    if (args.includes('--hook')) {
      const rawPayload = readStdinJson();
      const { host, toolName, command, payload } = parseHookInput(rawPayload);
      activeHost = host;
      if (toolName !== 'run_command' && toolName !== 'Bash') {
        emitDecision(host, 'allow');
      } else {
        const res = inspectCommand(command, { host, payload });
        emitDecision(host, res.decision, res.reason);
      }
    } else if (args.includes('--test')) {
      const idx = args.indexOf('--test');
      const testCmd = args[idx + 1] || '';
      const res = inspectCommand(testCmd, { payload: { cwd: process.cwd() } });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(loadShellGuardSettings(), null, 2)}\n`);
    }
  } catch (error) {
    if (error.code === 'INVALID_PROJECT_CONTRACT') {
      emitDecision(activeHost, 'deny', error.message);
    } else {
      emitDecision(activeHost, 'allow');
    }
  }
}
