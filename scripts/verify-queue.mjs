#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  PENDING_VERIFY_REL, arg, direct, isSameOrInside, normalizePosix, readJsonSafe,
  resolveProjectStudioDir, runGit, sanitizeInline, writeJsonAtomic,
} from './core.mjs';
import { resolveLang, t } from './i18n.mjs';

export { PENDING_VERIFY_REL };
function resolveGitExcludeFile(projectRoot) {
  const dotGit = path.join(projectRoot, '.git');
  if (!fs.existsSync(dotGit)) return null;
  let gitDir = '';
  try {
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) {
      gitDir = dotGit;
    } else if (st.isFile()) {
      const content = fs.readFileSync(dotGit, 'utf8');
      const m = content.match(/^\s*gitdir:\s*(.+)$/im);
      if (!m) return null;
      gitDir = path.resolve(projectRoot, m[1].trim());
      const commondirFile = path.join(gitDir, 'commondir');
      if (fs.existsSync(commondirFile)) {
        const commonRel = fs.readFileSync(commondirFile, 'utf8').trim();
        if (commonRel) gitDir = path.resolve(gitDir, commonRel);
      }
    }
    if (!gitDir || !fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return null;
    if (!fs.existsSync(path.join(gitDir, 'HEAD'))) return null;
    const excludeFile = path.join(gitDir, 'info', 'exclude');
    fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
    return excludeFile;
  } catch {
    return null;
  }
}

export function ensureGitExcludeEntries(projectRoot, entries) {
  if (!projectRoot || !fs.existsSync(projectRoot)) return false;
  try {
    const excludeFile = resolveGitExcludeFile(projectRoot);
    if (!excludeFile) return false;
    const current = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
    const existing = new Set(current.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    const toAdd = [];
    for (const raw of entries) {
      if (!raw || path.isAbsolute(raw)) continue;
      const trimmed = raw.trim().replace(/\\/g, '/');
      if (!trimmed || trimmed.split('/').includes('..')) continue;
      const withoutSlash = trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
      if (!existing.has(trimmed) && !existing.has(withoutSlash)) {
        toAdd.push(trimmed);
        existing.add(trimmed);
      }
    }
    if (toAdd.length === 0) return true;
    const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
    const header = existing.has('# Noematic Studio local runtime files') ? '' : '# Noematic Studio local runtime files\n';
    fs.appendFileSync(excludeFile, `${prefix}${header}${toAdd.join('\n')}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

export const PENDING_VERIFY_MARKER = '[Noematic Studio Pending Verifications]';

export function resolveVerifyQueuePath(projectRoot) {
  const absRoot = path.resolve(projectRoot);
  return path.join(resolveProjectStudioDir(absRoot).dir, path.posix.basename(PENDING_VERIFY_REL));
}

function normalizeFiles(projectRoot, files) {
  const absRoot = path.resolve(projectRoot);
  const rawList = Array.isArray(files)
    ? files
    : typeof files === 'string'
      ? files.split(',')
      : [];
  const seen = new Set();
  const result = [];
  for (const raw of rawList) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    let normalized;
    if (path.isAbsolute(trimmed)) {
      const resolved = path.resolve(trimmed);
      normalized = isSameOrInside(resolved, absRoot)
        ? normalizePosix(path.relative(absRoot, resolved))
        : normalizePosix(resolved);
    } else {
      normalized = normalizePosix(trimmed).replace(/^\.\/+/, '');
    }
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

export function readPendingVerifications(projectRoot) {
  const filePath = resolveVerifyQueuePath(projectRoot);
  const raw = readJsonSafe(filePath, null);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
    return { path: filePath, items: [] };
  }
  const items = raw.items
    .filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof entry.id === 'string' &&
        entry.id.trim().length > 0 &&
        typeof entry.summary === 'string' &&
        entry.summary.trim().length > 0,
    )
    .map((entry) => ({
      id: entry.id.trim(),
      summary: entry.summary.trim(),
      files: Array.isArray(entry.files) ? entry.files.map((f) => String(f || '').trim()).filter(Boolean) : [],
      riskNote: typeof entry.riskNote === 'string' ? entry.riskNote.trim() : '',
      selfCheck: typeof entry.selfCheck === 'string' ? entry.selfCheck.trim() : '',
      rev: typeof entry.rev === 'string' && entry.rev.trim() ? entry.rev.trim() : 'working-tree',
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : '',
    }));
  return { path: filePath, items };
}

function nextPendingId(items) {
  let maxNum = 0;
  for (const item of items) {
    const m = String(item?.id || '').match(/^pv-(\d+)$/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `pv-${String(maxNum + 1).padStart(3, '0')}`;
}

export function addPendingVerification(
  projectRoot,
  { summary, files = [], riskNote = '', selfCheck = '', rev = '' } = {},
  lang = resolveLang(),
) {
  const cleanSummary = String(summary || '').trim();
  if (!cleanSummary) throw new Error(t('verifyQueue.summaryRequired', {}, lang));
  const absRoot = path.resolve(projectRoot);
  const { path: filePath, items } = readPendingVerifications(absRoot);
  const now = new Date().toISOString();
  const item = {
    id: nextPendingId(items),
    summary: cleanSummary,
    files: normalizeFiles(absRoot, files),
    riskNote: String(riskNote || '').trim(),
    selfCheck: String(selfCheck || '').trim(),
    rev: String(rev || '').trim() || runGit(absRoot, ['rev-parse', '--short', 'HEAD']) || 'working-tree',
    createdAt: now,
  };
  const nextItems = [...items, item];
  ensureGitExcludeEntries(absRoot, [PENDING_VERIFY_REL]);
  writeJsonAtomic(filePath, {
    schemaVersion: 1,
    updatedAt: now,
    items: nextItems,
  });
  return { ok: true, item, count: nextItems.length, path: filePath };
}

export function resolvePendingVerifications(projectRoot, { ids = [], all = false } = {}) {
  const absRoot = path.resolve(projectRoot);
  const { path: filePath, items } = readPendingVerifications(absRoot);
  const rawIds = Array.isArray(ids)
    ? ids
    : typeof ids === 'string'
      ? ids.split(',')
      : [];
  const cleanedIds = [];
  const targetSet = new Set();
  for (const raw of rawIds) {
    const trimmed = String(raw || '').trim();
    const low = trimmed.toLowerCase();
    if (!low || targetSet.has(low)) continue;
    targetSet.add(low);
    cleanedIds.push(trimmed);
  }
  const resolvedIds = [];
  const resolvedLower = new Set();
  const remaining = [];
  for (const item of items) {
    const lowId = item.id.toLowerCase();
    if (all === true || targetSet.has(lowId)) {
      resolvedIds.push(item.id);
      resolvedLower.add(lowId);
    } else {
      remaining.push(item);
    }
  }
  const notFoundIds = all === true ? [] : cleanedIds.filter((id) => !resolvedLower.has(id.toLowerCase()));
  if (resolvedIds.length > 0) {
    ensureGitExcludeEntries(absRoot, [PENDING_VERIFY_REL]);
    writeJsonAtomic(filePath, {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      items: remaining,
    });
  }
  return { ok: true, resolvedIds, notFoundIds, remainingCount: remaining.length, path: filePath };
}

export function clearPendingVerifications(projectRoot) {
  return resolvePendingVerifications(projectRoot, { all: true });
}

const MAX_INLINE_FIELD_CHARS = 240;
const MAX_LISTED_FILES = 20;

export function buildPiggybackAuditBlock(projectRoot, { lang = resolveLang() } = {}) {
  if (!projectRoot) return '';
  const absRoot = path.resolve(projectRoot);
  const { items } = readPendingVerifications(absRoot);
  if (items.length === 0) return '';
  const lines = [t('verifyQueue.auditHeader', { marker: PENDING_VERIFY_MARKER, count: items.length }, lang)];
  for (const item of items) {
    const safeId = sanitizeInline(item.id, 64);
    const safeSummary = sanitizeInline(item.summary, MAX_INLINE_FIELD_CHARS);
    const safeRisk = sanitizeInline(item.riskNote, MAX_INLINE_FIELD_CHARS);
    const safeSelfCheck = sanitizeInline(item.selfCheck, MAX_INLINE_FIELD_CHARS);
    const safeRev = sanitizeInline(item.rev || 'working-tree', 64) || 'working-tree';
    const cleanFiles = item.files.map((f) => sanitizeInline(f, 160)).filter(Boolean);
    const meta = [];
    if (cleanFiles.length > 0) {
      const shownFiles = cleanFiles.slice(0, MAX_LISTED_FILES);
      const overflow = cleanFiles.length - shownFiles.length;
      const filesText = overflow > 0 ? t('verifyQueue.filesOverflow', { files: shownFiles.join(', '), overflow }, lang) : shownFiles.join(', ');
      meta.push(t('verifyQueue.files', { files: filesText }, lang));
    }
    if (safeRisk) meta.push(t('verifyQueue.risk', { risk: safeRisk }, lang));
    if (safeSelfCheck) meta.push(t('verifyQueue.selfCheck', { selfCheck: safeSelfCheck }, lang));
    meta.push(`rev: ${safeRev}`);
    lines.push(`- [${safeId}] ${safeSummary} (${meta.join(' | ')})`);
  }
  lines.push(t('verifyQueue.auditInstructions', {}, lang));
  return lines.join('\n');
}

function printHelp(lang) {
  process.stdout.write(`${t('verifyQueue.help', {}, lang)}\n`);
}

function runCli(argv) {
  const cmd = argv[0];
  const langArg = arg('--lang');
  const lang = resolveLang(langArg ? { language: langArg } : {});
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp(lang);
    if (!cmd) process.exitCode = 1;
    return;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp(lang);
    return;
  }
  const rawDir = argv[1] && !argv[1].startsWith('-') ? argv[1] : process.cwd();
  const projectDir = path.resolve(rawDir);

  if (cmd === 'add') {
    const fromFile = arg('--from-file');
    let payload = {};
    if (fromFile) {
      const absFile = path.resolve(fromFile);
      if (!fs.existsSync(absFile)) throw new Error(t('verifyQueue.sourceMissing', { file: absFile }, lang));
      const parsed = readJsonSafe(absFile);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(t('verifyQueue.sourceObject', {}, lang));
      }
      payload = parsed;
    }
    const summary = arg('--summary') ?? payload.summary ?? '';
    const files = arg('--files') ?? payload.files ?? [];
    const riskNote = arg('--risk') ?? arg('--risk-note') ?? payload.riskNote ?? payload.risk ?? '';
    const selfCheck = arg('--self-check') ?? payload.selfCheck ?? payload.self_check ?? '';
    const rev = arg('--rev') ?? payload.rev ?? '';
    const res = addPendingVerification(projectDir, { summary, files, riskNote, selfCheck, rev }, lang);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (cmd === 'list') {
    const { path: filePath, items } = readPendingVerifications(projectDir);
    if (argv.includes('--json')) {
      process.stdout.write(`${JSON.stringify({ path: filePath, count: items.length, items }, null, 2)}\n`);
      return;
    }
    if (items.length === 0) {
      process.stdout.write(`${t('verifyQueue.empty', {}, lang)}\n`);
      return;
    }
    const header = t('verifyQueue.listHeader', { count: items.length, path: filePath }, lang);
    const rows = items.map((item) => {
      const parts = [
        item.files.length > 0 ? item.files.join(', ') : '',
        item.riskNote ? t('verifyQueue.risk', { risk: item.riskNote }, lang) : '',
        `rev: ${item.rev}`,
      ].filter(Boolean);
      return `- [${item.id}] ${item.summary} (${parts.join(' | ')})`;
    });
    process.stdout.write(`${[header, ...rows].join('\n')}\n`);
    return;
  }

  if (cmd === 'resolve') {
    const all = argv.includes('--all');
    const ids = arg('--ids') || '';
    if (!all && !ids.trim()) throw new Error(t('verifyQueue.resolveIdsRequired', {}, lang));
    const res = resolvePendingVerifications(projectDir, { ids, all });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (cmd === 'clear') {
    const res = clearPendingVerifications(projectDir);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (cmd === 'prompt') {
    const block = buildPiggybackAuditBlock(projectDir, { lang });
    if (block) process.stdout.write(`${block}\n`);
    return;
  }

  throw new Error(t('preferences.unknownCommand', { cmd }, lang));
}

if (direct(import.meta.url)) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
