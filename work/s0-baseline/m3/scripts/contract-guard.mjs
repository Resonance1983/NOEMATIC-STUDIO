#!/usr/bin/env node
import fs from 'node:fs';
import {checkPath} from '../core/workspace.mjs';
import { withLock } from './lock.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverContracts,
  findContractForPath,
  getLatestUserStepIndex,
  isSameOrInside,
  loadGlobalPolicy,
  matchAnyGlob,
  normalizeComparePath,
  normalizePosix,
  readJsonSafe,
  rememberActiveProject,
  writeJsonAtomic,
} from './contract.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(PLUGIN_ROOT, 'context-guard.config.json');

const STRAY_ROOT_FILES = new Set(['handoff.md', 'pitfalls.md']);

function loadGuardSettings() {
  const raw = readJsonSafe(CONFIG_PATH, {}) || {};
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
      if (!p) throw new Error('无效编辑目标');
      out.push(p);
    }
    return [...new Set(out)];
  }

  return [];
}

function formatExecutorHint(contract) {
  const execRole = contract?.roles?.executor;
  if (execRole?.mode === 'external_cli') {
    return `请按黄道标准派发 agy-studio-executor（契约锁定 ${execRole.cli} / ${execRole.model}，经由 cli-brain exec 执行），交付后再走独立只读审计。`;
  }
  if (execRole?.mode === 'mcp_cli') {
    return `请按黄道标准派发 agy-studio-executor（契约锁定 mcp_cli / ${execRole.model}，命令：${execRole.command}），交付后再走独立只读审计。`;
  }
  return '请按黄道标准派发 agy-studio-executor 完成实现与自测，再经独立只读审核。';
}

function handlePreToolUse(payload) {
  const settings = loadGuardSettings();
  if (!settings.enabled) {
    emitJson({ decision: 'allow' });
    return;
  }

  const toolName = payload?.toolCall?.name || '';
  const args = payload?.toolCall?.args || {};
  const targetPaths = extractTargetPaths(toolName, args, payload?.cwd);
  if (targetPaths.length === 0) {
    emitJson({decision:'force_ask',reason:'写入范围未验证'});
    return;
  }

  const cwd=path.resolve(payload?.cwd||process.cwd());
  const scoped=findContractForPath(cwd);
  for(const tp of targetPaths){
    const c=scoped??findContractForPath(tp);
    if(c)checkPath(c.projectRoot,normalizePosix(path.relative(c.projectRoot,tp)),c);
  }
  // An artifact hint cannot override the project boundary.
  const artifactDir = payload?.artifactDirectoryPath || '';
  const nonArtifactTargets = targetPaths.filter((p) => scoped || !artifactDir || !isSameOrInside(p, artifactDir));
  if (nonArtifactTargets.length === 0) {
    emitJson({ decision: 'allow' });
    return;
  }

  const contracts = discoverContracts({ payload, extraPaths: nonArtifactTargets });
  const globalPolicy = loadGlobalPolicy();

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
      forbiddenEntries.push({ root, source: '全局守卫策略 (~/.agents/global/guard-policy.json)' });
    }
    for (const c of contracts) {
      for (const root of c.boundaries?.forbiddenWriteRoots || []) {
        const resolvedRoot = path.isAbsolute(root) ? root : path.resolve(c.projectRoot, root);
        forbiddenEntries.push({ root: resolvedRoot, source: `项目契约 (${c.project})` });
      }
    }
    for (const tp of nonArtifactTargets) {
      for (const entry of forbiddenEntries) {
        if (isSameOrInside(tp, entry.root)) {
          emitJson({
            decision: 'deny',
            reason: `[AGY-Studio 写保护红线] 已拦截对只读禁止目录的写入：${tp}（命中 ${entry.source} 的 forbiddenWriteRoots: ${entry.root}）。请核对目标路径是否在正确工作仓内。`,
          });
          return;
        }
      }
    }
  }

  // 2. Stray root artifact hygiene (only blocks writing legacy root files in repos using .agents/agy-studio)
  if (
    settings.rootArtifactHygieneEnabled &&
    (toolName === 'edit_file' || toolName === 'write_file' || toolName === 'mcp_agy-fast_fast_apply_edits' || isLazyApplyEdits(toolName, args))
  ) {
    for (const tp of nonArtifactTargets) {
      const parent = path.dirname(tp);
      const baseLower = path.basename(tp).toLowerCase();
      const parentStudio = path.join(parent, '.agents', 'agy-studio');
      if (STRAY_ROOT_FILES.has(baseLower) && fs.existsSync(parentStudio)) {
        emitJson({
          decision: 'deny',
          reason: `[AGY-Studio 目录规范] 禁止在项目根目录散落 ${path.basename(tp)}，请统一写入 ${path.join(parentStudio, path.basename(tp))}。`,
        });
        return;
      }
      const normTp = normalizePosix(tp);
      if (/(?:^|\/)\.agy-images(?:\/|$)/i.test(normTp)) {
        emitJson({
          decision: 'deny',
          reason: `[AGY-Studio 目录规范] 禁止使用旧目录 .agy-images/，请统一收拢至 .agents/agy-studio/images/。`,
        });
        return;
      }
    }
  }

  // Child transcript markers do not grant write privileges.
  if (!settings.laneGuardEnabled) {
    emitJson({ decision: 'allow' });
    return;
  }

  const statePath = artifactDir
    ? path.join(artifactDir, 'scratch', '.agy_studio_lane_state.json')
    : null;
  const convId = payload?.conversationId || 'default';
  const userStep = getLatestUserStepIndex(payload?.transcriptPath);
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
        reason: `[AGY-Studio 黄道红线拦截] 主会话 Manager 不得在绿道直接修改受保护文件：${rel}（命中项目契约 protectedPaths: "${hitPattern}"）。${formatExecutorHint(contract)}`,
      });
      return;
    }

    if (matchAnyGlob(rel, contract.lanes.ignorePaths)) continue;

    const pKey = normalizeComparePath(contract.projectRoot);
    if (!byProject.has(pKey)) {
      byProject.set(pKey, { contract, files: new Set() });
    }
    byProject.get(pKey).files.add(process.platform==='win32'?rel.toLowerCase():rel);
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
        reason: `[AGY-Studio 绿道文件数超限拦截] 本轮主会话拟修改 ${merged.size} 个源码文件（已超项目契约绿道上限 greenMaxFiles=${maxFiles}：${[...merged].slice(0, 6).join(', ')}）。${formatExecutorHint(contract)}`,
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
    writeJsonAtomic(statePath, allState);
  }

  emitJson({ decision: 'allow' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--hook')) {
      const payload = readStdinJson();
      const dir = payload?.artifactDirectoryPath;
      if (!dir || !loadGuardSettings().enabled || !loadGuardSettings().laneGuardEnabled) handlePreToolUse(payload);
      else {
        try {
          const scratch = path.join(dir,'scratch');
          fs.mkdirSync(scratch,{recursive:true});
          await withLock(path.join(scratch,'.agy-lanes-lock'),{staleMs:15000,waitMs:4000,busyMessage:'文件计数忙，请重试'},()=>handlePreToolUse(payload));
        } catch(e) { emitJson({decision:'deny',reason:e.message}); }
      }
    } else {
      process.stdout.write(`${JSON.stringify(loadGuardSettings(), null, 2)}\n`);
    }
  } catch (error) {
    emitJson(error.code === 'INVALID_PROJECT_CONTRACT'
      ? { decision: 'deny', reason: `${error.message}。请先修复契约并运行 contract.mjs validate。` }
      : { decision:'deny',reason:'无法验证写入范围' });
  }
}
