#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let findContractForPath, isMainSessionForInjection, isSameOrInside, isSubagentForExemption,
  normalizeComparePath, normalizePosix, readFileTailUtf8, readJsonSafe, writeJsonAtomic;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
const BASELINE_TOKENS = 45000;

const FALLBACK_PRESET_B = { label: '均衡档（默认推荐）', softWarnTokens: 150000, hardWarnTokens: 220000 };

export function resolveThresholds(cfg) {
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

export function resolveInboxDir(workspacePath, inboxRelativeDir) {
  if (!workspacePath) return null;
  if (path.isAbsolute(inboxRelativeDir)) return inboxRelativeDir;
  return path.join(workspacePath, inboxRelativeDir);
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
  const empty = { liveContextTokens: 0, lastInputTokens: 0, lastCacheReadTokens: 0, latestInlineImageStep: -1, hasHistoricalInlineImage: false, latestPlannerSeen: false, tokensKnown: false };
  const scan = (content) => {
    const res = { ...empty, foundLatestUser: false };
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

  if (!transcriptPath || !fs.existsSync(transcriptPath)) return empty;
  try {
    const tail = readFileTailUtf8(transcriptPath, 262144);
    let res = scan(tail.text);
    const needFull = tail.isPartial && (!res.latestPlannerSeen || (needHistory && !res.foundLatestUser) || (needHistory && !res.hasHistoricalInlineImage && res.liveContextTokens >= historyAboveTokens));
    if (needFull) res = scan(fs.readFileSync(transcriptPath, 'utf8'));
    const { foundLatestUser: _ignored, ...out } = res;
    return out;
  } catch {
    return empty;
  }
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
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

function handlePreInvocation(payload, cfg, lang, t) {
  if (Number(payload.invocationNum || 0) !== 0 || !isMainSessionForInjection(payload)) {
    emitJson({});
    return;
  }
  const modelNotices = [];
  const userMarkdownNotices = [];
  const { presetName, soft, hard } = resolveThresholds(cfg);
  const [presetKey] = presetName.split(' ');
  const preset = presetKey === 'custom' ? t('ctxPresetCustom', {}, lang)
    : ['A', 'B', 'C'].includes(presetKey) && /[省均宽]/.test(presetName)
      ? t(`ctxPreset${presetKey}`, {}, lang) : presetName;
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
          ? t('ctxHardExtraImage', {}, lang)
          : t('ctxHardExtra', {}, lang)
        : '';
      userMarkdownNotices.push(
        t('ctxHard', { live: formatK(live), mult, preset, hard: formatK(hard), extra: handoffExtra }, lang),
      );
    } else if (live >= soft && next.bucket === 'none') {
      next.bucket = 'soft';
      const handoffExtra =
        suggestHandoff && metrics.hasHistoricalInlineImage
          ? t('ctxSoftExtra', {}, lang)
          : '';
      userMarkdownNotices.push(
        t('ctxSoft', { live: formatK(live), mult, preset, soft: formatK(soft), extra: handoffExtra }, lang),
      );
    }

    if (
      cfg.contextBudget.warnOnInlineImage &&
      metrics.latestInlineImageStep >= 0 &&
      metrics.latestInlineImageStep > (next.warnedImageStep ?? -1)
    ) {
      next.warnedImageStep = metrics.latestInlineImageStep;
      const handoffHint = suggestHandoff
        ? t('ctxImageHandoff', {}, lang)
        : '';
      const cleanupTip = cfg.imageGuard.autoCleanupInbox
        ? t('ctxImageCleanup', {}, lang)
        : '';
      userMarkdownNotices.push(
        t('ctxImageNotice', { inbox: cfg.imageGuard.inboxRelativeDir, cleanup: cleanupTip, handoff: handoffHint }, lang),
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

function handlePreToolUse(payload, cfg, lang, t) {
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
    ? t('ctxDenyCleanup', {}, lang)
    : '';
  const ctxNote =
    metrics.liveContextTokens > 0
      ? t('ctxDenyLive', { live: formatK(metrics.liveContextTokens) }, lang)
      : t('ctxDenyDefault', {}, lang);
  emitJson({
    decision: 'deny',
    reason: t('ctxDeny', { context: ctxNote, inbox: cfg.imageGuard.inboxRelativeDir, cleanup: cleanupHint }, lang),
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
      if (payload?.error || (toolName && toolName !== 'read_file') || !isImagePath(targetPath)) {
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
    if (!['pre-invocation', 'pre-tool-use', 'post-tool-use'].includes(mode)) return emitJson({});
    ({ findContractForPath, isMainSessionForInjection, isSameOrInside, isSubagentForExemption,
      normalizeComparePath, normalizePosix, readFileTailUtf8, readJsonSafe, writeJsonAtomic } = await import('./contract.mjs'));
    const { loadGuardConfig } = await import('./runtime-config.mjs');
    const { resolveLang, t } = await import('./i18n.mjs');
    const cfg = loadGuardConfig();
    const lang = resolveLang({ configLanguage: cfg.advisor?.display?.language });
    if (mode === 'pre-invocation') return handlePreInvocation(payload, cfg, lang, t);
    if (mode === 'pre-tool-use') return handlePreToolUse(payload, cfg, lang, t);
    if (mode === 'post-tool-use') return handlePostToolUse(payload, cfg);
    emitJson({});
    return;
  }
  const { runConfigCli } = await import('./config-cli.mjs');
  await runConfigCli(args);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((err) => {
    if (process.argv.includes('--hook')) {
      const mode = process.argv[process.argv.indexOf('--hook') + 1];
      emitJson(mode === 'pre-tool-use' ? { decision: 'allow' } : {});
      process.exit(0);
    }
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
