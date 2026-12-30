#!/usr/bin/env node
import path from 'node:path';
import {
  arg, direct, emitJson, inspectPreWorkGate, isSubagentForExemption, loadGuardConfig, readStdinJson,
} from './core.mjs';
import { discoverContracts, loadGlobalPolicy } from './contract.mjs';
import { resolveLang, t } from './i18n.mjs';

const DEFAULT_SETTINGS = {
  enabled: true,
  blockCliStdinPipe: true,
  blockClaudePlanHang: true,
  guardGitPush: true,
  guardDestructiveGit: true,
};

function emitDecision(host, decision, reason = '') {
  if (host === 'claude') {
    emitJson(decision === 'allow' ? {} : {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision === 'force_ask' ? 'ask' : decision,
        permissionDecisionReason: reason,
      },
    });
  } else {
    emitJson(decision === 'allow' ? { decision } : { decision, reason });
  }
}

function parseHookInput(payload) {
  if (payload?.toolCall && typeof payload.toolCall === 'object') {
    const { name, args = {} } = payload.toolCall;
    return { host: 'antigravity', toolName: String(name || ''), command: String(args?.CommandLine || args?.commandLine || ''), payload };
  }
  if (typeof payload?.tool_name === 'string') {
    return {
      host: 'claude',
      toolName: payload.tool_name,
      command: String(payload.tool_input?.command || ''),
      payload: { cwd: payload.cwd || process.cwd(), workspacePaths: payload.cwd ? [payload.cwd] : [] },
    };
  }
  return { host: 'antigravity', toolName: '', command: '', payload };
}

function tokenizeShellSegment(command, { powershell }) {
  const segments = [];
  let tokens = [];
  let word = '';
  let hasWord = false;
  let quote = '';
  let fromPipe = false;
  const flushWord = () => {
    if (hasWord) tokens.push(word);
    word = '';
    hasWord = false;
  };
  const endSegment = (separator) => {
    flushWord();
    if (tokens.length) {
      segments.push({ tokens, fromPipe });
      tokens = [];
      fromPipe = separator === '|';
    } else if (!/^[\r\n]$/.test(separator)) {
      fromPipe = separator === '|';
    }
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1];
    if (ch === quote) {
      if (powershell && ch === next) {
        word += ch;
        i++;
      } else {
        quote = '';
      }
      continue;
    }

    const windowsPath = ch === '\\' && (/^(?:[A-Za-z]:|\.{1,2}[\\/]|\\\\)/.test(word) ||
      (!word && (next === '\\' || /^[A-Za-z]:/.test(command.slice(i + 1, i + 3)))));
    const backslashEscape = ch === '\\' && !windowsPath && (quote === '"'
      ? /["\\$\r\n]/.test(next ?? '')
      : !quote && (!powershell || /[\s\\'"#;&|]/.test(next ?? '')));
    const backtickEscape = ch === '\x60' && quote !== "'" && (powershell || !quote);
    if (next !== undefined && (backslashEscape || backtickEscape)) {
      i++;
      if (next === '\r' || next === '\n') {
        if (next === '\r' && command[i + 1] === '\n') i++;
      } else {
        word += next;
        hasWord = true;
      }
      continue;
    }
    if (!quote) {
      if (ch === "'" || ch === '"') {
        quote = ch;
        hasWord = true;
        continue;
      }
      if (ch === '#' && !hasWord) {
        while (i + 1 < command.length && !/[\r\n]/.test(command[i + 1])) i++;
        continue;
      }
      if (ch === '|' || ch === ';' || ch === '\r' || ch === '\n' || (ch === '&' && next === '&')) {
        const separator = ((ch === '|' || ch === '&') && ch === next) ? command.slice(i, ++i + 1) : ch;
        endSegment(separator);
        continue;
      }
      if (ch === '&') {
        flushWord();
        if (command[i - 1] === '>' || command[i - 1] === '<') {
          tokens.push('&');
        } else if (tokens.length) {
          endSegment('&');
        }
        continue;
      }
      if (/\s/.test(ch)) {
        flushWord();
        continue;
      }
    }
    word += ch;
    hasWord = true;
  }
  endSegment('');
  return segments;
}

const executableName = (token = '') => path.posix.basename(token.replace(/\\/g, '/')).toLowerCase()
  .replace(/\.(?:exe|cmd|bat|ps1)$/, '');
const wrappers = new Set(['env', 'command', 'nohup', 'sudo', 'time', 'exec']);
const wrapperValueOptions = {
  env: new Set(['-u', '--unset', '-C', '--chdir', '-a', '--argv0']),
  sudo: new Set(['-u', '--user', '-g', '--group', '-h', '--host', '-C', '--close-from', '-D', '--chdir', '-R', '--chroot', '-p', '--prompt', '-r', '--role', '-t', '--type', '-T', '--command-timeout', '-U', '--other-user']),
  time: new Set(['-f', '--format', '-o', '--output']),
  exec: new Set(['-a']),
};

function unwrapCommand(tokens) {
  let index = 0;
  while (index < tokens.length) {
    if (/^[A-Za-z_]\w*=/.test(tokens[index])) {
      index++;
      continue;
    }
    const wrapper = executableName(tokens[index]);
    if (!wrappers.has(wrapper)) break;
    index++;
    while (tokens[index]?.startsWith('-') && tokens[index] !== '-') {
      const option = tokens[index++];
      if (option === '--') break;
      if (wrapperValueOptions[wrapper]?.has(option)) index++;
    }
  }
  return { name: executableName(tokens[index]), args: tokens.slice(index + 1) };
}

const gitValueOptions = new Set([
  '-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source',
]);

function gitInvocation(args, cwd) {
  const paths = [];
  let index = 0;
  while (args[index]?.startsWith('-')) {
    const option = args[index++];
    if (option === '--') break;
    const equal = option.indexOf('=');
    const key = equal < 0 ? option : option.slice(0, equal);
    const value = equal >= 0 ? option.slice(equal + 1) : gitValueOptions.has(key) ? args[index++] : undefined;
    if (value && key === '-C') {
      cwd = path.resolve(cwd, value);
      paths.push(cwd);
    } else if (value && (key === '--git-dir' || key === '--work-tree')) {
      paths.push(path.resolve(cwd, value));
    }
  }
  return { subcommand: args[index], args: args.slice(index + 1), paths };
}

function isDestructive({ subcommand, args }) {
  const delimiter = args.indexOf('--');
  const options = delimiter < 0 ? args : args.slice(0, delimiter);
  const hasShort = (flag) => options.some((token) => /^-[a-z]+$/i.test(token) && token.slice(1).includes(flag));
  const hasPathspec = args.some((token) => token === '.' || token === '*');
  switch (subcommand) {
    case 'reset':
      return options.includes('--hard');
    case 'clean':
      return options.includes('--force') || hasShort('f');
    case 'checkout':
      return hasPathspec;
    case 'restore': {
      const source = options.some((token) => token === '--source' || token.startsWith('--source='));
      const stagedOnly = (options.includes('--staged') || hasShort('S')) &&
        !options.includes('--worktree') && !hasShort('W');
      return source || (hasPathspec && !stagedOnly);
    }
    case 'branch':
      return hasShort('D') || ((hasShort('d') || options.includes('--delete')) && (hasShort('f') || options.includes('--force')));
    default:
      return false;
  }
}

const nodeValueOptions = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--env-file-if-exists',
  '--conditions', '-C', '--icu-data-dir', '--openssl-config', '--redirect-warnings', '--stack-trace-limit',
  '--inspect-port', '--inspect-publish-uid', '--diagnostic-dir', '--title',
]);

function cliBrainExecArgs({ name, args }) {
  if (name === 'cli-brain' || name === 'cli-brain.mjs') return args[0] === 'exec' ? args.slice(1) : null;
  if (name !== 'node') return null;
  let index = 0;
  while (args[index]?.startsWith('-')) {
    const option = args[index++];
    if (option === '--') break;
    if (option === '-' || /^-(?:e|p|pe|ep)|^--(?:eval|print)(?:=|$)/.test(option)) return null;
    if (nodeValueOptions.has(option)) index++;
  }
  return executableName(args[index]) === 'cli-brain.mjs' && args[index + 1] === 'exec'
    ? args.slice(index + 2) : null;
}

export function inspectCommand(command, { host = 'antigravity', payload = {}, settings, lang } = {}) {
  const allow = { decision: 'allow', reason: '' };
  if (!command || !command.trim()) return allow;
  const config = loadGuardConfig();
  const sg = settings ?? config.shellGuard;
  if (sg?.enabled === false) return allow;
  const language = resolveLang({ language: lang, configLanguage: config.advisor?.display?.language ?? null });
  const decision = (type, key, vars = {}) => ({ decision: type, reason: t('shellGuard.' + key, vars, language) });
  const segments = tokenizeShellSegment(command, { powershell: host === 'antigravity' && process.platform === 'win32' })
    .map(({ tokens, fromPipe }) => ({ ...unwrapCommand(tokens), fromPipe }));

  for (const { name, args, fromPipe } of segments) {
    if (sg?.blockCliStdinPipe !== false && fromPipe && (name === 'claude' || name === 'codex')) {
      return decision('deny', 'stdinPipe');
    }
    if (sg?.blockClaudePlanHang === false || name !== 'claude') continue;
    const delimiter = args.indexOf('--');
    const options = delimiter < 0 ? args : args.slice(0, delimiter);
    if (!options.includes('-p') && !options.includes('--print')) continue;
    if (options.some((opt, i) => opt === '--permission-mode=plan' || (opt === '--permission-mode' && options[i + 1] === 'plan'))) {
      return decision('deny', 'claudePlanHang');
    }
    if (!options.some((opt) => opt === '--tools' || opt.startsWith('--tools=')) && /审计|审核|只读|audit|review/i.test(command)) {
      return decision('deny', 'claudeMissingTools');
    }
  }

  const rawToolCwd = payload?.toolCall?.args?.Cwd || payload?.toolCall?.args?.cwd;
  const baseCwd = payload?.cwd || process.cwd();
  const cwd = rawToolCwd ? path.resolve(baseCwd, String(rawToolCwd)) : baseCwd;
  const git = segments.filter(({ name }) => name === 'git').map(({ args }) => gitInvocation(args, cwd));
  const push = sg?.guardGitPush !== false && git.some(({ subcommand }) => subcommand === 'push');
  const destructive = sg?.guardDestructiveGit !== false && git.some(isDestructive);
  const execs = host === 'antigravity' && config.contractGuard?.enabled !== false &&
    config.contractGuard?.preWorkGateEnabled !== false ? segments.map(cliBrainExecArgs).filter(Boolean) : [];
  const gateApplies = execs.length > 0 && !isSubagentForExemption(payload);
  if (!push && !destructive && !gateApplies) return allow;

  const extraPaths = [cwd, ...git.flatMap(({ paths }) => paths)];
  if (gateApplies) {
    for (const args of execs) {
      for (const flag of ['--project', '--cwd']) {
        const target = arg(flag, args);
        if (target && !target.startsWith('--')) extraPaths.push(path.resolve(cwd, target));
      }
    }
  }
  const contracts = discoverContracts({ payload, text: command, extraPaths });

  if (push) {
    const disallowing = contracts.find((contract) => contract.git?.allowPush === false);
    if (disallowing) return decision('deny', 'gitPushDenied', disallowing);
  }
  if (gateApplies) {
    for (const contract of contracts) {
      const gate = contract.preWorkGate;
      if (gate?.enabled === false || gate?.guardSubagents === false) continue;
      const result = inspectPreWorkGate(payload?.transcriptPath || payload?.transcript_path, { marker: gate?.marker || '▶' });
      if (result.available && !result.confirmed) return decision('deny', 'preWorkGateExecBlocked', { marker: gate?.marker || '▶' });
    }
  }
  const globalPolicy = loadGlobalPolicy();
  if (push && globalPolicy.requireAskOnGitPush) return decision('force_ask', 'gitPushAsk');
  if (destructive && (globalPolicy.blockDestructiveReset || contracts.some((c) => c.git?.blockDestructiveReset))) {
    return decision('force_ask', 'gitDestructiveAsk');
  }
  return allow;
}

if (direct(import.meta.url)) {
  let activeHost = 'antigravity';
  try {
    if (process.argv.includes('--hook')) {
      const { host, toolName, command, payload } = parseHookInput(readStdinJson());
      activeHost = host;
      const supported = host === 'antigravity' ? toolName === 'run_command' : toolName === 'Bash';
      const result = supported ? inspectCommand(command, { host, payload }) : { decision: 'allow' };
      emitDecision(host, result.decision, result.reason);
    } else if (process.argv.includes('--test')) {
      emitJson(inspectCommand(arg('--test'), { payload: { cwd: process.cwd() } }));
    } else {
      emitJson({ ...DEFAULT_SETTINGS, ...loadGuardConfig().shellGuard });
    }
  } catch (error) {
    if (error.code === 'INVALID_PROJECT_CONTRACT') {
      emitDecision(activeHost, 'deny', t('contractGuard.invalidContract', { message: error.message }));
    } else {
      emitDecision(activeHost, 'allow');
    }
  }
}
