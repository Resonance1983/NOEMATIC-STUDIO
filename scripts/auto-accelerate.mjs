#!/usr/bin/env node
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverContracts, extractPathsFromText, rememberActiveProject } from './contract.mjs';
import { hasCodegraphIndex } from './codegraph-index.mjs';
import { buildPiggybackAuditBlock, PENDING_VERIFY_MARKER } from './verify-queue.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
import {loadGuardConfig,globalPath} from './runtime-config.mjs';
const DATA_DIR = path.resolve(
  process.env.NOEMATIC_STUDIO_DATA ||
    process.env.PLUGIN_DATA ||
    globalPath(),
);
const PONYTAIL_CACHE_PATH = path.join(DATA_DIR, 'ponytail.json');

const PONYTAIL_MARKER = '[Noematic Studio Ponytail]';
const INJECT_PONYTAIL_TAG = '[INJECT-PONYTAIL]';
const NO_PONYTAIL_TAG = '[NO-PONYTAIL]';
const CODEGRAPH_MARKER = '[Noematic Studio CodeGraph]';
const CONTRACT_MARKER = '[Noematic Studio Contract]';

const ROLE_BY_TYPENAME = {
  'noematic-studio-executor': 'executor',
  'noematic-studio-auditor': 'auditor',
  'noematic-studio-architect': 'architect',
  'noematic-studio-tester': 'tester',
};

const NON_ENGINEERING_SUBAGENTS = new Set(['research', 'browser', 'image-generator']);

const DEFAULT_AUTO_ACCELERATE = {
  enabled: true,
  codegraphAutoInit: false,
  codegraphMinSourceFiles: 5,
  ponytailAutoInject: true,
  ponytailInjectMode: 'compact',
  ponytailTargetTypes: [
    'noematic-studio-executor',
    'noematic-studio-architect',
    'noematic-studio-tester',
  ],
  codegraphHintAutoInject: true,
  contractAutoInject: true,
};

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function loadAutoAccelerateConfig() {
  const raw = loadGuardConfig();
  const aa = raw.autoAccelerate || {};
  return {
    ...DEFAULT_AUTO_ACCELERATE,
    ...aa,
    ponytailTargetTypes: Array.isArray(aa.ponytailTargetTypes)
      ? aa.ponytailTargetTypes
      : DEFAULT_AUTO_ACCELERATE.ponytailTargetTypes,
  };
}

function stripFrontmatter(markdown) {
  return String(markdown || '')
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '')
    .trim();
}

export function buildPonytailBlock(mode = 'compact') {
  const cache = readJsonSafe(PONYTAIL_CACHE_PATH, null);
  const rev = typeof cache?.revision === 'string' && cache.revision.length >= 7 ? cache.revision.slice(0, 7) : '';
  const revTag = rev ? ` (upstream ${rev})` : '';
  const rawDoc = cache?.docs?.['skills/ponytail/SKILL.md'];

  if (mode === 'full' && typeof rawDoc === 'string' && rawDoc.trim().length > 0) {
    return `${PONYTAIL_MARKER}${revTag}\n${stripFrontmatter(rawDoc)}`;
  }

  return [
    `${PONYTAIL_MARKER}${revTag} 最小完整改动铁律：`,
    '1. 选型顺位：无需存在则不写 → 复用本项目已有实现/模式 → 标准库或平台原生能力 → 已有依赖 → 最小完整实现。',
    '2. 绝不缩水范围：改前查全受影响调用方/测试/夹具/配置/导出并同步修齐；绝不削减边界校验、防丢数错误处理与用户明确需求。',
    '3. 拒绝过度工程：不加无需求抽象、多余包装、预设开关或“以防万一”代码；仅在代码看不出原因处写单行注释；新增非平凡逻辑须补最小单测或断言自检。',
    '4. 交付末尾附 1–2 行：明确列出跳过的检查项与需知风险。',
  ].join('\n');
}

function findCodegraphProject(payload) {
  const candidates = [];
  if (payload?.cwd) candidates.push(payload.cwd);
  if (Array.isArray(payload?.workspacePaths)) {
    for (const wp of payload.workspacePaths) {
      if (wp) candidates.push(wp);
    }
  }
  const home = path.resolve(homedir());
  const seen = new Set();
  for (const raw of candidates) {
    let cur = path.resolve(raw);
    for (let depth = 0; depth < 8; depth++) {
      const key = process.platform === 'win32' ? cur.toLowerCase() : cur;
      const homeKey = process.platform === 'win32' ? home.toLowerCase() : home;
      if (key === homeKey || seen.has(key)) break;
      seen.add(key);
      if (hasCodegraphIndex(cur)) {
        return cur;
      }
      if (fs.existsSync(path.join(cur, '.git'))) break;
      const parent = path.dirname(cur);
      if (!parent || parent === cur) break;
      cur = parent;
    }
  }
  return null;
}

function buildCodegraphBlock(projectRoot, isReadOnlyAuditor) {
  const scriptPath = path.join(PLUGIN_ROOT, 'scripts', 'upstreams.mjs');
  if (isReadOnlyAuditor) {
    return `${CODEGRAPH_MARKER} 已检测到本地代码图谱（projectPath: ${projectRoot}）。核对调用方与影响面时，优先调用 MCP 工具 codegraph_explore（传入 projectPath），再用 read_file 核实具体行号。`;
  }
  return `${CODEGRAPH_MARKER} 已检测到本地代码图谱（projectPath: ${projectRoot}）。改公共接口、重构或查调用方影响面时，优先用 codegraph_explore（无 MCP 时运行：node "${scriptPath}" graph explore "${projectRoot}" "<查询>"），再用 read_file 核对原文件。`;
}

function findRootFromCandidates(candidates, requireQueueFile = false) {
  const seen = new Set();
  for (const raw of candidates) {
    let cur;
    try {
      const normalizedRaw = String(raw).startsWith('file://') ? fileURLToPath(String(raw)) : String(raw);
      cur = path.resolve(normalizedRaw);
      if (fs.existsSync(cur) && fs.statSync(cur).isFile()) {
        cur = path.dirname(cur);
      } else if (!fs.existsSync(cur) && path.extname(cur)) {
        cur = path.dirname(cur);
      }
    } catch {
      continue;
    }
    for (let depth = 0; depth < 12; depth++) {
      const key = process.platform === 'win32' ? cur.toLowerCase() : cur;
      if (seen.has(key)) break;
      seen.add(key);
      const hasQueue = fs.existsSync(path.join(cur, '.agents', 'noematic-studio', 'pending-verifications.json'));
      if (requireQueueFile) {
        if (hasQueue) return cur;
      } else if (
        hasQueue ||
        fs.existsSync(path.join(cur, '.agents', 'noematic-studio')) ||
        fs.existsSync(path.join(cur, '.git'))
      ) {
        return cur;
      }
      const parent = path.dirname(cur);
      if (!parent || parent === cur) break;
      cur = parent;
    }
  }
  return null;
}

function findTargetProjectRoot(primaryContract, payload, prompt) {
  if (primaryContract?.projectRoot) return primaryContract.projectRoot;
  const trustedCandidates = [
    ...(Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : []),
    ...(payload?.cwd ? [payload.cwd] : []),
  ].filter(Boolean);
  const trustedRoot = findRootFromCandidates(trustedCandidates, false);
  if (trustedRoot) return trustedRoot;
  // Prompt text is untrusted; only accept a fallback root if it actually holds a verify queue file.
  return findRootFromCandidates(extractPathsFromText(prompt).filter(Boolean), true);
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

function buildContractBlock(contract, roleKey, { hostPreaudit = false } = {}) {
  // Note: contract.manager.* policies are Manager-only and MUST NEVER be injected into subagents.
  const roleSpec = roleKey ? contract?.roles?.[roleKey] : null;
  const lines = [`${CONTRACT_MARKER} 项目 ${contract.project}（${contract.projectRoot}）硬契约：`];
  if (hostPreaudit) {
    lines.push(
      '1. 当前为 [HOST-PREAUDIT-ONLY] 宿主只读初审模式：本子代理无 Shell 权限，仅按契约边界执行静态核查，最终裁决仍由 Manager 按契约外部/MCP 大脑完成。',
    );
  } else if (roleSpec?.mode === 'external_cli') {
    const cliBrainScript = path.join(PLUGIN_ROOT, 'scripts', 'cli-brain.mjs');
    const subCmd = roleKey === 'auditor' ? 'audit' : 'exec';
    const ioFlag = subCmd === 'audit' ? '--input "<bundle.txt>"' : '--prompt-file "<task.md>"';
    lines.push(
      `1. 已批准真实大脑：必须通过统一包装器调用外部 CLI ${roleSpec.cli}，锁定模型 ${roleSpec.model}（严禁静默降级或绕开直接由宿主模型替代）。`,
      `2. 唯一安全调用命令：cli-brain ${subCmd} --project "${contract.projectRoot}" ${ioFlag}（若 PATH 未生效则运行：node "${cliBrainScript}" ${subCmd} --project "${contract.projectRoot}" ${ioFlag}）。`,
      '3. 禁止使用 PowerShell 管道向 claude/codex 传大文本，禁止对 claude -p 使用 --permission-mode plan；外部 CLI 不可用时必须暂停向 Manager 报备。',
    );
  } else if (roleSpec?.mode === 'mcp_cli') {
    lines.push(
      `1. 已批准真实大脑（mcp_cli）：锁定模型 ${roleSpec.model}（严禁静默降级）。`,
      `2. 指定调用方式：优先调用对应只读 MCP 工具或执行命令：${roleSpec.command}；不可用时须向 Manager 报备。`,
    );
  } else if (roleSpec?.hostModel) {
    lines.push(`1. 已批准模型档位：${roleSpec.hostModel}。`);
  }
  const forbidden = contract?.boundaries?.forbiddenWriteRoots || [];
  if (forbidden.length > 0) {
    lines.push(`- 严禁写入以下只读保护目录：${forbidden.join('、')}。`);
  }
  if (contract?.git?.allowPush === false) {
    lines.push('- 禁止执行 git push。');
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

function prepareSubagent(args, payload, cfg) {
  const typeName = String(args.TypeName || args.typeName || '').trim();
  const promptKey = Object.prototype.hasOwnProperty.call(args, 'Prompt')
    ? 'Prompt'
    : Object.prototype.hasOwnProperty.call(args, 'prompt')
      ? 'prompt'
      : 'Prompt';
  const prompt = String(args[promptKey] || '');

  const normType = typeName.toLowerCase();
  if (!typeName || !prompt || NON_ENGINEERING_SUBAGENTS.has(normType)) {
    return {};
  }

  const roleKey = ROLE_BY_TYPENAME[normType] || (/(?:audit|review)/i.test(typeName) ? 'auditor' : '');
  const primaryContract = (discoverContracts({ text: prompt })[0] || discoverContracts({ payload })[0]) ?? null;

  const hostPreaudit = /\[HOST-PREAUDIT-ONLY\]/i.test(prompt);

  // Catch impossible routing: noematic-studio-auditor has commandExecutionPolicy: 'off', so it CANNOT run external_cli or mcp_cli shell commands!
  const auditorSpec = primaryContract?.roles?.auditor;
  if (
    cfg.contractAutoInject !== false &&
    ROLE_BY_TYPENAME[normType] === 'auditor' &&
    (auditorSpec?.mode === 'external_cli' || auditorSpec?.mode === 'mcp_cli') &&
    !hostPreaudit
  ) {
    if (auditorSpec.mode === 'external_cli') {
      const cliBrainScript = path.join(PLUGIN_ROOT, 'scripts', 'cli-brain.mjs');
      return {
        reason: `[Noematic Studio 契约拦截] 项目 ${primaryContract.project} 锁定独立审计大脑为外部 CLI（${auditorSpec.cli} / ${auditorSpec.model}），但 noematic-studio-auditor 子代理禁用 Shell 无法调用外部 CLI。请由 Manager 直接运行：cli-brain audit --project "${primaryContract.projectRoot}" --input "<审计包文件>"（或 node "${cliBrainScript}" audit ...）；若仅需宿主辅助初审，请在 Prompt 中注明 [HOST-PREAUDIT-ONLY]。`,
      };
    }
    return {
      reason: `[Noematic Studio 契约拦截] 项目 ${primaryContract.project} 锁定独立审计大脑为 mcp_cli（${auditorSpec.model}），但 noematic-studio-auditor 子代理禁用 Shell 无法运行命令行：${auditorSpec.command}。请由 Manager 直接调用对应只读 MCP 工具或运行该命令；若仅需宿主辅助初审，请在 Prompt 中注明 [HOST-PREAUDIT-ONLY]。`,
    };
  }

  const forceInjectPonytail = /\[INJECT-PONYTAIL\]/i.test(prompt);
  const skipPonytail = /\[NO-PONYTAIL\]/i.test(prompt);
  const hasPonytailTag = forceInjectPonytail || skipPonytail;
  const cleanedPrompt = hasPonytailTag
    ? prompt.replace(/\[(?:INJECT|NO)-PONYTAIL\]/gi, '').replace(/\n{3,}/g, '\n\n').trimEnd()
    : prompt.trimEnd();

  const additions = [];
  if (cfg.contractAutoInject !== false && primaryContract && !cleanedPrompt.includes(CONTRACT_MARKER)) {
    const block = buildContractBlock(primaryContract, roleKey, {
      hostPreaudit: hostPreaudit && roleKey === 'auditor',
    });
    if (block) additions.push(block);
  }
  const wantPonytail =
    forceInjectPonytail ||
    (cfg.ponytailAutoInject && cfg.ponytailTargetTypes.some((t) => String(t).toLowerCase() === normType));
  if (!skipPonytail && wantPonytail && !cleanedPrompt.includes(PONYTAIL_MARKER)) {
    additions.push(buildPonytailBlock(cfg.ponytailInjectMode));
  }
  if (cfg.codegraphHintAutoInject && !cleanedPrompt.includes(CODEGRAPH_MARKER)) {
    const cgProject = (primaryContract && hasCodegraphIndex(primaryContract.projectRoot))
      ? primaryContract.projectRoot
      : findCodegraphProject(payload);
    if (cgProject) {
      additions.push(buildCodegraphBlock(cgProject, roleKey === 'auditor'));
    }
  }
  if (roleKey === 'auditor' && !cleanedPrompt.includes(PENDING_VERIFY_MARKER)) {
    try {
      const targetProjectRoot = findTargetProjectRoot(primaryContract, payload, prompt);
      if (targetProjectRoot) {
        const piggybackBlock = buildPiggybackAuditBlock(targetProjectRoot);
        if (piggybackBlock) additions.push(piggybackBlock);
      }
    } catch {
      // Fail-open so a malformed path or unreadable queue never crashes PreToolUse.
    }
  }

  const overwrite = {};
  if (additions.length > 0) {
    overwrite[promptKey] = cleanedPrompt ? `${cleanedPrompt}\n\n${additions.join('\n\n')}` : additions.join('\n\n');
  } else if (hasPonytailTag && cleanedPrompt) {
    overwrite[promptKey] = cleanedPrompt;
  }

  // Enforce locked hostModel if specified in contract
  const lockedHostModel = primaryContract?.roles?.[roleKey]?.hostModel;
  const modelKey =
    Object.prototype.hasOwnProperty.call(args, 'model') && !Object.prototype.hasOwnProperty.call(args, 'Model')
      ? 'model'
      : 'Model';
  if (
    cfg.contractAutoInject !== false &&
    lockedHostModel &&
    ['inherit', 'flash_lite', 'flash', 'pro'].includes(lockedHostModel) &&
    args[modelKey] !== lockedHostModel
  ) {
    overwrite[modelKey] = lockedHostModel;
  }

  return { overwrite, projectRoot: primaryContract?.projectRoot };
}

function handlePreToolUse(payload) {
  const cfg = loadAutoAccelerateConfig();
  if (!cfg.enabled || payload?.toolCall?.name !== 'invoke_subagent') {
    emitJson({ decision: 'allow' });
    return;
  }
  const args = payload.toolCall.args || {};
  const batchKey = ['Subagents', 'subagents'].find((key) => Array.isArray(args[key]));
  const specs = batchKey ? args[batchKey] : [args];
  const results = specs.map((spec) => spec && typeof spec === 'object' ? prepareSubagent(spec, payload, cfg) : {});
  const blocked = results.find((result) => result.reason);
  if (blocked) {
    emitJson({ decision: 'deny', reason: blocked.reason });
    return;
  }
  const projectRoot = results.find((result) => result.projectRoot)?.projectRoot;
  rememberActiveProject(payload.artifactDirectoryPath, projectRoot);
  if (!results.some((result) => Object.keys(result.overwrite || {}).length)) {
    emitJson({ decision: 'allow' });
    return;
  }
  // The host shallow-merges overwrite, so a batch must preserve the entire array.
  const overwrite = batchKey
    ? { [batchKey]: specs.map((spec, i) => results[i].overwrite ? { ...spec, ...results[i].overwrite } : spec) }
    : results[0].overwrite;
  emitJson({ decision: 'allow', overwrite });
}

function isDirectCli() {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  } catch {
    return false;
  }
}

if (isDirectCli()) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--hook')) {
      const mode = args[args.indexOf('--hook') + 1];
      const payload = readStdinJson();
      if (mode === 'pre-tool-use') {
        handlePreToolUse(payload);
      } else {
        emitJson({});
      }
    } else if (args.includes('--digest')) {
      const modeArg = args[args.indexOf('--digest') + 1];
      const cfg = loadAutoAccelerateConfig();
      const mode = modeArg === 'full' || modeArg === 'compact' ? modeArg : cfg.ponytailInjectMode;
      process.stdout.write(`${buildPonytailBlock(mode)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(loadAutoAccelerateConfig(), null, 2)}\n`);
    }
  } catch (error) {
    if (error.code === 'INVALID_PROJECT_CONTRACT') {
      emitJson({ decision: 'deny', reason: error.message });
    } else {
      emitJson(process.argv.includes('pre-tool-use') ? { decision: 'allow' } : {});
    }
  }
}
