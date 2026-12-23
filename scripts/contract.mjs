#!/usr/bin/env node
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const STUDIO_DIR_REL = '.agents/noematic-studio';
export const CONTRACT_REL_PATH = `${STUDIO_DIR_REL}/contract.json`;
export const GLOBAL_AGENTS_DIR = process.env.NOEMATIC_GLOBAL_DIR || (fs.existsSync(path.join(__dirname,'guard-policy.json')) ? __dirname : path.join(process.env.NOEMATIC_HOME_DIR || homedir(), '.agents', 'global'));
export const GLOBAL_POLICY_PATH = path.join(GLOBAL_AGENTS_DIR, 'guard-policy.json');

export function resolveProjectStudioDir(projectRoot) {
  const absRoot = path.resolve(projectRoot);
  return { dir: path.join(absRoot, STUDIO_DIR_REL), rel: STUDIO_DIR_REL };
}

export function resolveContractPath(projectRoot) {
  return path.join(path.resolve(projectRoot), CONTRACT_REL_PATH);
}

export const DEFAULT_CONTRACT = {
  schemaVersion: 1,
  project: '',
  updatedAt: '',
  lanes: {
    enabled: true,
    greenMaxFiles: 3,
    protectedPaths: [],
    ignorePaths: ['.agents/**', 'docs/**', '*.md'],
    onProtectedPath: 'ask',
    onExceedGreenMaxFiles: 'allow',
  },
  boundaries: {
    forbiddenWriteRoots: [],
  },
  git: {
    allowPush: false,
    blockDestructiveReset: true,
  },
  manager: {
    adversarialReview: {
      maxReworkRounds: 2,
      passCriteria: 'no_p1_blockers',
      onExceedMaxReworkRounds: 'stop_and_report_user',
      p2Policy: 'record_in_handoff_and_defer',
    },
    delegationFallback: {
      allowManagerDecision: true,
      mustNotifyUser: true,
      preserveAuditIndependence: true,
    },
  },
  roles: {},
};

export function readJsonSafe(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function normalizePosix(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
}

function resolveRealOrAncestor(p) {
  if (!p) return '';
  const abs = path.resolve(String(p));
  const pending = [];
  let cur = abs;
  while (true) {
    if (fs.existsSync(cur)) {
      try {
        const real = fs.realpathSync.native ? fs.realpathSync.native(cur) : fs.realpathSync(cur);
        return pending.length > 0 ? path.join(real, ...pending.reverse()) : real;
      } catch {
        return abs;
      }
    }
    const parent = path.dirname(cur);
    if (!parent || parent === cur) return abs;
    pending.push(path.basename(cur));
    cur = parent;
  }
}

export function normalizeComparePath(p) {
  if (!p) return '';
  const resolved = normalizePosix(resolveRealOrAncestor(p)).replace(/^\/\/\?\//, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isSameOrInside(targetPath, rootPath) {
  if (!targetPath || !rootPath) return false;
  const target = normalizeComparePath(targetPath);
  const root = normalizeComparePath(rootPath);
  return target === root || target.startsWith(`${root}/`);
}

export function globToRegExp(pattern) {
  const norm = normalizePosix(pattern).replace(/^\.\//, '');
  let regex = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
        } else {
          regex += '.*';
          i += 2;
        }
      } else {
        regex += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regex += '[^/]';
      i += 1;
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
      i += 1;
    } else {
      regex += ch;
      i += 1;
    }
  }
  regex += '$';
  return new RegExp(regex, process.platform === 'win32' ? 'i' : '');
}

export function matchAnyGlob(relPath, patterns = []) {
  if (!relPath || !Array.isArray(patterns) || patterns.length === 0) return null;
  const norm = normalizePosix(relPath).replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  for (const pat of patterns) {
    if (!pat || typeof pat !== 'string') continue;
    const re = globToRegExp(pat);
    if (re.test(norm) || (!pat.includes('/') && re.test(base))) {
      return pat;
    }
  }
  return null;
}

export function mergeContract(raw, projectRoot, contractPath = '') {
  if (!raw || typeof raw !== 'object') return null;
  const lanes = raw.lanes || {};
  const boundaries = raw.boundaries || {};
  const git = raw.git || {};
  const manager = raw.manager || {};
  const adversarialReview = manager.adversarialReview || {};
  const delegationFallback = manager.delegationFallback || {};
  const resolvedContractPath = contractPath || resolveContractPath(projectRoot);
  return {
    schemaVersion: raw.schemaVersion ?? 1,
    project: raw.project || path.basename(projectRoot),
    updatedAt: raw.updatedAt || '',
    projectRoot: path.resolve(projectRoot),
    contractPath: resolvedContractPath,
    lanes: {
      ...DEFAULT_CONTRACT.lanes,
      ...lanes,
      protectedPaths: Array.isArray(lanes.protectedPaths) ? lanes.protectedPaths : [],
      ignorePaths: Array.isArray(lanes.ignorePaths) ? lanes.ignorePaths : DEFAULT_CONTRACT.lanes.ignorePaths,
      greenMaxFiles: Number.isFinite(Number(lanes.greenMaxFiles)) ? Number(lanes.greenMaxFiles) : 3,
    },
    boundaries: {
      forbiddenWriteRoots: Array.isArray(boundaries.forbiddenWriteRoots)
        ? boundaries.forbiddenWriteRoots.filter((x) => typeof x === 'string' && x.trim())
        : [],
    },
    git: {
      allowPush: git.allowPush === true,
      blockDestructiveReset: git.blockDestructiveReset !== false,
    },
    manager: {
      adversarialReview: {
        ...DEFAULT_CONTRACT.manager.adversarialReview,
        ...adversarialReview,
        maxReworkRounds:
          typeof adversarialReview.maxReworkRounds === 'number' &&
          Number.isInteger(adversarialReview.maxReworkRounds) &&
          adversarialReview.maxReworkRounds >= 0
            ? adversarialReview.maxReworkRounds
            : DEFAULT_CONTRACT.manager.adversarialReview.maxReworkRounds,
      },
      delegationFallback: {
        allowManagerDecision:
          typeof delegationFallback.allowManagerDecision === 'boolean'
            ? delegationFallback.allowManagerDecision
            : DEFAULT_CONTRACT.manager.delegationFallback.allowManagerDecision,
        mustNotifyUser:
          typeof delegationFallback.mustNotifyUser === 'boolean'
            ? delegationFallback.mustNotifyUser
            : DEFAULT_CONTRACT.manager.delegationFallback.mustNotifyUser,
        preserveAuditIndependence:
          typeof delegationFallback.preserveAuditIndependence === 'boolean'
            ? delegationFallback.preserveAuditIndependence
            : DEFAULT_CONTRACT.manager.delegationFallback.preserveAuditIndependence,
      },
    },
    roles: raw.roles && typeof raw.roles === 'object' ? raw.roles : {},
  };
}

export function loadProjectContract(projectRoot) {
  if (!projectRoot) return null;
  const status = inspectProjectContract(projectRoot);
  if (status.exists && !status.valid) {
    const error = new Error(`项目契约无效（${status.contractPath}）：${status.errors.join('；')}`);
    error.code = 'INVALID_PROJECT_CONTRACT';
    throw error;
  }
  return status.contract;
}

export function inspectProjectContract(projectRoot) {
  const absRoot = path.resolve(projectRoot);
  const contractPath = resolveContractPath(absRoot);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(contractPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { contractPath, exists: false, valid: null, errors: [], contract: null };
    }
    const reason = error instanceof SyntaxError ? 'contract.json 无法解析为有效 JSON' : `无法读取契约（${error.code || '未知错误'}）`;
    return { contractPath, exists: true, valid: false, errors: [reason], contract: null };
  }
  const validation = validateContractObject(raw);
  return {
    contractPath,
    exists: true,
    ...validation,
    contract: validation.valid ? mergeContract(raw, absRoot, contractPath) : null,
  };
}

export function findContractForPath(fileOrDirPath) {
  if (!fileOrDirPath || typeof fileOrDirPath !== 'string') return null;
  let cur;
  try {
    cur = path.resolve(fileOrDirPath);
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) {
      cur = path.dirname(cur);
    } else if (!fs.existsSync(cur) && path.extname(cur)) {
      cur = path.dirname(cur);
    }
  } catch {
    return null;
  }
  for (let depth = 0; depth < 12; depth++) {
    const contract = loadProjectContract(cur);
    if (contract) return contract;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

export function extractPathsFromText(text) {
  if (!text || typeof text !== 'string') return [];
  const found = [];
  const winRe = /[A-Za-z]:[\\/][^\s"'`<>|*?()[\]{},;，；。]+/g;
  const posixRe = /(?:^|[\s"'`(])(\/(?:Users|home|workspace|opt|srv|var|mnt|Volumes)\/[^\s"'`<>|*?()[\]{},;]+)/g;
  let m;
  while ((m = winRe.exec(text)) !== null) {
    found.push(m[0].replace(/[.,;:!?)'"`]+$/, ''));
  }
  while ((m = posixRe.exec(text)) !== null) {
    found.push(m[1].replace(/[.,;:!?)'"`]+$/, ''));
  }
  return [...new Set(found)];
}

export function loadGlobalPolicy() {
  const raw = readJsonSafe(GLOBAL_POLICY_PATH, null);
  return {
    forbiddenWriteRoots: Array.isArray(raw?.forbiddenWriteRoots)
      ? raw.forbiddenWriteRoots.filter((x) => typeof x === 'string' && x.trim())
      : [],
    blockDestructiveReset: raw?.blockDestructiveReset !== false,
    requireAskOnGitPush: raw?.requireAskOnGitPush !== false,
  };
}

export function discoverContracts({ payload = {}, extraPaths = [], text = '' } = {}) {
  const candidates = [];
  for (const p of extraPaths) if (p) candidates.push(p);
  for (const p of extractPathsFromText(text)) candidates.push(p);
  if (payload?.cwd) candidates.push(payload.cwd);
  if (Array.isArray(payload?.workspacePaths)) {
    for (const wp of payload.workspacePaths) if (wp) candidates.push(wp);
  }
  if (payload?.artifactDirectoryPath) {
    const activeState = readJsonSafe(
      path.join(payload.artifactDirectoryPath, 'scratch', '.noematic_studio_active_project.json'),
      null,
    );
    if (activeState?.projectRoot) candidates.push(activeState.projectRoot);
  }
  const seen = new Set();
  const contracts = [];
  for (const c of candidates) {
    const contract = findContractForPath(c);
    if (!contract) continue;
    const key = normalizeComparePath(contract.projectRoot);
    if (seen.has(key)) continue;
    seen.add(key);
    contracts.push(contract);
  }
  return contracts;
}

export function rememberActiveProject(artifactDirectoryPath, projectRoot) {
  if (!artifactDirectoryPath || !projectRoot) return;
  try {
    const statePath = path.join(artifactDirectoryPath, 'scratch', '.noematic_studio_active_project.json');
    writeJsonAtomic(statePath, {
      projectRoot: path.resolve(projectRoot),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // best-effort
  }
}

export function inspectTranscriptHead(transcriptPath, { maxBytes = 32768, maxLines = 32 } = {}) {
  const empty = { exists: false, lineCount: 0, sawUserInput: false, sawAgentMessage: false };
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return empty;
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead <= 0) return { ...empty, exists: true };
    const head = buf.toString('utf8', 0, bytesRead);
    const lines = head.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(0, maxLines);
    let sawUserInput = false;
    let sawAgentMessage = false;
    for (const line of lines) {
      if (/"type"\s*:\s*"USER_INPUT"|"source"\s*:\s*"USER_EXPLICIT"/.test(line)) {
        sawUserInput = true;
      }
      if (line.includes('[Message] timestamp=') && line.includes('sender=')) {
        sawAgentMessage = true;
      }
    }
    return { exists: true, lineCount: lines.length, sawUserInput, sawAgentMessage };
  } catch {
    return empty;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function isMainSessionForInjection(payload) {
  const transcriptPath = payload?.transcriptPath || payload?.transcript_path || '';
  const head = inspectTranscriptHead(transcriptPath);
  if (head.sawUserInput) return true;
  if (head.sawAgentMessage) return false;
  if (head.exists && head.lineCount > 0) return false;
  return typeof payload?.lastUserInput === 'string' && payload.lastUserInput.trim().length > 0;
}

export function isSubagentForExemption(payload) {
  const transcriptPath = payload?.transcriptPath || payload?.transcript_path || '';
  const head = inspectTranscriptHead(transcriptPath);
  if (head.sawUserInput) return false;
  return head.sawAgentMessage;
}

export function isSubagentTranscript(transcriptPath) {
  const head = inspectTranscriptHead(transcriptPath);
  return head.sawAgentMessage && !head.sawUserInput;
}

export function readFileTailUtf8(filePath, maxBytes = 262144) {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return { text: fs.readFileSync(filePath, 'utf8'), isPartial: false };
  }
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
    let text = buf.toString('utf8', 0, bytesRead);
    const nl = text.indexOf('\n');
    if (nl >= 0) text = text.slice(nl + 1);
    return { text, isPartial: true };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function getLatestUserStepIndex(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return 0;
  const scanLines = (text) => {
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || !line.includes('"USER_INPUT"')) continue;
      try {
        const obj = JSON.parse(line.replace(/^\uFEFF/, ''));
        if (obj.type === 'USER_INPUT') {
          return Number.isFinite(obj.step_index) ? obj.step_index : i;
        }
      } catch {
        // ignore malformed line
      }
    }
    return -1;
  };
  try {
    const tail = readFileTailUtf8(transcriptPath, 262144);
    const hit = scanLines(tail.text);
    if (hit >= 0 || !tail.isPartial) return hit >= 0 ? hit : 0;
    const fullHit = scanLines(fs.readFileSync(transcriptPath, 'utf8'));
    return fullHit >= 0 ? fullHit : 0;
  } catch {
    // ignore
  }
  return 0;
}

export function validateContractObject(raw) {
  const errors = [];
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(raw)) {
    return { valid: false, errors: ['contract.json 必须是 JSON 对象'] };
  }
  if (raw.lanes !== undefined && !isObject(raw.lanes)) errors.push('lanes 必须是对象');
  if (raw.lanes?.enabled !== undefined && typeof raw.lanes.enabled !== 'boolean') errors.push('lanes.enabled 必须是布尔值');
  if (raw.git !== undefined && !isObject(raw.git)) errors.push('git 必须是对象');
  for (const key of ['allowPush', 'blockDestructiveReset']) {
    if (raw.git?.[key] !== undefined && typeof raw.git[key] !== 'boolean') errors.push(`git.${key} 必须是布尔值`);
  }
  if (raw.lanes?.greenMaxFiles !== undefined && (!Number.isInteger(Number(raw.lanes.greenMaxFiles)) || Number(raw.lanes.greenMaxFiles) < 1)) {
    errors.push('lanes.greenMaxFiles 必须是 >= 1 的整数');
  }
  for (const modeKey of ['onProtectedPath', 'onExceedGreenMaxFiles']) {
    const val = raw.lanes?.[modeKey];
    if (val !== undefined && !['deny', 'ask', 'force_ask', 'allow'].includes(val)) {
      errors.push(`lanes.${modeKey} 只能是 deny | ask | force_ask | allow`);
    }
  }
  for (const arrKey of ['protectedPaths', 'ignorePaths']) {
    const arr = raw.lanes?.[arrKey];
    if (arr !== undefined && (!Array.isArray(arr) || arr.some((x) => typeof x !== 'string' || !x.trim()))) {
      errors.push(`lanes.${arrKey} 必须是非空字符串数组`);
    }
  }
  if (raw.boundaries !== undefined && (!raw.boundaries || typeof raw.boundaries !== 'object' || Array.isArray(raw.boundaries))) {
    errors.push('boundaries 必须是对象');
  } else if (
    raw.boundaries?.forbiddenWriteRoots !== undefined &&
    (!Array.isArray(raw.boundaries.forbiddenWriteRoots) ||
      raw.boundaries.forbiddenWriteRoots.some((x) => typeof x !== 'string' || !x.trim()))
  ) {
    errors.push('boundaries.forbiddenWriteRoots 必须是非空字符串数组');
  }
  if (raw.manager !== undefined && !isObject(raw.manager)) {
    errors.push('manager 必须是对象');
  } else if (raw.manager) {
    if (raw.manager.adversarialReview !== undefined) {
      const ar = raw.manager.adversarialReview;
      if (!isObject(ar)) {
        errors.push('manager.adversarialReview 必须是对象');
      } else {
        if (
          ar.maxReworkRounds !== undefined &&
          (typeof ar.maxReworkRounds !== 'number' || !Number.isInteger(ar.maxReworkRounds) || ar.maxReworkRounds < 0)
        ) {
          errors.push('manager.adversarialReview.maxReworkRounds 必须是 >= 0 的整数');
        }
        if (
          ar.passCriteria !== undefined &&
          !['no_p1_blockers', 'no_p0_blockers', 'zero_findings'].includes(ar.passCriteria)
        ) {
          errors.push('manager.adversarialReview.passCriteria 只能是 no_p1_blockers | no_p0_blockers | zero_findings');
        }
        if (ar.onExceedMaxReworkRounds !== undefined && !['stop_and_report_user'].includes(ar.onExceedMaxReworkRounds)) {
          errors.push('manager.adversarialReview.onExceedMaxReworkRounds 只能是 stop_and_report_user');
        }
        if (
          ar.p2Policy !== undefined &&
          !['record_in_handoff_and_defer', 'fix_in_round', 'ignore'].includes(ar.p2Policy)
        ) {
          errors.push('manager.adversarialReview.p2Policy 只能是 record_in_handoff_and_defer | fix_in_round | ignore');
        }
      }
    }
    if (raw.manager.delegationFallback !== undefined) {
      const df = raw.manager.delegationFallback;
      if (!isObject(df)) {
        errors.push('manager.delegationFallback 必须是对象');
      } else {
        for (const key of ['allowManagerDecision', 'mustNotifyUser', 'preserveAuditIndependence']) {
          if (df[key] !== undefined && typeof df[key] !== 'boolean') {
            errors.push(`manager.delegationFallback.${key} 必须是布尔值`);
          }
        }
      }
    }
  }
  if (raw.roles !== undefined && !isObject(raw.roles)) {
    errors.push('roles 必须是对象');
  } else if (raw.roles) {
    for (const [roleName, spec] of Object.entries(raw.roles)) {
      if (!isObject(spec)) {
        errors.push(`roles.${roleName} 必须是对象`);
        continue;
      }
      if (spec.mode !== undefined && !['external_cli', 'mcp_cli', 'host', 'subagent'].includes(spec.mode)) {
        errors.push(`roles.${roleName}.mode 只能是 external_cli | mcp_cli | host | subagent`);
      }
      if (spec.hostModel !== undefined && !['inherit', 'flash_lite', 'flash', 'pro'].includes(spec.hostModel)) {
        errors.push(`roles.${roleName}.hostModel 只能是 inherit | flash_lite | flash | pro`);
      }
      if (spec.mode === 'external_cli') {
        if (!['claude', 'codex'].includes(spec.cli)) {
          errors.push(`roles.${roleName}.cli 必须是 claude 或 codex`);
        }
        if (typeof spec.model !== 'string' || !spec.model.trim()) {
          errors.push(`roles.${roleName}.model 不能为空`);
        }
      } else if (spec.mode === 'mcp_cli') {
        if (typeof spec.command !== 'string' || !spec.command.trim()) {
          errors.push(`roles.${roleName}.command 不能为空`);
        }
        if (typeof spec.model !== 'string' || !spec.model.trim()) {
          errors.push(`roles.${roleName}.model 不能为空`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

function runCli(args) {
  const [cmd, projectDir] = args;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    process.stdout.write(
      [
        '用法: node scripts/contract.mjs <init|show|validate> "<项目目录>"',
        '  init     在 <项目目录>/.agents/noematic-studio/contract.json 初始化默认契约（不覆盖已有文件）',
        '  show     显示已解析的项目契约',
        '  validate 校验项目契约格式',
      ].join('\n') + '\n',
    );
    return;
  }
  const root = path.resolve(projectDir || process.cwd());
  const target = resolveContractPath(root);
  if (cmd === 'init') {
    if (fs.existsSync(target)) {
      process.stdout.write(`${JSON.stringify({ ok: true, existed: true, contractPath: target }, null, 2)}\n`);
      return;
    }
    const created = {
      ...structuredClone(DEFAULT_CONTRACT),
      project: path.basename(root),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(target, created);
    process.stdout.write(`${JSON.stringify({ ok: true, existed: false, contractPath: target }, null, 2)}\n`);
    return;
  }
  if (cmd === 'show') {
    const contract = loadProjectContract(root);
    process.stdout.write(`${JSON.stringify(contract || { exists: false, contractPath: target }, null, 2)}\n`);
    return;
  }
  if (cmd === 'validate') {
    const { exists, valid, errors, contractPath } = inspectProjectContract(root);
    process.stdout.write(`${JSON.stringify({ valid: valid === true, errors: exists ? errors : ['未找到契约文件'], contractPath }, null, 2)}\n`);
    if (!valid) process.exitCode = 1;
    return;
  }
  throw new Error(`未知命令: ${cmd}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
