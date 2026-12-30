#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  direct, emitJson, inspectPreWorkGate, isSameOrInside, isSubagentForExemption, loadGuardConfig,
  matchAnyGlob, normalizeComparePath, normalizePosix, readStdinJson, resolveProjectStudioDir,
} from './core.mjs';
import { discoverContracts, loadGlobalPolicy, rememberActiveProject } from './contract.mjs';
import { resolveLang, t } from './i18n.mjs';

const STRAY_ROOT_FILES = new Set(['handoff.md', 'pitfalls.md']);
const DECISION_RANK = { allow: 0, ask: 1, force_ask: 2, deny: 3 };

export function loadGuardSettings(raw = loadGuardConfig()) {
  const cg = raw.contractGuard || {};
  return {
    enabled: cg.enabled !== false,
    preWorkGateEnabled: cg.preWorkGateEnabled !== false,
    protectedPathsEnabled: cg.protectedPathsEnabled !== false,
    forbiddenRootsEnabled: cg.forbiddenRootsEnabled !== false,
    rootArtifactHygieneEnabled: cg.rootArtifactHygieneEnabled !== false,
  };
}

function isLazyApplyEdits(toolName, args) {
  if (toolName !== 'call_mcp_tool') return false;
  const nestedTool = String(args?.ToolName || args?.toolName || '');
  return nestedTool === 'apply_edits' || nestedTool === 'mcp_agy-fast_fast_apply_edits';
}

function extractTargetPaths(toolName, args, payload) {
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

  const baseCwd = effectiveArgs?.cwd || payload?.cwd || payload?.workspacePaths?.[0] || process.cwd();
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
  const allow = { decision: 'allow' };
  if (!settings.enabled) return allow;
  const lang = resolveLang({ configLanguage: rawCfg.advisor?.display?.language });
  const artifactDir = payload?.artifactDirectoryPath;
  const targets = extractTargetPaths(payload?.toolCall?.name, payload?.toolCall?.args, payload)
    .filter((target) => !isSameOrInside(target, artifactDir));
  if (!targets.length) return allow;

  const canonicalTargets = targets.map(normalizeComparePath);
  const contracts = discoverContracts({ payload, extraPaths: [...targets, ...canonicalTargets] });
  const globalPolicy = loadGlobalPolicy();

  // Pick the nearest containing contract for each target, including nested projects.
  const nearestFirst = contracts.map((contract) => ({ contract, root: normalizeComparePath(contract.projectRoot) }))
    .sort((a, b) => b.root.length - a.root.length);
  const ownedTargets = [];
  for (const [index, target] of canonicalTargets.entries()) {
    const owner = nearestFirst.find(({ root }) => target === root || target.startsWith(`${root}/`));
    if (owner) {
      ownedTargets.push({
        contract: owner.contract,
        rel: target.slice(owner.root.length + 1),
        lexicalRel: normalizePosix(path.relative(owner.contract.projectRoot, targets[index])),
      });
    }
  }
  rememberActiveProject(artifactDir, ownedTargets[0]?.contract.projectRoot);

  if (settings.forbiddenRootsEnabled) {
    const forbiddenEntries = globalPolicy.forbiddenWriteRoots.map((root) => ({
      root, source: t('contractGuard.globalPolicySource', {}, lang),
    }));
    for (const contract of contracts) {
      const source = t('contractGuard.projectContractSource', { project: contract.project }, lang);
      for (const forbidden of contract.boundaries.forbiddenWriteRoots) {
        forbiddenEntries.push({ root: path.resolve(contract.projectRoot, forbidden), source });
      }
    }
    for (const target of targets) {
      const entry = forbiddenEntries.find(({ root }) => isSameOrInside(target, root));
      if (entry) {
        return {
          decision: 'deny',
          reason: t('contractGuard.forbiddenWrite', { target, ...entry }, lang),
        };
      }
    }
  }

  if (settings.rootArtifactHygieneEnabled) {
    for (const target of targets) {
      const file = path.basename(target);
      if (!STRAY_ROOT_FILES.has(file.toLowerCase())) continue;
      const studioDir = resolveProjectStudioDir(path.dirname(target)).dir;
      if (fs.existsSync(studioDir)) {
        return {
          decision: 'deny',
          reason: t('contractGuard.strayRoot', { file, expected: path.join(studioDir, file) }, lang),
        };
      }
    }
  }

  if (!ownedTargets.length || isSubagentForExemption(payload)) return allow;

  if (settings.preWorkGateEnabled) {
    const transcriptPath = payload?.transcriptPath || payload?.transcript_path;
    const gates = new Map();
    for (const { contract, rel } of ownedTargets) {
      const { enabled, marker, ignorePaths } = contract.preWorkGate;
      if (!enabled || matchAnyGlob(rel, ignorePaths)) continue;
      if (!gates.has(marker)) gates.set(marker, inspectPreWorkGate(transcriptPath, { marker }));
      const gate = gates.get(marker);
      if (gate.available && !gate.confirmed) {
        const key = gate.reason === 'declined_option' ? 'contractGuard.preWorkGateDeclined' : 'contractGuard.preWorkGateBlocked';
        return { decision: 'deny', reason: t(key, { marker, rel }, lang) };
      }
    }
  }

  let strictest = allow;
  if (settings.protectedPathsEnabled) {
    for (const { contract, rel, lexicalRel } of ownedTargets) {
      const { protectedPaths, onProtectedPath } = contract.boundaries;
      if (DECISION_RANK[onProtectedPath] <= DECISION_RANK[strictest.decision]) continue;
      const pattern = matchAnyGlob(rel, protectedPaths) || matchAnyGlob(lexicalRel, protectedPaths);
      if (!pattern) continue;
      strictest = {
        decision: onProtectedPath,
        reason: t('contractGuard.protectedPath', { rel, pattern, hint: formatExecutorHint(contract, lang) }, lang),
      };
      if (onProtectedPath === 'deny') return strictest;
    }
  }

  return strictest;
}

if (direct(import.meta.url)) {
  try {
    if (process.argv.includes('--hook')) {
      emitJson(handlePreToolUse(readStdinJson()));
    } else {
      process.stdout.write(`${JSON.stringify(loadGuardSettings(), null, 2)}\n`);
    }
  } catch (error) {
    emitJson(error.code === 'INVALID_PROJECT_CONTRACT'
      ? { decision: 'deny', reason: t('contractGuard.invalidContract', { message: error.message }, resolveLang()) }
      : { decision: 'allow' });
  }
}
