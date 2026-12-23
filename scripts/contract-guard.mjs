#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverContracts,
  findContractForPath,
  getLatestUserStepIndex,
  isSameOrInside,
  isSubagentForExemption,
  loadGlobalPolicy,
  matchAnyGlob,
  normalizeComparePath,
  normalizePosix,
  readJsonSafe,
  rememberActiveProject,
  resolveProjectStudioDir,
  writeJsonAtomic,
} from './contract.mjs';
import { loadGuardConfig } from './runtime-config.mjs';
import { resolveLang, t } from './i18n.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

const STRAY_ROOT_FILES = new Set(['handoff.md', 'pitfalls.md']);

function loadGuardSettings(raw = loadGuardConfig()) {
  const cg = raw.contractGuard || {};
  return {
    enabled: cg.enabled !== false,
    laneGuardEnabled: cg.laneGuardEnabled !== false,
    forbiddenRootsEnabled: cg.forbiddenRootsEnabled !== false,
    rootArtifactHygieneEnabled: cg.rootArtifactHygieneEnabled !== false,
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

function emitJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function isLazyApplyEdits(toolName, args) {
  if (toolName !== 'call_mcp_tool') return false;
  const nestedTool = String(args?.ToolName || args?.toolName || '');
  return nestedTool === 'apply_edits' || nestedTool === 'mcp_agy-fast_fast_apply_edits';
}

function extractTargetPaths(toolName, args, fallbackCwd) {
  let effectiveTool = toolName;
  let effectiveArgs = args;
  if (toolName === 'call_mcp_tool') {
    if (!isLazyApplyEdits(toolName, args)) return [];
    effectiveTool = 'apply_edits';
    effectiveArgs = args?.Arguments ?? args?.arguments ?? args?.Params ?? args?.params ?? {};
    if (typeof effectiveArgs === 'string') {
      try {
        effectiveArgs = JSON.parse(effectiveArgs);
      } catch {
        effectiveArgs = {};
      }
    }
  }

  const baseCwd = effectiveArgs?.cwd || fallbackCwd || process.cwd();
  const resolveOne = (p) => {
    if (!p || typeof p !== 'string') return '';
    return path.isAbsolute(p) ? path.resolve(p) : path.resolve(baseCwd, p);
  };

  if (effectiveTool === 'edit_file' || effectiveTool === 'write_file') {
    const single = resolveOne(effectiveArgs?.Path || effectiveArgs?.path || '');
    return single ? [single] : [];
  }

  if (effectiveTool === 'mcp_agy-fast_fast_apply_edits' || effectiveTool === 'apply_edits') {
    if (effectiveArgs?.dryRun === true || effectiveArgs?.dry_run === true) return [];
    let edits = effectiveArgs?.edits;
    if (typeof edits === 'string') {
      try {
        edits = JSON.parse(edits);
      } catch {
        edits = [];
      }
    }
    if (!Array.isArray(edits)) return [];
    const out = [];
    for (const item of edits) {
      const p = resolveOne(item?.path || item?.Path || '');
      if (p) out.push(p);
    }
    return [...new Set(out)];
  }

  return [];
}

function formatExecutorHint(contract, lang) {
  const execRole = contract?.roles?.executor;
  if (execRole?.mode === 'external_cli') {
    return t('contractGuard.execExternal', { cli: execRole.cli, model: execRole.model }, lang);
  }
  if (execRole?.mode === 'mcp_cli') {
    return t('contractGuard.execMcp', { model: execRole.model, command: execRole.command }, lang);
  }
  return t('contractGuard.execDefault', {}, lang);
}

function handlePreToolUse(payload) {
  const rawCfg = loadGuardConfig();
  const settings = loadGuardSettings(rawCfg);
  if (!settings.enabled) {
    emitJson({ decision: 'allow' });
    return;
  }
  const lang = resolveLang({ configLanguage: rawCfg.advisor?.display?.language });

  const toolName = payload?.toolCall?.name || '';
  const args = payload?.toolCall?.args || {};
  const targetPaths = extractTargetPaths(toolName, args, payload?.cwd);
  if (targetPaths.length === 0) {
    emitJson({ decision: 'allow' });
    return;
  }

  // Never block writes inside Antigravity artifact dir or scratch
  const artifactDir = payload?.artifactDirectoryPath || '';
  const nonArtifactTargets = targetPaths.filter((p) => !artifactDir || !isSameOrInside(p, artifactDir));
  if (nonArtifactTargets.length === 0) {
    emitJson({ decision: 'allow' });
    return;
  }

  const contracts = discoverContracts({ payload, extraPaths: nonArtifactTargets });
  const globalPolicy = loadGlobalPolicy();
  if(!contracts.length&&!globalPolicy.forbiddenWriteRoots.length){emitJson({decision:'allow'});return;}

  // Remember active contract project when target falls inside one
  for (const tp of nonArtifactTargets) {
    const owned = findContractForPath(tp);
    if (owned && artifactDir) {
      rememberActiveProject(artifactDir, owned.projectRoot);
      break;
    }
  }

  // 1. Forbidden write roots (applies to BOTH Manager AND Subagents!)
  if (settings.forbiddenRootsEnabled) {
    const forbiddenEntries = [];
    for (const root of globalPolicy.forbiddenWriteRoots) {
      forbiddenEntries.push({ root, source: t('contractGuard.globalPolicySource', {}, lang) });
    }
    for (const c of contracts) {
      for (const root of c.boundaries?.forbiddenWriteRoots || []) {
        const resolvedRoot = path.isAbsolute(root) ? root : path.resolve(c.projectRoot, root);
        forbiddenEntries.push({ root: resolvedRoot, source: t('contractGuard.projectContractSource', { project: c.project }, lang) });
      }
    }
    for (const tp of nonArtifactTargets) {
      for (const entry of forbiddenEntries) {
        if (isSameOrInside(tp, entry.root)) {
          emitJson({
            decision: 'deny',
            reason: t('contractGuard.forbiddenWrite', { target: tp, source: entry.source, root: entry.root }, lang),
          });
          return;
        }
      }
    }
  }

  // 2. Stray root artifact hygiene (only blocks writing root handoff/pitfalls files in repos using .agents/noematic-studio)
  if (
    settings.rootArtifactHygieneEnabled &&
    (toolName === 'edit_file' || toolName === 'write_file' || toolName === 'mcp_agy-fast_fast_apply_edits' || isLazyApplyEdits(toolName, args))
  ) {
    for (const tp of nonArtifactTargets) {
      const parent = path.dirname(tp);
      const baseLower = path.basename(tp).toLowerCase();
      const parentStudio = resolveProjectStudioDir(parent).dir;
      if (STRAY_ROOT_FILES.has(baseLower) && fs.existsSync(parentStudio)) {
        emitJson({
          decision: 'deny',
          reason: t('contractGuard.strayRoot', { file: path.basename(tp), expected: path.join(parentStudio, path.basename(tp)) }, lang),
        });
        return;
      }
    }
  }

  // 3. Lane guardrails (Main Manager session ONLY — never block Executor subagents!)
  if (!settings.laneGuardEnabled || isSubagentForExemption(payload)) {
    emitJson({ decision: 'allow' });
    return;
  }

  const statePath = artifactDir
    ? path.join(artifactDir, 'scratch', '.noematic_studio_lane_state.json')
    : null;
  const convId = payload?.conversationId || 'default';
  const userStep = getLatestUserStepIndex(payload?.transcriptPath || payload?.transcript_path);
  const turnKey = `${convId}#u${userStep}`;
  const allState = statePath ? readJsonSafe(statePath, {}) || {} : {};

  // Group edited source files per project contract
  const byProject = new Map();
  for (const tp of nonArtifactTargets) {
    const contract = findContractForPath(tp);
    if (!contract || !contract.lanes?.enabled) continue;
    const rel = normalizePosix(path.relative(contract.projectRoot, tp));
    if (!rel || rel.startsWith('..')) continue;

    // 3a. Protected path check (takes precedence over ignorePaths!)
    const hitPattern = matchAnyGlob(rel, contract.lanes.protectedPaths);
    if (hitPattern && contract.lanes.onProtectedPath !== 'allow') {
      const rawDecision = contract.lanes.onProtectedPath || 'deny';
      const decision = ['deny', 'ask', 'force_ask', 'allow'].includes(rawDecision) ? rawDecision : 'deny';
      emitJson({
        decision,
        reason: t('contractGuard.protectedPath', { rel, pattern: hitPattern, hint: formatExecutorHint(contract, lang) }, lang),
      });
      return;
    }

    if (matchAnyGlob(rel, contract.lanes.ignorePaths)) continue;

    const pKey = normalizeComparePath(contract.projectRoot);
    if (!byProject.has(pKey)) {
      byProject.set(pKey, { contract, files: new Set() });
    }
    byProject.get(pKey).files.add(rel);
  }

  // 3b. Green-lane max file count check (per turn, per project)
  let stateDirty = false;
  for (const [pKey, entry] of byProject.entries()) {
    const { contract, files } = entry;
    const maxFiles = Math.max(1, Number(contract.lanes.greenMaxFiles || 3));
    const bucketKey = `${turnKey}::${pKey}`;
    const prevList = Array.isArray(allState[bucketKey]) ? allState[bucketKey] : [];
    const merged = new Set(prevList);
    for (const f of files) merged.add(f);

    if (merged.size > maxFiles && contract.lanes.onExceedGreenMaxFiles !== 'allow') {
      const rawDecision = contract.lanes.onExceedGreenMaxFiles || 'deny';
      const decision = ['deny', 'ask', 'force_ask', 'allow'].includes(rawDecision) ? rawDecision : 'deny';
      emitJson({
        decision,
        reason: t('contractGuard.exceedGreenMax', {
          count: merged.size,
          max: maxFiles,
          files: [...merged].slice(0, 6).join(', '),
          hint: formatExecutorHint(contract, lang),
        }, lang),
      });
      return;
    }

    allState[bucketKey] = [...merged];
    stateDirty = true;
  }

  if (stateDirty && statePath) {
    // Keep state compact (retain last 20 turn buckets)
    const keys = Object.keys(allState);
    if (keys.length > 20) {
      for (const k of keys.slice(0, keys.length - 20)) delete allState[k];
    }
    try {
      writeJsonAtomic(statePath, allState);
    } catch {
      // non-fatal
    }
  }

  emitJson({ decision: 'allow' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--hook')) {
      const payload = readStdinJson();
      handlePreToolUse(payload);
    } else {
      process.stdout.write(`${JSON.stringify(loadGuardSettings(), null, 2)}\n`);
    }
  } catch (error) {
    emitJson(error.code === 'INVALID_PROJECT_CONTRACT'
      ? { decision: 'deny', reason: t('contractGuard.invalidContract', { message: error.message }, resolveLang()) }
      : { decision: 'allow' });
  }
}
