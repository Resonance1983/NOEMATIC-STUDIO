import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const retryableRenameErrors = new Set(['EPERM', 'EBUSY', 'EACCES']);

export const STUDIO_DIR_REL = '.agents/noematic-studio';
export const CONTRACT_REL_PATH = `${STUDIO_DIR_REL}/contract.json`;
export const PENDING_VERIFY_REL = `${STUDIO_DIR_REL}/pending-verifications.json`;

export const pluginRoot = () => path.resolve(scriptDir, '..');
export const homeDir = () => process.env.NOEMATIC_HOME_DIR || os.homedir();

export function globalDir(h = homeDir()) {
  return process.env.NOEMATIC_GLOBAL_DIR || (fs.existsSync(path.join(scriptDir, 'guard-policy.json'))
    ? scriptDir : path.join(h, '.agents', 'global'));
}

export const guardConfigPath = (g = globalDir()) => path.join(g, 'guard-config.json');
export const globalPolicyPath = (g = globalDir()) => path.join(g, 'guard-policy.json');

export function resolveProjectStudioDir(projectRoot) {
  return { dir: path.join(path.resolve(projectRoot), STUDIO_DIR_REL), rel: STUDIO_DIR_REL };
}

export function resolveContractPath(projectRoot) {
  return path.join(path.resolve(projectRoot), CONTRACT_REL_PATH);
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function writeTextAtomic(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' });
    for (let retries = 0; ; retries++) {
      try {
        fs.renameSync(tmp, filePath);
        return;
      } catch (error) {
        if (retries === 5 || !retryableRenameErrors.has(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (retries + 1));
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function writeJsonAtomic(filePath, data) {
  writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const unsafeConfigKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function mergeConfig(base, override) {
  const result = {};
  for (const source of [base, override]) {
    if (!isObject(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (unsafeConfigKeys.has(key)) continue;
      if (isObject(value)) {
        result[key] = mergeConfig(result[key], value);
      } else if (!isObject(result[key])) {
        result[key] = value;
      }
    }
  }
  return result;
}

export function loadGuardConfig({ globalDir: g = globalDir() } = {}) {
  const defaults = readJsonSafe(path.join(pluginRoot(), 'defaults', 'guard-config.default.json'), {});
  return mergeConfig(defaults, readJsonSafe(guardConfigPath(g), {}));
}

export function resolveThresholds(cfg) {
  const { preset, presets = {}, custom } = cfg?.contextBudget ?? {};
  if (preset === 'custom' && Number.isFinite(custom?.softWarnTokens) && Number.isFinite(custom?.hardWarnTokens) &&
      custom.softWarnTokens > 0 && custom.hardWarnTokens >= custom.softWarnTokens) {
    return { presetName: 'custom', soft: Math.round(custom.softWarnTokens), hard: Math.round(custom.hardWarnTokens) };
  }
  const key = presets?.[preset] ? preset : 'B';
  const entry = presets?.[key];
  const soft = Number(entry?.softWarnTokens);
  const hard = Number(entry?.hardWarnTokens);
  if (Number.isFinite(soft) && Number.isFinite(hard) && soft > 0 && hard >= soft) {
    return { presetName: key, soft: Math.round(soft), hard: Math.round(hard) };
  }
  return { presetName: 'B', soft: 150000, hard: 220000 };
}

export function resolveInboxDir(projectRoot, relOrAbs) {
  if (!projectRoot || typeof relOrAbs !== 'string' || !relOrAbs.trim() || relOrAbs.includes('\0')) return null;
  if (path.isAbsolute(relOrAbs)) return path.resolve(relOrAbs);
  const inbox = path.resolve(projectRoot, relOrAbs);
  return isSameOrInside(inbox, projectRoot) ? inbox : null;
}

export function direct(metaUrl) {
  return Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(metaUrl));
}

export function arg(name, argv = process.argv) {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

export function readStdinText() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function readStdinJson() {
  try {
    return JSON.parse(readStdinText().trim()) ?? {};
  } catch {
    return {};
  }
}

export function emitJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

export function normalizePosix(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function resolveRealOrAncestor(p) {
  const absolute = path.resolve(String(p));
  const pending = [];
  for (let current = absolute; ; current = path.dirname(current)) {
    try {
      return path.join(fs.realpathSync.native(current), ...pending.reverse());
    } catch {
      if (current === path.dirname(current)) return absolute;
      pending.push(path.basename(current));
    }
  }
}

export function normalizeComparePath(p) {
  if (!p) return '';
  const resolved = normalizePosix(resolveRealOrAncestor(p))
    .replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '');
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
  const parts = norm.match(/\*\*\/|\*\*|[\s\S]/g) || [];
  const regex = parts.map((part) => {
    if (part === '**/') return '(?:.*/)?';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    if (part === '?') return '[^/]';
    return part.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${regex}$`, process.platform === 'win32' ? 'i' : '');
}

export function matchAnyGlob(relPath, patterns = []) {
  if (!relPath || !Array.isArray(patterns)) return null;
  const norm = normalizePosix(relPath).replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  for (const pat of patterns) {
    if (typeof pat !== 'string' || !pat) continue;
    const normPat = normalizePosix(pat);
    const re = globToRegExp(normPat);
    if (re.test(norm) || (!normPat.includes('/') && re.test(base))) return pat;
  }
  return null;
}

export function sanitizeInline(text, maxLen = 160) {
  const cleaned = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen <= 0) return '';
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export function runGit(cwd, args, { timeout = 4000 } = {}) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd, encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export function extractPathsFromText(text) {
  if (typeof text !== 'string') return [];
  const paths = new Set();
  const win = /[A-Za-z]:[\\/][^\s"'`<>|*?()[\]{},;，；。]+/g;
  const posix = /(?:^|[\s"'`(])(\/(?:Users|home|workspace|opt|srv|var|mnt|Volumes)\/[^\s"'`<>|*?()[\]{},;]+)/g;
  for (const re of [win, posix]) {
    for (const match of text.matchAll(re)) paths.add((match[1] || match[0]).replace(/[.,;:!?)'"`]+$/, ''));
  }
  return [...paths];
}

export function hasCodegraphIndex(projectRoot) {
  if (!projectRoot) return false;
  try {
    const stat = fs.statSync(path.join(projectRoot, '.codegraph', 'codegraph.db'));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export function findAgyBin({ homeDir: h = homeDir(), env = process.env } = {}) {
  const windows = process.platform === 'win32';
  const program = windows ? 'agy.exe' : 'agy';
  const directories = (env.PATH ?? env.Path ?? '').split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  directories.push(path.join(h, '.local', 'bin'));
  if (windows) {
    const isolatedHome = process.env.NOEMATIC_HOME_DIR || env.NOEMATIC_HOME_DIR;
    const local = (!isolatedHome && env.LOCALAPPDATA) || path.join(h, 'AppData', 'Local');
    const roaming = (!isolatedHome && env.APPDATA) || path.join(h, 'AppData', 'Roaming');
    directories.push(path.join(local, 'agy', 'bin'), path.join(roaming, 'agy', 'bin'));
    for (const root of [path.join(local, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
      directories.push(path.join(root, 'Antigravity', 'bin'), path.join(root, 'Antigravity', 'resources', 'app', 'bin'));
    }
  } else {
    directories.push('/usr/local/bin', '/usr/bin', '/opt/antigravity/bin', path.join(h, '.antigravity', 'bin'));
    if (process.platform === 'darwin') {
      directories.push('/opt/homebrew/bin');
      for (const apps of ['/Applications', path.join(h, 'Applications')]) {
        directories.push(path.join(apps, 'Antigravity.app', 'Contents', 'Resources', 'app', 'bin'));
      }
    }
  }
  for (const directory of directories) {
    const candidate = path.resolve(directory, program);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, windows ? fs.constants.F_OK : fs.constants.X_OK);
      return candidate;
    } catch {
      // Try the next location.
    }
  }
  return null;
}

export function defaultPitfalls(platform = process.platform, lang = 'zh') {
  const { items = [] } = readJsonSafe(path.join(pluginRoot(), 'defaults', 'global-pitfalls.default.json')) ?? {};
  const english = lang === 'en';
  const heading = english ? '## Global Environment & CLI Pitfalls' : '## 全局环境与 CLI 避坑铁律';
  const bullets = items.filter(({ platforms }) => platforms.includes('common') || platforms.includes(platform))
    .map((item) => english ? `- **${item.title_en}**: ${item.detail_en}` : `- **${item.title}**：${item.detail}`);
  return `${[heading, ...bullets].join('\n')}\n`;
}

export function ensurePitfalls({ globalDir: g = globalDir(), platform = process.platform, lang } = {}) {
  const file = path.join(g, 'GLOBAL_PITFALLS.md');
  if (!fs.existsSync(file)) {
    const configured = loadGuardConfig({ globalDir: g }).advisor?.display?.language;
    const locale = [lang, process.env.NOEMATIC_LANG, configured].find((value) => /^(zh|en)(?:[-_]\w+)*$/i.test(value));
    writeTextAtomic(file, `<!-- NOEMATIC-GLOBAL-PITFALLS:START -->\n${defaultPitfalls(platform, locale?.slice(0, 2).toLowerCase())}<!-- NOEMATIC-GLOBAL-PITFALLS:END -->\n`);
  }
  return file;
}

export function readFileTailUtf8(filePath, maxBytes = 524288) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start + (start > 0 ? 1 : 0));
    let length = 0;
    while (length < buffer.length) {
      const position = (start > 0 ? start - 1 : start) + length;
      const read = fs.readSync(fd, buffer, length, buffer.length - length, position);
      if (!read) break;
      length += read;
    }
    const lineBreak = start > 0 ? buffer.subarray(0, length).indexOf(10) : -1;
    const offset = start === 0 ? 0 : lineBreak === -1 ? length : lineBreak + 1;
    return { text: buffer.toString('utf8', offset, length), isPartial: start > 0 };
  } finally {
    fs.closeSync(fd);
  }
}

export function inspectTranscriptHead(transcriptPath, { maxLines = 32, maxScanBytes = 2 * 1024 * 1024 } = {}) {
  const result = { exists: false, lineCount: 0, sawUserInput: false, sawAgentMessage: false };
  if (!transcriptPath) return result;
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const size = fs.fstatSync(fd).size;
    const limit = Math.min(size, maxScanBytes);
    const buffer = Buffer.alloc(64 * 1024);
    const decoder = new StringDecoder('utf8');
    result.exists = true;
    const done = () => result.lineCount >= maxLines || (result.sawUserInput && result.sawAgentMessage);
    const scanLine = (line) => {
      if (!line.trim()) return;
      result.lineCount++;
      result.sawUserInput ||= /"type"\s*:\s*"USER_INPUT"|"source"\s*:\s*"USER_EXPLICIT"/.test(line);
      result.sawAgentMessage ||= line.includes('[Message] timestamp=') && line.includes('sender=');
    };
    let pending = '';
    let position = 0;
    while (position < limit && !done()) {
      const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, limit - position), position);
      if (!read) break;
      position += read;
      const lines = (pending + decoder.write(buffer.subarray(0, read))).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        scanLine(line);
        if (done()) break;
      }
    }
    if (!done() && position === size) scanLine(pending + decoder.end());
    return result;
  } catch {
    return { exists: false, lineCount: 0, sawUserInput: false, sawAgentMessage: false };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function isMainSessionForInjection(payload) {
  const head = inspectTranscriptHead(payload?.transcriptPath || payload?.transcript_path);
  if (head.sawUserInput) return true;
  if (head.sawAgentMessage || head.lineCount > 0) return false;
  return typeof payload?.lastUserInput === 'string' && Boolean(payload.lastUserInput.trim());
}

export function isSubagentForExemption(payload) {
  const head = inspectTranscriptHead(payload?.transcriptPath || payload?.transcript_path);
  return head.sawAgentMessage && !head.sawUserInput;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function gateAnswer(ans, options, marker) {
  if (!ans) return { confirmed: false, reason: 'empty_answer' };
  if (ans.includes(marker)) return { confirmed: true, reason: 'confirmed_option' };
  const stripPrefix = (value) => value.trim().replace(/^\(Recommended\)\s*/i, '').trim();
  const declined = options.some((option) => !option.includes(marker) && stripPrefix(option) === stripPrefix(ans));
  return declined ? { confirmed: false, reason: 'declined_option' } : { confirmed: true, reason: 'custom_reply' };
}

export function inspectPreWorkGate(transcriptPath, { marker = '▶' } = {}) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return { available: false, confirmed: true, reason: 'no_transcript', userStep: 0 };
  }
  let records;
  try {
    const { text, isPartial } = readFileTailUtf8(transcriptPath);
    const parseRecords = (input) => input.split('\n').map((line) => parseJson(line.replace(/^\uFEFF/, '')));
    records = parseRecords(text);
    if (isPartial && !records.some((record) => record?.type === 'USER_INPUT')) {
      records = parseRecords(fs.readFileSync(transcriptPath, 'utf8'));
    }
  } catch {
    return { available: true, confirmed: false, reason: 'missing_prework_question', userStep: 0 };
  }
  const userIndex = records.findLastIndex((record) => record?.type === 'USER_INPUT');
  if (userIndex < 0) return { available: true, confirmed: false, reason: 'missing_prework_question', userStep: 0 };
  const step = (record, index) => Number.isFinite(record.step_index) ? record.step_index : index;
  const userStep = step(records[userIndex], userIndex);
  const unconfirmed = { available: true, confirmed: false, reason: 'missing_prework_question', userStep };
  let latest = unconfirmed;
  let pending;
  for (let index = userIndex + 1; index < records.length; index++) {
    const record = records[index];
    if (!record) continue;
    const calls = record.type === 'PLANNER_RESPONSE' && Array.isArray(record.tool_calls)
      ? record.tool_calls.filter((call) => call?.name === 'ask_question') : [];
    if (calls.length) {
      // Answer numbering restarts for each card, including clarification cards.
      pending = null;
      if (calls.length !== 1) continue;
      const raw = calls[0].args?.questions;
      const questions = typeof raw === 'string' ? parseJson(raw) : raw;
      if (!Array.isArray(questions)) continue;
      const marked = new Map();
      questions.forEach((question, i) => {
        const options = Array.isArray(question?.options) ? question.options.map((option) => String(option || '')) : [];
        if (String(question?.question || '').includes(marker) || options.some((option) => option.includes(marker))) {
          marked.set(i + 1, options);
        }
      });
      if (marked.size) {
        latest = unconfirmed;
        pending = { askStep: step(record, index), marked };
      }
      continue;
    }
    if (!pending || record.type !== 'GENERIC' || record.status !== 'DONE' || step(record, index) <= pending.askStep ||
        typeof record.content !== 'string') continue;
    const results = new Map();
    for (const answer of record.content.matchAll(/(?:^|\r?\n)A(\d+):([\s\S]*?)(?=\r?\nA\d+:|$)/g)) {
      const qi = Number(answer[1]);
      if (pending.marked.has(qi)) results.set(qi, gateAnswer(answer[2].trim(), pending.marked.get(qi), marker));
    }
    if (!results.size) continue;
    const outcomes = [...results.values()];
    const result = outcomes.find((outcome) => !outcome.confirmed) ||
      (results.size === pending.marked.size ? outcomes.at(-1) : null);
    if (result) {
      latest = { available: true, ...result, userStep, askStep: pending.askStep };
      pending = null;
    }
  }
  return latest;
}
