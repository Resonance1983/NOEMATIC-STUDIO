#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainSessionForInjection, loadProjectContract, resolveProjectStudioDir } from './contract.mjs';
import { runStatus as inspectGlobalSyncStatus } from './sync-agents.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
import {loadGuardConfig,globalPath} from './runtime-config.mjs';
import {buildPreferencesDigest} from './preferences.mjs';
import {getAdvisorCacheStatus} from './model-advisor.mjs';
import {resolveLang,t} from './i18n.mjs';
import {PENDING_VERIFY_REL,readPendingVerifications} from './verify-queue.mjs';

export const STUDIO_REL_DIR = '.agents/noematic-studio';
export const DEFAULT_HANDOFF_REL = '.agents/noematic-studio/handoff.md';
export const DEFAULT_HISTORY_REL = '.agents/noematic-studio/history';
export const DEFAULT_IMAGES_REL = '.agents/noematic-studio/images';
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

function sanitizeInline(text, maxLen = 160) {
  return String(text || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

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

export function ensureStudioLayout(projectRoot, settings = loadHandoffSettings(projectRoot)) {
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
      normalizeGitEntry(settings.imagesRelativeDir, true),
      normalizeGitEntry(settings.relativePath, false),
      normalizeGitEntry(settings.historyRelativeDir, true),
      resolveProjectStudioDir(root).rel+'/last-cli-brain.json',
      PENDING_VERIFY_REL,
      '.codegraph/',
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

function runGit(cwd, args) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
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

export function inspectHandoff(projectRoot, settings = loadHandoffSettings(projectRoot), { light = false } = {}) {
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

export function writeHandoffSnapshot(projectRoot, content, settings = loadHandoffSettings(projectRoot)) {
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
  const tmp = `${layout.handoffPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, layout.handoffPath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return {
    ok: true,
    handoffPath: layout.handoffPath,
    backupPath,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    meta: parseFrontmatter(content),
    git: inspectGitState(layout.root),
  };
}

function readStdinText() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function emitJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function handleSessionStartHook() {
  const settings = loadHandoffSettings();
  const guardCfg = loadGuardConfig();
  const lang = resolveLang({ configLanguage: guardCfg.advisor?.display?.language });
  let payload = {};
  try {
    const raw = readStdinText().trim();
    if (raw) payload = JSON.parse(raw);
  } catch {
    payload = {};
  }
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
        const info = inspectHandoff(root, loadHandoffSettings(root), { light: true });
        if (info.exists) {
          const m = info.meta || {};
          const title = sanitizeInline(m.project || path.basename(info.root), 80);
          const updated = sanitizeInline(m.updated_at || '未知时间', 40);
          const stage = sanitizeInline(m.stage || '未注明阶段', 80);
          const status = sanitizeInline(m.status || '待确认', 40);
          const nextAction = sanitizeInline(m.next_action || '', 160);
          const next = nextAction ? ` 下一步：${nextAction}` : '';
          const driftNote = info.drifted
            ? `（注意：Git HEAD 已从 ${sanitizeInline(m.head || m.git_head, 40)} 变为 ${sanitizeInline(info.git.head, 40)}，恢复时请先核对改动）`
            : '';
          modelNotices.push(
            `[Noematic Studio 交接包就绪] 检测到 ${title} 的跨会话交接包（${info.handoffPath}，更新于 ${updated}，阶段：${stage}，状态：${status}）。${next}${driftNote} 当用户请求恢复工程或输入 /noematic-studio 恢复 时，直接用 read_file 读取该文件并核对 Git HEAD 即可接续，无需盲扫代码库。`,
          );
        }
      }

      // L3 contract sniff (auto-surface locked models/lanes or suggest init when .agents/noematic-studio exists)
      const contract = loadProjectContract(root);
      if (contract) {
        const roleSummary = Object.entries(contract.roles || {})
          .map(([k, v]) => {
            const rk = sanitizeInline(k, 32);
            if (v?.mode === 'external_cli') return `${rk}=${sanitizeInline(v.cli, 16)}/${sanitizeInline(v.model, 48)}`;
            if (v?.mode === 'mcp_cli') return `${rk}=mcp_cli/${sanitizeInline(v.model || 'custom', 48)}`;
            return `${rk}=${sanitizeInline(v?.hostModel || 'inherit', 24)}`;
          })
          .join(', ');
        const forbidden = (contract.boundaries?.forbiddenWriteRoots || []).length;
        const protectedCnt = (contract.lanes?.protectedPaths || []).length;
        const maxFiles = contract.lanes?.greenMaxFiles ?? 3;
        const greenLabel =
          contract.lanes?.onExceedGreenMaxFiles === 'allow'
            ? `绿道参考上限 ${maxFiles} 文件（自主判断）`
            : `绿道上限 ${maxFiles} 文件`;
        const ar = contract.manager?.adversarialReview;
        const reviewSummary = ar
          ? `、Manager对抗审查(返工上限=${ar.maxReworkRounds}轮,标准=${sanitizeInline(ar.passCriteria, 32)},超限=${sanitizeInline(ar.onExceedMaxReworkRounds, 32)},P2=${sanitizeInline(ar.p2Policy, 40)})`
          : '';
        const df = contract.manager?.delegationFallback;
        const fallbackSummary = df
          ? `、派活异常兜底(Manager自主决策=${Boolean(df.allowManagerDecision)},必须告知用户=${Boolean(df.mustNotifyUser)},保持独立审计=${Boolean(df.preserveAuditIndependence)})`
          : '';
        modelNotices.push(
          `[Noematic Studio L3 项目契约生效] ${sanitizeInline(contract.project, 80)}（${contract.contractPath}）：${greenLabel}、受保护路径 ${protectedCnt} 条、禁写目录 ${forbidden} 个、允许 push=${Boolean(contract.git?.allowPush)}${roleSummary ? `、锁定角色(${roleSummary})` : ''}${reviewSummary}${fallbackSummary}；团队按需编组，边界清晰的小改动由 Manager 直接处理无需派 Executor，锁定角色在派发对应角色时生效。`,
        );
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
        if (lang === 'zh') {
          const nudge = pendingQueue.items.length >= 5
            ? `（已积压 ${pendingQueue.items.length} 项，建议尽快安排一次顺带核查并清理）`
            : '';
          modelNotices.push(
            `[Noematic Studio 待顺带核查] ${projName} 有 ${pendingQueue.items.length} 项低风险变更待下次正式审计顺带核查（最新：${latest.id} ${latestSummary}）${nudge}。`,
          );
        } else {
          const nudge = pendingQueue.items.length >= 5
            ? ` (${pendingQueue.items.length} accumulated — consider running a batch piggyback review soon)`
            : '';
          modelNotices.push(
            `[Noematic Studio Pending Verifications] ${projName} has ${pendingQueue.items.length} low-risk change(s) queued for the next formal audit (latest: ${latest.id} ${latestSummary})${nudge}.`,
          );
        }
      }
    } catch (error) {
      if (error.code === 'INVALID_PROJECT_CONTRACT') {
        modelNotices.push(`[Noematic Studio] ${error.message}。请先核对并修复契约。`);
      }
    }
  }

  // L1 cross-agent global sync health sniff (silent when fully in sync; proactively surfaces notice when drift detected)
  try {
    const syncHealth = inspectGlobalSyncStatus();
    if (syncHealth.needsSync) {
      const syncScript = path.join(PLUGIN_ROOT, 'scripts', 'sync-agents.mjs');
      userMarkdownNotices.push(
        t('handoffSyncHint', { reasons: syncHealth.pendingReasons.join(lang === 'zh' ? '；' : '; '), script: syncScript }, lang),
      );
    }
  } catch {
    // fail-open
  }

  try {
    if (guardCfg.preferences?.enabled !== false && guardCfg.preferences?.injectOnSessionStart !== false) {
      const digest = buildPreferencesDigest();
      if (digest) modelNotices.push('PREFERENCES.md\n' + digest);
    }
    const status = getAdvisorCacheStatus(guardCfg.advisor);
    modelNotices.push('Advisor TTL: ' + (status.authority.stale ? 'authority stale' : 'authority fresh') + '; ' + (status.quotas.stale ? 'quotas stale' : 'quotas fresh'));
    const pitfalls = path.join(globalPath(), 'GLOBAL_PITFALLS.md');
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

function runCli(args) {
  if (args.includes('--hook')) {
    const mode = args[args.indexOf('--hook') + 1];
    if (mode === 'session-start') return handleSessionStartHook();
    emitJson({});
    return;
  }
  const [cmd, projectRoot, ...rest] = args;
  const lang = resolveLang();
  const usage = (command, options = '') => t('handoffUsage', { command, options }, lang);
  const settings = loadHandoffSettings(projectRoot);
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
  throw new Error(usage('<init|status|write>', t('handoffOptions', {}, lang)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    if (process.argv.includes('--hook')) {
      emitJson({});
      process.exit(0);
    }
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
