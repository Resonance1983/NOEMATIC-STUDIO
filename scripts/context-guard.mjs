#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findContractForPath,
  inspectProjectContract,
  isMainSessionForInjection,
  isSameOrInside,
  isSubagentForExemption,
  normalizeComparePath,
  normalizePosix,
  readFileTailUtf8,
} from './contract.mjs';
import { hasCodegraphIndex } from './codegraph-index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
import {loadGuardConfig,globalPath} from './runtime-config.mjs';
import {resolveProjectStudioDir} from './contract.mjs';
const CONFIG_PATH=path.join(globalPath(),'guard-config.json');
const HOOKS_PATH = path.join(PLUGIN_ROOT, 'hooks.json');
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
const BASELINE_TOKENS = 45000;

const FALLBACK_PRESET_B = { label: '均衡档（默认推荐）', softWarnTokens: 150000, hardWarnTokens: 220000 };

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function loadConfig() {return loadGuardConfig();}

function resolveThresholds(cfg) {
  const cb = cfg.contextBudget;
  if (
    cb.preset === 'custom' &&
    Number.isFinite(cb.custom?.softWarnTokens) &&
    Number.isFinite(cb.custom?.hardWarnTokens) &&
    cb.custom.softWarnTokens > 0 &&
    cb.custom.hardWarnTokens >= cb.custom.softWarnTokens
  ) {
    return {
      presetName: 'custom (自定义)',
      soft: Math.round(cb.custom.softWarnTokens),
      hard: Math.round(cb.custom.hardWarnTokens),
    };
  }
  const key = cb.presets?.[cb.preset] ? cb.preset : 'B';
  const entry = cb.presets[key];
  const validEntry =
    entry &&
    Number.isFinite(Number(entry.softWarnTokens)) &&
    Number.isFinite(Number(entry.hardWarnTokens)) &&
    Number(entry.softWarnTokens) > 0 &&
    Number(entry.hardWarnTokens) >= Number(entry.softWarnTokens);
  const safeEntry = validEntry ? entry : FALLBACK_PRESET_B;
  return {
    presetName: `${validEntry ? key : 'B'} (${safeEntry.label || key})`,
    soft: Math.round(Number(safeEntry.softWarnTokens)),
    hard: Math.round(Number(safeEntry.hardWarnTokens)),
  };
}

function isImagePath(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  return IMAGE_EXTS.has(path.extname(filePath).toLowerCase());
}

function resolveInboxDir(workspacePath, inboxRelativeDir) {
  if (!workspacePath) return null;
  if (path.isAbsolute(inboxRelativeDir)) return inboxRelativeDir;
  return path.join(workspacePath, inboxRelativeDir);
}

function normalizeEntry(relPath, isDir) {
  const clean = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');
  if (!clean) return '';
  return isDir ? `${clean}/` : clean;
}

async function ensureWorkspaceInbox(workspacePath, cfg) {
  const ig = cfg.imageGuard;
  if (!workspacePath) return null;
  try {
    if (!fs.existsSync(workspacePath)) return null;
    const inboxDir = resolveInboxDir(workspacePath, ig.inboxRelativeDir);
    if (!inboxDir) return null;
    fs.mkdirSync(inboxDir, { recursive: true });
    if (ig.autoIgnoreInGitExclude) {
      const { ensureGitExcludeEntries } = await import('./handoff.mjs');
      const entries = [
        !path.isAbsolute(ig.inboxRelativeDir) ? normalizeEntry(path.relative(workspacePath,inboxDir), true) : '',
        cfg.handoff?.autoIgnoreInGitExclude && !path.isAbsolute(cfg.handoff.relativePath)
          ? normalizeEntry(cfg.handoff.relativePath, false)
          : '',
        cfg.handoff?.autoIgnoreInGitExclude && !path.isAbsolute(cfg.handoff.historyRelativeDir)
          ? normalizeEntry(cfg.handoff.historyRelativeDir, true)
          : '',
        resolveProjectStudioDir(workspacePath).rel+'/last-cli-brain.json',
        '.codegraph/',
      ].filter(Boolean);
      ensureGitExcludeEntries(workspacePath, entries);
    }
    return inboxDir;
  } catch {
    return null;
  }
}

function normalizeLexical(p) {
  const resolved = normalizePosix(path.resolve(String(p || ''))).replace(/^\/\/\?\//, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function listInboxImages(workspacePaths, cwd, cfg) {
  const roots = new Set();
  if (Array.isArray(workspacePaths)) {
    for (const wp of workspacePaths) if (wp) roots.add(wp);
  }
  if (cwd) roots.add(cwd);
  if (roots.size === 0 && path.isAbsolute(cfg.imageGuard.inboxRelativeDir)) {
    roots.add(path.dirname(cfg.imageGuard.inboxRelativeDir));
  }
  const found = [];
  const seen = new Set();
  for (const root of roots) {
    const inboxDir = resolveInboxDir(root, cfg.imageGuard.inboxRelativeDir);
    if (!inboxDir || !fs.existsSync(inboxDir)) continue;
    try {
      for (const name of fs.readdirSync(inboxDir)) {
        const full = path.join(inboxDir, name);
        if (!isImagePath(full)) continue;
        const key = normalizeComparePath(full);
        if (seen.has(key)) continue;
        const st = fs.lstatSync(full);
        if (st.isFile() && !st.isSymbolicLink()) {
          seen.add(key);
          found.push({
            path: full,
            sig: `${key}|${Math.round(st.mtimeMs)}|${st.size}`,
          });
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  }
  found.sort((a, b) => a.path.localeCompare(b.path));
  return found;
}

function inspectTranscript(transcriptPath, { needHistory = true, historyAboveTokens = 0 } = {}) {
  const scan = (content) => {
    const res = {
      liveContextTokens: 0,
      lastInputTokens: 0,
      lastCacheReadTokens: 0,
      latestInlineImageStep: -1,
      hasHistoricalInlineImage: false,
      foundLatestUser: false,
      latestPlannerSeen: false,
      tokensKnown: false,
    };
    const lines = content.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]?.replace(/^\uFEFF/, '');
      if (!line) continue;
      if (!res.latestPlannerSeen && line.includes('"PLANNER_RESPONSE"')) {
        try {
          const o = JSON.parse(line);
          if (o.type === 'PLANNER_RESPONSE') {
            res.latestPlannerSeen = true;
            const unc = Number(o.input_tokens || 0);
            const cr = Number(o.cache_read_tokens || 0);
            if (unc + cr > 0) {
              res.lastInputTokens = unc;
              res.lastCacheReadTokens = cr;
              res.liveContextTokens = unc + cr;
              res.tokensKnown = true;
            }
          }
        } catch {
          res.latestPlannerSeen = true;
        }
      } else if (needHistory && line.includes('"USER_INPUT"')) {
        try {
          const o = JSON.parse(line);
          if (o.type === 'USER_INPUT') {
            const hasMedia = Array.isArray(o.media) && o.media.length > 0;
            if (hasMedia) res.hasHistoricalInlineImage = true;
            if (!res.foundLatestUser) {
              res.foundLatestUser = true;
              if (hasMedia) {
                res.latestInlineImageStep = Number.isFinite(o.step_index) ? o.step_index : i;
              }
            }
          }
        } catch {
          // ignore
        }
      }
      if (!needHistory && res.latestPlannerSeen) break;
      if (res.foundLatestUser && res.latestPlannerSeen && res.hasHistoricalInlineImage) break;
    }
    return res;
  };

  const empty = {
    liveContextTokens: 0,
    lastInputTokens: 0,
    lastCacheReadTokens: 0,
    latestInlineImageStep: -1,
    hasHistoricalInlineImage: false,
    latestPlannerSeen: false,
    tokensKnown: false,
  };
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return empty;
  try {
    const tail = readFileTailUtf8(transcriptPath, 262144);
    let res = scan(tail.text);
    const needFull =
      tail.isPartial &&
      (!res.latestPlannerSeen ||
        (needHistory && !res.foundLatestUser) ||
        (needHistory && !res.hasHistoricalInlineImage && res.liveContextTokens >= historyAboveTokens));
    if (needFull) {
      res = scan(fs.readFileSync(transcriptPath, 'utf8'));
    }
    return {
      liveContextTokens: res.liveContextTokens,
      lastInputTokens: res.lastInputTokens,
      lastCacheReadTokens: res.lastCacheReadTokens,
      latestInlineImageStep: res.latestInlineImageStep,
      hasHistoricalInlineImage: res.hasHistoricalInlineImage,
      latestPlannerSeen: res.latestPlannerSeen,
      tokensKnown: res.tokensKnown,
    };
  } catch {
    // fail-open
    return empty;
  }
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

function emitJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function formatK(tokens) {
  return `${Math.round(tokens / 1000)}k`;
}

function handlePreInvocation(payload, cfg) {
  if (Number(payload.invocationNum || 0) !== 0 || !isMainSessionForInjection(payload)) {
    emitJson({});
    return;
  }
  const modelNotices = [];
  const userMarkdownNotices = [];
  const { presetName, soft, hard } = resolveThresholds(cfg);
  const transcriptPath = payload?.transcriptPath || payload?.transcript_path || '';
  const metrics = cfg.contextBudget.enabled
    ? inspectTranscript(transcriptPath, { needHistory: true, historyAboveTokens: soft })
    : {
        liveContextTokens: 0,
        lastInputTokens: 0,
        lastCacheReadTokens: 0,
        latestInlineImageStep: -1,
        hasHistoricalInlineImage: false,
        latestPlannerSeen: false,
        tokensKnown: false,
      };
  const suggestHandoff = Boolean(cfg.handoff?.enabled && cfg.handoff?.suggestOnHardOrInlineImage);

  const statePath = payload.artifactDirectoryPath
    ? path.join(payload.artifactDirectoryPath, 'scratch', '.noematic_studio_guard_state.json')
    : null;
  const allState = statePath ? readJsonSafe(statePath, {}) || {} : {};
  const convId = payload.conversationId || 'default';
  const prev = allState[convId] || { bucket: 'none', warnedImageStep: -1, notifiedInboxSigs: [] };
  const prevInboxSigs = Array.isArray(prev.notifiedInboxSigs) ? prev.notifiedInboxSigs : [];
  const next = { ...prev, notifiedInboxSigs: prevInboxSigs };

  if (cfg.contextBudget.enabled) {
    const live = metrics.liveContextTokens;
    if (live > 0 && ((next.bucket === 'hard' && live < soft) || live < Math.round(soft * 0.7))) {
      next.bucket = 'none';
    }
    const mult = (live / BASELINE_TOKENS).toFixed(1);
    if (live >= hard && next.bucket !== 'hard') {
      next.bucket = 'hard';
      const handoffExtra = suggestHandoff
        ? metrics.hasHistoricalInlineImage
          ? '；且本对话残留历史粘贴图片（`/compact` 无法完全卸图），更推荐先执行 `/noematic-studio 交接` 再新开纯文本对话用 `/noematic-studio 恢复`'
          : '；若刚好跨阶段/跨批次，也可执行 `/noematic-studio 交接` 后新开纯文本对话用 `/noematic-studio 恢复`'
        : '';
      userMarkdownNotices.push(
        `> **⚠️ Noematic Studio 上下文强提醒**：当前实时上下文约 **${formatK(live)} tokens**（约空载基线 45k 的 ${mult}×，已超过档位 ${presetName} 强阈值 ${formatK(hard)}）。建议立刻执行 \`/compact\`${handoffExtra}。`,
      );
    } else if (live >= soft && next.bucket === 'none') {
      next.bucket = 'soft';
      const handoffExtra =
        suggestHandoff && metrics.hasHistoricalInlineImage
          ? '（检测到本对话含历史粘贴图片，跨阶段时建议直接 `/noematic-studio 交接` 并新开纯文本对话以彻底清零图片残留）'
          : '';
      userMarkdownNotices.push(
        `> **💡 Noematic Studio 上下文提醒**：当前实时上下文约 **${formatK(live)} tokens**（约基线 ${mult}×，已达档位 ${presetName} 软阈值 ${formatK(soft)}）。可在合适节点执行 \`/compact\`${handoffExtra}。`,
      );
    }

    if (
      cfg.contextBudget.warnOnInlineImage &&
      metrics.latestInlineImageStep >= 0 &&
      metrics.latestInlineImageStep > (next.warnedImageStep ?? -1)
    ) {
      next.warnedImageStep = metrics.latestInlineImageStep;
      const handoffHint = suggestHandoff
        ? '；若计划跨批次或彻底洗掉图片，可在收尾时执行 `/noematic-studio 交接` 后新开纯文本对话'
        : '';
      const cleanupTip = cfg.imageGuard.autoCleanupInbox
        ? '（已开启读后自动清理，子代理读取完成后会自动删除原图）'
        : '';
      userMarkdownNotices.push(
        `> **🖼️ Noematic Studio 图片收件箱提醒**：检测到本轮在聊天框直接粘贴了图片。下次可将截图放入项目收件箱 \`${cfg.imageGuard.inboxRelativeDir}/\` 交 \`research\` 子代理读取${cleanupTip}；未初始化时可先运行 \`/noematic-studio-init\`。本轮结束后可执行 \`/compact\`${handoffHint}。`,
      );
    }
  }

  if (cfg.imageGuard.enabled) {
    const pending = listInboxImages(payload.workspacePaths, payload.cwd, cfg);
    const prevSigSet = new Set(prevInboxSigs);
    const newItems = pending.filter((item) => !prevSigSet.has(item.sig));
    next.notifiedInboxSigs = pending.map((item) => item.sig);
    if (newItems.length > 0) {
      const cleanupNote = cfg.imageGuard.autoCleanupInbox
        ? '已开启读取后自动清理，子代理读取完成后 Hook 会自动删除原图，无需手动删除。'
        : '自动清理当前已关闭，识别后保留原图。';
      const previewList = newItems.slice(0, 5).map((item) => item.path).join(', ');
      const suffix = newItems.length > 5 ? ` 等共 ${newItems.length} 张` : '';
      modelNotices.push(
        `[Noematic Studio 图片收件箱] 检测到 ${cfg.imageGuard.inboxRelativeDir}/ 中新增 ${newItems.length} 张待识别图片：${previewList}${suffix}。若本轮需要看图，禁止主会话直接 read_file 读图，请派一个轻量 research Subagent 读取并返回纯文字结论；${cleanupNote}`,
      );
    }
  }

  const sigsChanged =
    next.notifiedInboxSigs.length !== prevInboxSigs.length ||
    next.notifiedInboxSigs.some((sig, idx) => sig !== prevInboxSigs[idx]);
  if (statePath && (next.bucket !== prev.bucket || next.warnedImageStep !== prev.warnedImageStep || sigsChanged)) {
    allState[convId] = next;
    try {
      writeJsonAtomic(statePath, allState);
    } catch {
      // ignore state write failures
    }
  }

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

function handlePreToolUse(payload, cfg) {
  if (!cfg.imageGuard.enabled) {
    emitJson({ decision: 'allow' });
    return;
  }
  const toolName = payload?.toolCall?.name;
  if (toolName && toolName !== 'read_file') {
    emitJson({ decision: 'allow' });
    return;
  }
  const args = payload?.toolCall?.args || {};
  const targetPath = args.Path || args.path || args.file_path || args.filePath || '';
  if (!isImagePath(targetPath)) {
    emitJson({ decision: 'allow' });
    return;
  }
  if (isSubagentForExemption(payload)) {
    emitJson({ decision: 'allow' });
    return;
  }
  const transcriptPath = payload?.transcriptPath || payload?.transcript_path || '';
  const metrics = inspectTranscript(transcriptPath, { needHistory: false });
  const rawLimit = cfg.imageGuard.blockMainSessionReadAboveTokens;
  const limit = Number.isFinite(Number(rawLimit)) ? Number(rawLimit) : 0;
  if (
    limit > 0 &&
    ((metrics.tokensKnown && metrics.liveContextTokens < limit) ||
      (!metrics.latestPlannerSeen && limit > BASELINE_TOKENS))
  ) {
    emitJson({ decision: 'allow' });
    return;
  }
  const cleanupHint = cfg.imageGuard.autoCleanupInbox
    ? '该收件箱已开启读取后自动清理，子代理读取完成后 Hook 会自动删除原图。'
    : '';
  const ctxNote =
    metrics.liveContextTokens > 0
      ? `（当前上下文 ${formatK(metrics.liveContextTokens)} tokens）`
      : '（主会话默认禁止直读图片）';
  emitJson({
    decision: 'deny',
    reason: `Noematic Studio 图片守卫已拦截主会话直读图片${ctxNote}。请改为派一个一次性轻量 research Subagent 调用 read_file 看图并只回传纯文字结论。下次可将截图放入项目收件箱 ${cfg.imageGuard.inboxRelativeDir}/。${cleanupHint} 如需调整守卫，请使用 /noematic-studio-guard。`,
  });
}

function handlePostToolUse(payload, cfg) {
  if (!cfg.imageGuard.enabled || !cfg.imageGuard.autoCleanupInbox) {
    emitJson({});
    return;
  }
  if (payload?.error) {
    emitJson({});
    return;
  }
  const toolName = payload?.toolCall?.name;
  if (toolName && toolName !== 'read_file') {
    emitJson({});
    return;
  }
  const args = payload?.toolCall?.args || {};
  const targetPath = args.Path || args.path || args.file_path || args.filePath || '';
  if (!isImagePath(targetPath)) {
    emitJson({});
    return;
  }

  const baseCwd = payload?.cwd || process.cwd();
  const resolvedTarget = path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.resolve(baseCwd, targetPath);

  let lst;
  try {
    lst = fs.lstatSync(resolvedTarget);
  } catch {
    emitJson({});
    return;
  }
  if (!lst.isFile() || lst.isSymbolicLink()) {
    emitJson({});
    return;
  }

  const candidateInboxDirs = new Set();
  if (path.isAbsolute(cfg.imageGuard.inboxRelativeDir)) {
    candidateInboxDirs.add(path.resolve(cfg.imageGuard.inboxRelativeDir));
  } else {
    const roots = new Set();
    if (Array.isArray(payload?.workspacePaths)) {
      for (const wp of payload.workspacePaths) if (wp) roots.add(wp);
    }
    if (payload?.cwd) roots.add(payload.cwd);
    try {
      const owned = findContractForPath(resolvedTarget);
      if (owned?.projectRoot) roots.add(owned.projectRoot);
    } catch {
      // ignore invalid contract during cleanup
    }
    for (const root of roots) {
      const dir = resolveInboxDir(root, cfg.imageGuard.inboxRelativeDir);
      if (dir) candidateInboxDirs.add(path.resolve(dir));
    }
  }

  const lexTarget = normalizeLexical(resolvedTarget);
  const realTarget = normalizeComparePath(resolvedTarget);
  let safeToDelete = false;
  for (const inboxDir of candidateInboxDirs) {
    if (!fs.existsSync(inboxDir)) continue;
    const lexInbox = normalizeLexical(inboxDir);
    const lexicalInside = lexTarget !== lexInbox && lexTarget.startsWith(`${lexInbox}/`);
    const realInside =
      isSameOrInside(resolvedTarget, inboxDir) && realTarget !== normalizeComparePath(inboxDir);
    if (lexicalInside && realInside) {
      safeToDelete = true;
      break;
    }
  }

  if (safeToDelete) {
    try {
      fs.unlinkSync(resolvedTarget);
    } catch {
      // ignore cleanup failures
    }
  }
  emitJson({});
}

function parseDurationArg(raw, targetUnit = 'hours') {
  const s = String(raw || '').trim().toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!m) throw new Error(`无效的 TTL 时长: ${raw}（示例: 30m / 12h / 1d）`);
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) throw new Error(`TTL 必须大于 0: ${raw}`);
  const unit = m[2] || (targetUnit === 'minutes' ? 'm' : 'h');
  const hours = unit.startsWith('d') ? val * 24 : unit.startsWith('h') ? val : val / 60;
  if (targetUnit === 'minutes') {
    const mins = Math.round(hours * 60 * 100) / 100;
    if (mins < 1 || mins > 10080) throw new Error(`配额 TTL 需在 1 分钟到 7 天之间: ${raw}`);
    return mins;
  }
  const roundedHours = Math.round(hours * 100) / 100;
  if (roundedHours < 0.25 || roundedHours > 720) throw new Error(`TTL 需在 15 分钟到 30 天之间: ${raw}`);
  return roundedHours;
}

function parseTokensArg(raw, { allowZero = false } = {}) {
  const s = String(raw || '').trim().toLowerCase();
  if (allowZero && /^(?:0+(?:\.0+)?k?)$/.test(s)) return 0;
  if (s.endsWith('k')) {
    const n = Number(s.slice(0, -1));
    if (Number.isFinite(n) && n > 0) return Math.round(n * 1000);
  }
  const n = Number(s);
  if (Number.isFinite(n) && n > 0) return n < 1000 ? Math.round(n * 1000) : Math.round(n);
  throw new Error(`无效的 token 数值: ${raw}`);
}

function printStatus(cfg) {
  const t = resolveThresholds(cfg);
  const out = {
    configPath: CONFIG_PATH,
    hooksPath: HOOKS_PATH,
    contextBudget: {
      enabled: cfg.contextBudget.enabled,
      activePreset: t.presetName,
      softWarnTokens: t.soft,
      hardWarnTokens: t.hard,
      warnOnInlineImage: cfg.contextBudget.warnOnInlineImage,
      availablePresets: cfg.contextBudget.presets,
    },
    imageGuard: {
      enabled: cfg.imageGuard.enabled,
      inboxRelativeDir: cfg.imageGuard.inboxRelativeDir,
      autoIgnoreInGitExclude: cfg.imageGuard.autoIgnoreInGitExclude,
      autoCleanupInbox: cfg.imageGuard.autoCleanupInbox,
      blockMainSessionReadAboveTokens: cfg.imageGuard.blockMainSessionReadAboveTokens,
    },
    handoff: {
      enabled: cfg.handoff.enabled,
      relativePath: cfg.handoff.relativePath,
      historyRelativeDir: cfg.handoff.historyRelativeDir,
      autoIgnoreInGitExclude: cfg.handoff.autoIgnoreInGitExclude,
      sniffOnSessionStart: cfg.handoff.sniffOnSessionStart,
      suggestOnHardOrInlineImage: cfg.handoff.suggestOnHardOrInlineImage,
    },
    autoAccelerate: {
      enabled: cfg.autoAccelerate.enabled,
      codegraphAutoInit: cfg.autoAccelerate.codegraphAutoInit,
      codegraphMinSourceFiles: cfg.autoAccelerate.codegraphMinSourceFiles,
      ponytailAutoInject: cfg.autoAccelerate.ponytailAutoInject,
      ponytailInjectMode: cfg.autoAccelerate.ponytailInjectMode,
      ponytailTargetTypes: cfg.autoAccelerate.ponytailTargetTypes,
      codegraphHintAutoInject: cfg.autoAccelerate.codegraphHintAutoInject,
      contractAutoInject: cfg.autoAccelerate.contractAutoInject,
    },
    contractGuard: cfg.contractGuard,
    shellGuard: cfg.shellGuard,
    advisor: cfg.advisor,
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

async function runCli(args) {
  if (args.includes('--hook')) {
    const mode = args[args.indexOf('--hook') + 1];
    const payload = readStdinJson();
    if (mode === 'pre-invocation' && Number(payload.invocationNum || 0) !== 0) {
      emitJson({});
      return;
    }
    if (mode === 'pre-tool-use') {
      const toolName = payload?.toolCall?.name;
      const toolArgs = payload?.toolCall?.args || {};
      const targetPath = toolArgs.Path || toolArgs.path || toolArgs.file_path || toolArgs.filePath || '';
      if ((toolName && toolName !== 'read_file') || !isImagePath(targetPath)) {
        emitJson({ decision: 'allow' });
        return;
      }
    }
    if (mode === 'post-tool-use') {
      const toolName = payload?.toolCall?.name;
      const toolArgs = payload?.toolCall?.args || {};
      const targetPath = toolArgs.Path || toolArgs.path || toolArgs.file_path || toolArgs.filePath || '';
      if (payload?.error || (toolName && toolName !== 'read_file') || !isImagePath(targetPath)) {
        emitJson({});
        return;
      }
    }
    const cfg = loadConfig();
    if (mode === 'pre-invocation') return handlePreInvocation(payload, cfg);
    if (mode === 'pre-tool-use') return handlePreToolUse(payload, cfg);
    if (mode === 'post-tool-use') return handlePostToolUse(payload, cfg);
    emitJson({});
    return;
  }
  const cfg = loadConfig();
  const overrides = readJsonSafe(CONFIG_PATH, {}) || {};
  const setOverride = (section, key, value) => {
    cfg[section] = cfg[section] || {};
    cfg[section][key] = value;
    overrides[section] = overrides[section] && typeof overrides[section] === 'object' && !Array.isArray(overrides[section])
      ? overrides[section]
      : {};
    overrides[section][key] = value;
  };

  let dirty = false;
  let action = 'status';
  let actionArg = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      action = 'help';
    } else if (a === '--status') {
      action = 'status';
    } else if (a === '--set-preset') {
      const p = String(args[++i] || '').toUpperCase();
      if (!['A', 'B', 'C'].includes(p)) throw new Error(`未知档位 ${p}，可选 A / B / C`);
      setOverride('contextBudget', 'preset', p);
      dirty = true;
    } else if (a === '--set-custom') {
      const soft = parseTokensArg(args[++i]);
      const hard = parseTokensArg(args[++i]);
      if (hard < soft) throw new Error('强提醒阈值必须大于等于软提醒阈值');
      setOverride('contextBudget', 'preset', 'custom');
      setOverride('contextBudget', 'custom', { softWarnTokens: soft, hardWarnTokens: hard });
      dirty = true;
    } else if (a === '--toggle-context') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('contextBudget', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-image') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('imageGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-cleanup') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('imageGuard', 'autoCleanupInbox', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-handoff') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('handoff', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-accelerate') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('autoAccelerate', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-codegraph-auto') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('autoAccelerate', 'codegraphAutoInit', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-ponytail-auto') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('autoAccelerate', 'ponytailAutoInject', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--set-ponytail-mode') {
      const m = String(args[++i] || '').toLowerCase();
      if (!['compact', 'full'].includes(m)) throw new Error('请传 compact 或 full');
      setOverride('autoAccelerate', 'ponytailInjectMode', m);
      dirty = true;
    } else if (a === '--toggle-contract-guard') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('contractGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-lane-guard') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('contractGuard', 'laneGuardEnabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-shell-guard') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('shellGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-contract-inject') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error('请传 on 或 off');
      setOverride('autoAccelerate', 'contractAutoInject', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--set-inbox') {
      const dir = String(args[++i] || '').trim();
      if (!dir) throw new Error('收件箱路径不能为空');
      setOverride('imageGuard', 'inboxRelativeDir', dir);
      dirty = true;
    } else if (a === '--set-image-threshold') {
      setOverride('imageGuard', 'blockMainSessionReadAboveTokens', parseTokensArg(args[++i], { allowZero: true }));
      dirty = true;
    } else if (a === '--set-budget') {
      const mode = String(args[++i] || '').trim().toLowerCase();
      if (!['saver', 'balanced', 'quality'].includes(mode)) {
        throw new Error(`未知预算倾向 ${mode}，可选 saver | balanced | quality`);
      }
      setOverride('advisor', 'budgetMode', mode);
      dirty = true;
    } else if (a === '--set-currency') {
      const cur = String(args[++i] || '').trim().toUpperCase();
      if (!['CNY', 'USD'].includes(cur)) throw new Error(`未知币种 ${cur}，可选 CNY | USD`);
      const nextDisplay = { ...(cfg.advisor?.display || {}), currency: cur };
      setOverride('advisor', 'display', nextDisplay);
      dirty = true;
    } else if (a === '--set-fx-rate') {
      const raw = String(args[++i] || '').trim().toLowerCase();
      let nextRate = null;
      if (!['auto', 'null', 'reset'].includes(raw)) {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 3 || n > 15) {
          throw new Error(`无效汇率 ${raw}，请传 3–15 之间的数字或 auto`);
        }
        nextRate = Math.round(n * 10000) / 10000;
      }
      const nextDisplay = { ...(cfg.advisor?.display || {}), fxRate: nextRate };
      setOverride('advisor', 'display', nextDisplay);
      dirty = true;
    } else if (a === '--set-ttl') {
      const raw = String(args[++i] || '').trim();
      let kind = '';
      let dur = '';
      if (raw.includes('=')) {
        [kind, dur] = raw.split('=').map((s) => s.trim());
      } else {
        kind = raw;
        dur = String(args[++i] || '').trim();
      }
      kind = kind.toLowerCase();
      if (kind === 'authority' || kind === 'models') {
        const hours = parseDurationArg(dur, 'hours');
        setOverride('advisor', 'authorityTtlHours', hours);
        if (overrides.advisor && 'authorityTtlDays' in overrides.advisor) delete overrides.advisor.authorityTtlDays;
      } else if (kind === 'fx' || kind === 'rate') {
        setOverride('advisor', 'fxTtlHours', parseDurationArg(dur, 'hours'));
      } else if (kind === 'quota' || kind === 'quotas') {
        setOverride('advisor', 'quotaTtlMinutes', parseDurationArg(dur, 'minutes'));
      } else {
        throw new Error(`未知 TTL 类型 ${kind || '(空)'}，可选 authority | fx | quota（示例: --set-ttl authority=12h）`);
      }
      dirty = true;
    } else if (a === '--set-channel') {
      const raw = String(args[++i] || '').trim();
      let host = '';
      let mode = '';
      if (raw.includes('=')) {
        [host, mode] = raw.split('=').map((s) => s.trim().toLowerCase());
      } else {
        host = raw.toLowerCase();
        mode = String(args[++i] || '').trim().toLowerCase();
      }
      if (!host || !/^[a-z0-9_-]+$/.test(host)) {
        throw new Error(`无效渠道名称: ${host || '(空)'}`);
      }
      if (!['subscription', 'payg', 'disabled'].includes(mode)) {
        throw new Error(`未知渠道计费模式 ${mode}，可选 subscription | payg | disabled`);
      }
      const { resolveProviders } = await import('./model-advisor.mjs');
      const nextProviders = resolveProviders({
        baseProviders: cfg.advisor?.providers,
        legacyChannels: cfg.advisor?.channels,
        legacyRelays: cfg.advisor?.relays,
        overrideChannels: { [host]: mode },
      });
      setOverride('advisor', 'providers', nextProviders);
      dirty = true;
    } else if (a === '--upsert-provider' || a === '--upsert-provider-file' || a === '--upsert-relay' || a === '--upsert-relay-file') {
      const isFile = a.endsWith('-file');
      const isRelayFlag = a.includes('-relay');
      const src = args[++i];
      if (!src) throw new Error(`${a} 需要传入供给配置 JSON 或文件路径`);
      const parsed = isFile
        ? JSON.parse(fs.readFileSync(path.resolve(src), 'utf8').replace(/^\uFEFF/, ''))
        : JSON.parse(src);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('供给配置必须是 JSON 对象');
      }
      const { sanitizeProvider, resolveProviders } = await import('./model-advisor.mjs');
      const clean = sanitizeProvider(isRelayFlag ? { ...parsed, kind: 'relay' } : parsed, isRelayFlag ? 'relay' : 'payg');
      if (!clean) throw new Error('供给配置必须提供 id 或 name');
      const list = resolveProviders({
        baseProviders: cfg.advisor?.providers,
        legacyChannels: cfg.advisor?.channels,
        legacyRelays: cfg.advisor?.relays,
      });
      const idx = list.findIndex((p) => p.id.toLowerCase() === clean.id.toLowerCase());
      if (idx >= 0) list[idx] = clean;
      else list.push(clean);
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--remove-provider' || a === '--remove-relay') {
      const id = String(args[++i] || '').trim().toLowerCase();
      if (!id) throw new Error(`${a} 需要提供供给 id`);
      const { resolveProviders } = await import('./model-advisor.mjs');
      const list = resolveProviders({
        baseProviders: cfg.advisor?.providers,
        legacyChannels: cfg.advisor?.channels,
        legacyRelays: cfg.advisor?.relays,
      }).filter((p) => p.id.toLowerCase() !== id);
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--toggle-provider' || a === '--toggle-relay') {
      const id = String(args[++i] || '').trim().toLowerCase();
      const v = String(args[++i] || '').trim().toLowerCase();
      if (!id || !['on', 'off', 'true', 'false'].includes(v)) throw new Error(`用法: ${a} <id> on|off`);
      const { resolveProviders } = await import('./model-advisor.mjs');
      const list = resolveProviders({
        baseProviders: cfg.advisor?.providers,
        legacyChannels: cfg.advisor?.channels,
        legacyRelays: cfg.advisor?.relays,
      });
      const target = list.find((p) => p.id.toLowerCase() === id);
      if (!target) throw new Error(`未找到供给源: ${id}`);
      target.enabled = v === 'on' || v === 'true';
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--list-providers') {
      action = 'list-providers';
    } else if (a === '--list-relays') {
      action = 'list-relays';
    } else if (a === '--toggle-auto-inbox') {
      throw new Error('收件箱改为显式创建，请使用 --init-inbox "<workspace>" 或 /noematic-studio-init');
    } else if (a === '--init-inbox') {
      action = 'init-inbox';
      actionArg = args[++i] || '';
    } else if (a === '--doctor') {
      action = 'doctor';
      actionArg = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : process.cwd();
    } else {
      throw new Error(`未知参数: ${a}`);
    }
  }

  if (dirty) {
    overrides.schemaVersion = overrides.schemaVersion || 1;
    writeJsonAtomic(CONFIG_PATH, overrides);
  }

  if (action === 'help') {
    process.stdout.write(
      [
        '用法: node scripts/context-guard.mjs [选项]',
        '  --status | --doctor ["<dir>"] | --list-providers | --list-relays | --init-inbox "<dir>"',
        '  --set-preset A|B|C | --set-custom <softK> <hardK>',
        '  --set-budget saver|balanced|quality | --set-currency CNY|USD | --set-fx-rate <数字|auto>',
        '  --set-ttl <authority|fx|quota>=<如 12h / 30m / 1d>',
        '  --upsert-provider-file "<json>" | --upsert-provider \'<json>\' | --toggle-provider <id> on|off | --remove-provider <id>',
        '  （兼容旧别名: --set-channel / --upsert-relay(-file) / --toggle-relay / --remove-relay）',
        '  --toggle-context|image|cleanup|handoff|accelerate|codegraph-auto|ponytail-auto|contract-guard|lane-guard|shell-guard|contract-inject on|off',
      ].join('\n') + '\n',
    );
    return;
  }

  if (action === 'list-providers' || action === 'list-relays') {
    const { resolveProviders } = await import('./model-advisor.mjs');
    const all = resolveProviders({
      baseProviders: cfg.advisor?.providers,
      legacyChannels: cfg.advisor?.channels,
      legacyRelays: cfg.advisor?.relays,
    });
    const out = action === 'list-relays' ? all.filter((p) => p.kind === 'relay') : all;
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return;
  }
  if (action === 'init-inbox') {
    const created = await ensureWorkspaceInbox(actionArg, cfg);
    process.stdout.write(`${JSON.stringify({ inboxDir: created, ok: Boolean(created) })}\n`);
    return;
  }
  if (action === 'doctor') {
    const absProject = path.resolve(actionArg || process.cwd());
    const hooks = readJsonSafe(HOOKS_PATH, {}) || {};
    const [{ runStatus: inspectGlobalSyncStatus }, { inspectHandoff }] = await Promise.all([
      import('./sync-agents.mjs'),
      import('./handoff.mjs'),
    ]);
    const l1 = inspectGlobalSyncStatus();
    const contractStatus = inspectProjectContract(absProject);
    const contract = contractStatus.contract;
    const handoff = inspectHandoff(absProject);
    const report = {
      pluginVersion: readJsonSafe(path.join(PLUGIN_ROOT, 'plugin.json'), {})?.version || 'unknown',
      projectDir: absProject,
      L1_globalCrossAgent: l1,
      L2_pluginGuards: {
        hooksEnabled: Object.fromEntries(Object.entries(hooks).map(([k, v]) => [k, v?.enabled !== false])),
        contextBudgetPreset: resolveThresholds(cfg).presetName,
        imageGuardEnabled: cfg.imageGuard.enabled,
        autoAccelerateEnabled: cfg.autoAccelerate.enabled,
        contractAutoInject: cfg.autoAccelerate.contractAutoInject,
        contractGuard: cfg.contractGuard,
        shellGuard: cfg.shellGuard,
        advisor: cfg.advisor,
      },
      L3_projectArtifacts: {
        contractExists: contractStatus.exists,
        contractValid: contractStatus.valid,
        contractErrors: contractStatus.errors,
        lockedRoles: contract?.roles || {},
        forbiddenWriteRoots: contract?.boundaries?.forbiddenWriteRoots || [],
        handoffExists: handoff.exists,
        handoffDrifted: handoff.drifted,
        pitfallsExists: fs.existsSync(path.join(resolveProjectStudioDir(absProject).dir,'PITFALLS.md')),
        codegraphExists: hasCodegraphIndex(absProject),
      },
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  printStatus(cfg);
}

try {
  await runCli(process.argv.slice(2));
} catch (err) {
  if (process.argv.includes('--hook')) {
    const mode = process.argv[process.argv.indexOf('--hook') + 1];
    emitJson(mode === 'pre-tool-use' ? { decision: 'allow' } : {});
    process.exit(0);
  }
  process.stderr.write(`${err?.message || String(err)}\n`);
  process.exit(1);
}
