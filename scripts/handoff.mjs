#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  STUDIO_DIR_REL, PENDING_VERIFY_REL, arg, direct, emitJson, globalDir, isMainSessionForInjection,
  isSameOrInside, loadGuardConfig, pluginRoot, readStdinJson, readStdinText, resolveProjectStudioDir,
  runGit, sanitizeInline, writeTextAtomic,
} from './core.mjs';
import { loadProjectContract } from './contract.mjs';
import { withLock } from './lock.mjs';
import { runStatus as inspectGlobalSyncStatus } from './sync-agents.mjs';
import { buildPreferencesDigest } from './preferences.mjs';
import { getAdvisorCacheStatus } from './model-advisor.mjs';
import { ensureGitExcludeEntries, readPendingVerifications } from './verify-queue.mjs';
import { resolveLang, t } from './i18n.mjs';

export { ensureGitExcludeEntries };

export const DEFAULT_HANDOFF_REL = `${STUDIO_DIR_REL}/handoff.md`;
export const DEFAULT_HISTORY_REL = `${STUDIO_DIR_REL}/history`;
export const DEFAULT_IMAGES_REL = `${STUDIO_DIR_REL}/images`;
const MAX_HISTORY_KEEP = 10;

export function loadHandoffSettings() {
  const raw = loadGuardConfig();
  const h = raw.handoff || {};
  const ig = raw.imageGuard || {};
  return {
    enabled: h.enabled !== false,
    relativePath: h.relativePath || DEFAULT_HANDOFF_REL,
    historyRelativeDir: h.historyRelativeDir || DEFAULT_HISTORY_REL,
    imagesRelativeDir: ig.inboxRelativeDir || DEFAULT_IMAGES_REL,
    autoIgnoreInGitExclude: h.autoIgnoreInGitExclude !== false,
    sniffOnSessionStart: h.sniffOnSessionStart !== false,
    suggestOnHardOrInlineImage: h.suggestOnHardOrInlineImage !== false,
  };
}

function normalizeGitEntry(relPath, isDir) {
  const clean = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');
  if (!clean) return '';
  return isDir ? `${clean}/` : clean;
}

export function ensureStudioLayout(projectRoot, settings = loadHandoffSettings()) {
  const root = path.resolve(projectRoot);
  if (!fs.existsSync(root)) throw new Error(t('handoffProjectMissing', { root }));
  const studioDir = resolveProjectStudioDir(root).dir;
  const handoffPath = path.isAbsolute(settings.relativePath)
    ? settings.relativePath
    : path.join(root, settings.relativePath);
  const historyDir = path.isAbsolute(settings.historyRelativeDir)
    ? settings.historyRelativeDir
    : path.join(root, settings.historyRelativeDir);
  const imagesDir = path.isAbsolute(settings.imagesRelativeDir)
    ? settings.imagesRelativeDir
    : path.join(root, settings.imagesRelativeDir);

  fs.mkdirSync(studioDir, { recursive: true });
  fs.mkdirSync(path.dirname(handoffPath), { recursive: true });
  fs.mkdirSync(historyDir, { recursive: true });
  fs.mkdirSync(imagesDir, { recursive: true });

  if (settings.autoIgnoreInGitExclude) {
    const entries = [
      PENDING_VERIFY_REL,
      DEFAULT_HANDOFF_REL,
      `${DEFAULT_HISTORY_REL}/`,
      `${DEFAULT_IMAGES_REL}/`,
      `${STUDIO_DIR_REL}/last-cli-brain.json`,
      '.codegraph/',
      normalizeGitEntry(settings.imagesRelativeDir, true),
      normalizeGitEntry(settings.relativePath, false),
      normalizeGitEntry(settings.historyRelativeDir, true),
    ].filter(Boolean);
    ensureGitExcludeEntries(root, entries);
  }
  return { root, studioDir, handoffPath, historyDir, imagesDir };
}

export function parseFrontmatter(markdown) {
  const clean = String(markdown || '').replace(/^\uFEFF/, '');
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const meta = {};
  if (!match) return meta;
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return meta;
}

export function inspectGitState(projectRoot) {
  const branch = runGit(projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = runGit(projectRoot, ['rev-parse', '--short', 'HEAD']);
  const statusShort = runGit(projectRoot, ['status', '--short']);
  const dirtyCount = statusShort ? statusShort.split(/\r?\n/).filter(Boolean).length : 0;
  return {
    isGitRepo: Boolean(head),
    branch: branch || null,
    head: head || null,
    dirtyCount,
  };
}

export function inspectHandoff(projectRoot, settings = loadHandoffSettings(), { light = false } = {}) {
  const root = path.resolve(projectRoot);
  const handoffPath = path.isAbsolute(settings.relativePath)
    ? settings.relativePath
    : path.join(root, settings.relativePath);
  const exists = fs.existsSync(handoffPath);
  if (!exists) {
    const git = light
      ? { isGitRepo: false, branch: null, head: null, dirtyCount: 0 }
      : inspectGitState(root);
    return { exists: false, root, handoffPath, git, meta: null, drifted: false };
  }
  const content = fs.readFileSync(handoffPath, 'utf8');
  const meta = parseFrontmatter(content);
  const recordedHead = String(meta.head || meta.git_head || '').trim();
  let git;
  if (light) {
    const head = recordedHead ? runGit(root, ['rev-parse', '--short', 'HEAD']) : '';
    git = { isGitRepo: Boolean(head), branch: null, head: head || null, dirtyCount: 0 };
  } else {
    git = inspectGitState(root);
  }
  const drifted = Boolean(
    recordedHead &&
      git.head &&
      !recordedHead.startsWith(git.head) &&
      !git.head.startsWith(recordedHead),
  );
  return {
    exists: true,
    root,
    handoffPath,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    meta,
    git,
    drifted,
  };
}

function formatTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${ms}`;
}

export function writeHandoffSnapshot(projectRoot, content, settings = loadHandoffSettings()) {
  const layout = ensureStudioLayout(projectRoot, settings);
  let backupPath = null;
  if (fs.existsSync(layout.handoffPath)) {
    const prev = fs.readFileSync(layout.handoffPath, 'utf8');
    if (prev.trim().length > 0) {
      let candidateBackup = path.join(layout.historyDir, `handoff-${formatTimestamp()}.md`);
      if (fs.existsSync(candidateBackup)) {
        candidateBackup = path.join(layout.historyDir, `handoff-${formatTimestamp()}-${process.pid}.md`);
      }
      backupPath = candidateBackup;
      fs.writeFileSync(backupPath, prev, 'utf8');
      try {
        const backups = fs
          .readdirSync(layout.historyDir)
          .filter((name) => /^handoff-\d{8}-\d{6}(?:-\d{3}(?:-\d+)?)?\.md$/i.test(name))
          .sort();
        while (backups.length > MAX_HISTORY_KEEP) {
          const oldest = backups.shift();
          fs.unlinkSync(path.join(layout.historyDir, oldest));
        }
      } catch {
        // best-effort pruning
      }
    }
  }
  writeTextAtomic(layout.handoffPath, content);
  return {
    ok: true,
    handoffPath: layout.handoffPath,
    backupPath,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    meta: parseFrontmatter(content),
    git: inspectGitState(layout.root),
  };
}

function handleSessionStartHook() {
  const settings = loadHandoffSettings();
  const guardCfg = loadGuardConfig();
  const lang = resolveLang({ configLanguage: guardCfg.advisor?.display?.language });
  const payload = readStdinJson();
  if (!isMainSessionForInjection(payload)) {
    emitJson({});
    return;
  }
  const rootsMap = new Map();
  const addRoot = (r) => {
    if (!r) return;
    const resolved = path.resolve(r);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!rootsMap.has(key)) rootsMap.set(key, resolved);
  };
  if (Array.isArray(payload.workspacePaths)) {
    for (const wp of payload.workspacePaths) addRoot(wp);
  }
  if (rootsMap.size === 0 && payload.cwd) addRoot(payload.cwd);

  const modelNotices = [];
  const userMarkdownNotices = [];
  for (const root of rootsMap.values()) {
    try {
      if (settings.enabled && settings.sniffOnSessionStart) {
        const info = inspectHandoff(root, settings, { light: true });
        if (info.exists) {
          const m = info.meta || {};
          const title = sanitizeInline(m.project || path.basename(info.root), 80);
          const updated = sanitizeInline(m.updated_at || t('advisor.unknownDate', {}, lang), 40);
          const stage = sanitizeInline(m.stage || t('advisor.unknown', {}, lang), 80);
          const status = sanitizeInline(m.status || t('advisor.unknown', {}, lang), 40);
          const nextAction = sanitizeInline(m.next_action, 160);
          const next = nextAction ? t('handoff.nextAction', { action: nextAction }, lang) : '';
          const drift = info.drifted
            ? t('handoff.gitDrift', { previous: sanitizeInline(m.head || m.git_head, 40), current: info.git.head }, lang)
            : '';
          modelNotices.push(t('handoff.ready', { title, path: info.handoffPath, updated, stage, status, next, drift }, lang));
        }
      }

      // Surface project guard settings or suggest initializing a missing contract.
      const contract = loadProjectContract(root, lang);
      if (contract) {
        const roleSummary = Object.entries(contract.roles || {})
          .map(([k, v]) => {
            const rk = sanitizeInline(k, 32);
            if (v?.mode === 'external_cli') return `${rk}=${sanitizeInline(v.cli, 16)}/${sanitizeInline(v.model, 48)}`;
            if (v?.mode === 'mcp_cli') return `${rk}=mcp_cli/${sanitizeInline(v.model || 'custom', 48)}`;
            return `${rk}=${sanitizeInline(v?.hostModel || 'inherit', 24)}`;
          })
          .join(', ');
        const gate = contract.preWorkGate.enabled
          ? t('handoff.gateEnabled', { marker: contract.preWorkGate.marker, subagents: contract.preWorkGate.guardSubagents }, lang)
          : t('handoff.gateDisabled', {}, lang);
        const { adversarialReview: review, delegationFallback: fallback } = contract.manager;
        modelNotices.push(t('handoff.contractActive', {
          project: sanitizeInline(contract.project, 80),
          path: contract.contractPath,
          gate,
          protectedPaths: contract.boundaries.protectedPaths.length,
          forbiddenRoots: contract.boundaries.forbiddenWriteRoots.length,
          allowPush: contract.git.allowPush,
          roles: roleSummary || t('advisor.none', {}, lang),
          review: t('handoff.reviewPolicy', review, lang),
          fallback: t('handoff.delegationFallback', fallback, lang),
        }, lang));
      } else {
        const studioInfo = resolveProjectStudioDir(root);
        const studioDir = studioInfo.dir;
        if (fs.existsSync(studioDir)) {
          const imagesDirName = path.basename(settings.imagesRelativeDir || DEFAULT_IMAGES_REL).toLowerCase();
          const hasProjectArtifact = fs
            .readdirSync(studioDir)
            .some((name) => name.toLowerCase() !== imagesDirName);
          if (hasProjectArtifact) {
            userMarkdownNotices.push(
              t('handoffContractHint', { project: sanitizeInline(path.basename(path.resolve(root)), 80), studio: studioInfo.rel }, lang),
            );
          }
        }
      }

      const pendingQueue = readPendingVerifications(root);
      if (pendingQueue.items.length > 0) {
        const latest = pendingQueue.items[pendingQueue.items.length - 1];
        const latestSummary = sanitizeInline(latest.summary, 100);
        const projName = sanitizeInline(path.basename(path.resolve(root)), 80);
        const count = pendingQueue.items.length;
        const nudge = count >= 5 ? t('handoff.pendingNudge', { count }, lang) : '';
        modelNotices.push(t('handoff.pendingVerify', {
          project: projName, count, id: latest.id, summary: latestSummary, nudge,
        }, lang));
      }
    } catch (error) {
      if (error.code === 'INVALID_PROJECT_CONTRACT') {
        modelNotices.push(t('contractGuard.invalidContract', { message: error.message }, lang));
      }
    }
  }

  // L1 cross-agent global sync health sniff (silent when fully in sync; proactively surfaces notice when drift detected)
  try {
    const syncHealth = inspectGlobalSyncStatus();
    if (syncHealth.needsSync) {
      const syncScript = path.join(pluginRoot(), 'scripts', 'sync-agents.mjs');
      userMarkdownNotices.push(
        t('handoffSyncHint', { reasons: syncHealth.pendingReasons.join(t('advisor.separator', {}, lang)), script: syncScript }, lang),
      );
    }
  } catch {
    // fail-open
  }

  try {
    if (guardCfg.preferences?.enabled !== false && guardCfg.preferences?.injectOnSessionStart !== false) {
      const digest = buildPreferencesDigest({ lang });
      if (digest) modelNotices.push(`PREFERENCES.md\n${digest}`);
    }
    const status = getAdvisorCacheStatus(guardCfg.advisor);
    const freshness = (stale) => t(stale ? 'handoff.cacheStale' : 'handoff.cacheFresh', {}, lang);
    modelNotices.push(t('handoff.cacheStatus', {
      authority: freshness(status.authority.stale), quotas: freshness(status.quotas.stale),
    }, lang));
    const pitfalls = path.join(globalDir(), 'GLOBAL_PITFALLS.md');
    if (fs.existsSync(pitfalls)) {
      const body = fs.readFileSync(pitfalls, 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim();
      if (body) modelNotices.push(pitfalls + '\n' + body);
    }
  } catch {}
  const injectSteps = [];
  if (userMarkdownNotices.length > 0) {
    injectSteps.push({
      systemMessage: {
        systemMessage: '',
        metadata: { user_markdown: userMarkdownNotices.join('\n\n') },
      },
    });
  }
  if (modelNotices.length > 0) {
    injectSteps.push({
      systemMessage: {
        systemMessage: modelNotices.join('\n'),
      },
    });
  }

  if (injectSteps.length === 0) {
    emitJson({});
    return;
  }
  emitJson({ injectSteps });
}

async function appendPitfall(projectRoot, fields, lang) {
  const root = path.resolve(projectRoot);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(t('handoffProjectMissing', { root }, lang));
  }
  const { dir } = resolveProjectStudioDir(root);
  if (!isSameOrInside(dir, root)) throw new Error(t('handoff.pitfallOutsideProject', { path: dir }, lang));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'PITFALLS.md');
  const { title, symptom, cause, fix, prevention, files } = fields;
  const rows = [
    ['symptom', symptom], ['cause', cause], ['fix', fix], ['prevention', prevention], ['files', files],
  ].filter(([, value]) => value);
  const lines = [
    `## ${title}`,
    ...rows.map(([key, value]) => `- ${t(`handoff.pitfall.${key}`, { value }, lang)}`),
  ];
  await withLock(path.join(dir, '.pitfalls-lock'), {
    staleMs: 30000,
    waitMs: 10000,
    busyMessage: t('handoff.pitfallBusy', {}, lang),
  }, () => {
    let previous = t('handoff.pitfallHeading', {}, lang);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new Error(t('handoff.pitfallNotFile', { path: file }, lang));
    if (stat) previous = fs.readFileSync(file, 'utf8').trimEnd() || previous;
    const eol = previous.includes('\r\n') ? '\r\n' : '\n';
    writeTextAtomic(file, `${previous}${eol}${eol}${lines.join(eol)}${eol}`);
  });
  return { ok: true, file, title };
}

async function runCli(args) {
  if (args.includes('--hook')) {
    const mode = args[args.indexOf('--hook') + 1];
    if (mode === 'session-start') return handleSessionStartHook();
    emitJson({});
    return;
  }
  const [cmd, projectRoot, ...rest] = args;
  const lang = resolveLang();
  const usage = (command, options = '') => t('handoffUsage', { command, options }, lang);
  if (cmd === 'pitfall') {
    const options = ' --title "..." --symptom "..." --cause "..." --fix "..." [--prevention "..."] [--files "a.js,b.js"]';
    const fields = {};
    for (const field of ['title', 'symptom', 'cause', 'fix', 'prevention', 'files']) {
      const flag = `--${field}`;
      const value = arg(flag, rest);
      fields[field] = value && !value.startsWith('--') ? sanitizeInline(value, Infinity) : '';
      if ((!fields[field] && rest.includes(flag)) || (!fields[field] && ['title', 'symptom', 'cause', 'fix'].includes(field))) {
        throw new Error(t('handoff.pitfallRequired', { flag }, lang));
      }
    }
    if (!projectRoot || projectRoot.startsWith('--')) throw new Error(usage('pitfall', options));
    emitJson(await appendPitfall(projectRoot, fields, lang));
    return;
  }
  const settings = loadHandoffSettings();
  if (cmd === 'init') {
    if (!projectRoot) throw new Error(usage('init'));
    const layout = ensureStudioLayout(projectRoot, settings);
    process.stdout.write(`${JSON.stringify({ ok: true, ...layout }, null, 2)}\n`);
    return;
  }
  if (cmd === 'status') {
    if (!projectRoot) throw new Error(usage('status'));
    const info = inspectHandoff(projectRoot, settings);
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    return;
  }
  if (cmd === 'write') {
    if (!projectRoot) throw new Error(usage('write', ' (--from-file "<md>" | --stdin)'));
    let content = '';
    const fileIdx = rest.indexOf('--from-file');
    if (fileIdx !== -1) {
      const src = rest[fileIdx + 1];
      if (!src || !fs.existsSync(src)) throw new Error(t('handoffSourceMissing', { source: String(src) }, lang));
      content = fs.readFileSync(src, 'utf8');
    } else if (rest.includes('--stdin')) {
      content = readStdinText();
    } else {
      throw new Error(t('handoffSourceRequired', {}, lang));
    }
    if (!content.trim()) throw new Error(t('handoffEmpty', {}, lang));
    const res = writeHandoffSnapshot(projectRoot, content, settings);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  throw new Error(usage('<init|status|write|pitfall>', t('handoffOptions', {}, lang)));
}

if (direct(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((error) => {
    if (process.argv.includes('--hook')) {
      emitJson({});
    } else {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  });
}
