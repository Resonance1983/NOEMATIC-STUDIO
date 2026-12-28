#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  isSameOrInside,
  normalizePosix,
  readJsonSafe,
  resolveProjectStudioDir,
  writeJsonAtomic,
} from './contract.mjs';
import { ensureGitExcludeEntries } from './handoff.mjs';
import { resolveLang } from './i18n.mjs';
import { arg, direct } from './runtime-config.mjs';

export const PENDING_VERIFY_REL = '.agents/noematic-studio/pending-verifications.json';
export const PENDING_VERIFY_MARKER = '[Noematic Studio Pending Verifications]';

export function resolveVerifyQueuePath(projectRoot) {
  const absRoot = path.resolve(projectRoot);
  return path.join(resolveProjectStudioDir(absRoot).dir, 'pending-verifications.json');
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

function bestEffortRev(projectRoot) {
  try {
    const out = execFileSync('git', ['--no-optional-locks', 'rev-parse', '--short', 'HEAD'], {
      cwd: path.resolve(projectRoot),
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || 'working-tree';
  } catch {
    return 'working-tree';
  }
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
) {
  const lang = resolveLang();
  const cleanSummary = String(summary || '').trim();
  if (!cleanSummary) {
    throw new Error(
      lang === 'zh'
        ? '添加待顺带核查项必须提供非空的 summary（--summary）'
        : 'summary is required (--summary) to add a pending verification item',
    );
  }
  const absRoot = path.resolve(projectRoot);
  const { path: filePath, items } = readPendingVerifications(absRoot);
  const now = new Date().toISOString();
  const item = {
    id: nextPendingId(items),
    summary: cleanSummary,
    files: normalizeFiles(absRoot, files),
    riskNote: String(riskNote || '').trim(),
    selfCheck: String(selfCheck || '').trim(),
    rev: String(rev || '').trim() || bestEffortRev(absRoot),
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

export function buildPiggybackAuditBlock(projectRoot, { lang = resolveLang() } = {}) {
  if (!projectRoot) return '';
  const absRoot = path.resolve(projectRoot);
  const { items } = readPendingVerifications(absRoot);
  if (items.length === 0) return '';
  const isZh = lang === 'zh';
  const lines = isZh
    ? [
        `${PENDING_VERIFY_MARKER} 本项目当前有 ${items.length} 项低风险变更待本次正式审计顺带核查：`,
      ]
    : [
        `${PENDING_VERIFY_MARKER} ${items.length} low-risk change(s) queued for piggyback verification in this formal audit:`,
      ];
  for (const item of items) {
    const safeId = sanitizeInlineText(item.id, 64);
    const safeSummary = sanitizeInlineText(item.summary);
    const safeRisk = sanitizeInlineText(item.riskNote);
    const safeSelfCheck = sanitizeInlineText(item.selfCheck);
    const safeRev = sanitizeInlineText(item.rev || 'working-tree', 64) || 'working-tree';
    const cleanFiles = item.files.map((f) => sanitizeInlineText(f, 160)).filter(Boolean);
    const meta = [];
    if (cleanFiles.length > 0) {
      const shownFiles = cleanFiles.slice(0, MAX_LISTED_FILES);
      const overflow = cleanFiles.length - shownFiles.length;
      const filesText = overflow > 0 ? `${shownFiles.join(', ')} (+${overflow} more)` : shownFiles.join(', ');
      meta.push(`${isZh ? '文件' : 'files'}: ${filesText}`);
    }
    if (safeRisk) meta.push(`${isZh ? '关注风险' : 'risk'}: ${safeRisk}`);
    if (safeSelfCheck) meta.push(`${isZh ? '自检' : 'self-check'}: ${safeSelfCheck}`);
    meta.push(`rev: ${safeRev}`);
    lines.push(`- [${safeId}] ${safeSummary} (${meta.join(' | ')})`);
  }
  if (isZh) {
    lines.push(
      '审计要求：请结合主任务一并核对上述每条记录对应的**最新代码状态**与关注风险，逐条给出 `pass` 或 `issue` 结论；通过后请由 Manager 运行 `verify-queue.mjs resolve "<项目目录>" --ids "<已通过ID>"` 清理队列。',
    );
  } else {
    lines.push(
      'Auditor instructions: alongside the main audit, inspect the **latest code state** for each item\'s risk focus and emit an explicit `pass` or `issue` verdict per item ID. Manager should clear passed items afterward via `verify-queue.mjs resolve "<project_dir>" --ids "<passed_ids>"`.',
    );
  }
  return lines.join('\n');
}

function printHelp(lang = resolveLang()) {
  const isZh = lang === 'zh';
  const lines = isZh
    ? [
        '用法: node scripts/verify-queue.mjs <add|list|resolve|clear|prompt> "<项目目录>" [选项]',
        '  add "<dir>" --summary "..." [--files "a.js,b.js"] [--risk "..."] [--self-check "..."] [--rev "..."] [--from-file "<json>"]',
        '  list "<dir>" [--json]',
        '  resolve "<dir>" --ids "pv-001,pv-002" | --all',
        '  clear "<dir>"',
        '  prompt "<dir>" [--lang en|zh]',
      ]
    : [
        'Usage: node scripts/verify-queue.mjs <add|list|resolve|clear|prompt> "<project_dir>" [options]',
        '  add "<dir>" --summary "..." [--files "a.js,b.js"] [--risk "..."] [--self-check "..."] [--rev "..."] [--from-file "<json>"]',
        '  list "<dir>" [--json]',
        '  resolve "<dir>" --ids "pv-001,pv-002" | --all',
        '  clear "<dir>"',
        '  prompt "<dir>" [--lang en|zh]',
      ];
  process.stdout.write(`${lines.join('\n')}\n`);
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
      if (!fs.existsSync(absFile)) {
        throw new Error(
          lang === 'zh' ? `找不到 --from-file 文件: ${absFile}` : `--from-file not found: ${absFile}`,
        );
      }
      const parsed = JSON.parse(fs.readFileSync(absFile, 'utf8').replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(
          lang === 'zh' ? '--from-file 内容必须是 JSON 对象' : '--from-file must contain a JSON object',
        );
      }
      payload = parsed;
    }
    const summary = arg('--summary') ?? payload.summary ?? '';
    const files = arg('--files') ?? payload.files ?? [];
    const riskNote = arg('--risk') ?? arg('--risk-note') ?? payload.riskNote ?? payload.risk ?? '';
    const selfCheck = arg('--self-check') ?? payload.selfCheck ?? payload.self_check ?? '';
    const rev = arg('--rev') ?? payload.rev ?? '';
    const res = addPendingVerification(projectDir, { summary, files, riskNote, selfCheck, rev });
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
      process.stdout.write(
        `${lang === 'zh' ? '暂无待顺带核查项。' : 'No pending verification items.'}\n`,
      );
      return;
    }
    const header =
      lang === 'zh'
        ? `待顺带核查队列（${items.length} 项，${filePath}）：`
        : `Pending verification queue (${items.length} item(s), ${filePath}):`;
    const rows = items.map((item) => {
      const parts = [
        item.files.length > 0 ? item.files.join(', ') : '',
        item.riskNote ? `${lang === 'zh' ? '风险' : 'risk'}: ${item.riskNote}` : '',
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
    if (!all && !ids.trim()) {
      throw new Error(
        lang === 'zh'
          ? 'resolve 必须指定 --ids "pv-001,..." 或 --all'
          : 'resolve requires --ids "pv-001,..." or --all',
      );
    }
    const res = resolvePendingVerifications(projectDir, { ids, all });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (cmd === 'clear') {
    const res = resolvePendingVerifications(projectDir, { all: true });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (cmd === 'prompt') {
    const block = buildPiggybackAuditBlock(projectDir, { lang });
    if (block) process.stdout.write(`${block}\n`);
    return;
  }

  throw new Error(lang === 'zh' ? `未知命令: ${cmd}` : `Unknown command: ${cmd}`);
}

if (direct(import.meta.url)) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
