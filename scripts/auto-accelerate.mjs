#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readJsonSafe, readStdinJson, emitJson, loadGuardConfig, globalDir, homeDir, pluginRoot, direct,
  hasCodegraphIndex, inspectPreWorkGate, isSubagentForExemption, STUDIO_DIR_REL, PENDING_VERIFY_REL,
} from './core.mjs';
import { discoverContracts, extractPathsFromText, rememberActiveProject } from './contract.mjs';
import { buildPiggybackAuditBlock, PENDING_VERIFY_MARKER } from './verify-queue.mjs';
import { resolveLang, t } from './i18n.mjs';

const PONYTAIL_MARKER = '[Noematic Studio Ponytail]';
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

export function loadAutoAccelerateConfig(raw = loadGuardConfig()) {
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

export function buildPonytailBlock(mode = 'compact', lang = resolveLang()) {
  const dataDir = process.env.NOEMATIC_STUDIO_DATA || process.env.PLUGIN_DATA || globalDir();
  const cache = readJsonSafe(path.join(dataDir, 'ponytail.json'));
  const rev = typeof cache?.revision === 'string' && cache.revision.length >= 7 ? cache.revision.slice(0, 7) : '';
  const revTag = rev ? t('autoAccelerate.ponytailRevision', { rev }, lang) : '';
  const rawDoc = cache?.docs?.['skills/ponytail/SKILL.md'];

  if (mode === 'full' && typeof rawDoc === 'string' && rawDoc.trim().length > 0) {
    return `${PONYTAIL_MARKER}${revTag}\n${stripFrontmatter(rawDoc)}`;
  }

  return t('autoAccelerate.ponytailCompact', { marker: PONYTAIL_MARKER, revision: revTag }, lang);
}

function findCodegraphProject(payload) {
  const candidates = [];
  if (payload?.cwd) candidates.push(payload.cwd);
  if (Array.isArray(payload?.workspacePaths)) {
    for (const wp of payload.workspacePaths) {
      if (wp) candidates.push(wp);
    }
  }
  const home = path.resolve(homeDir());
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

function buildCodegraphBlock(projectRoot, isReadOnlyAuditor, lang) {
  const script = path.join(pluginRoot(), 'scripts', 'upstreams.mjs');
  const key = isReadOnlyAuditor ? 'autoAccelerate.codegraphAuditor' : 'autoAccelerate.codegraph';
  return t(key, { marker: CODEGRAPH_MARKER, projectRoot, script }, lang);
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
      const hasQueue = fs.existsSync(path.join(cur, PENDING_VERIFY_REL));
      if (requireQueueFile) {
        if (hasQueue) return cur;
      } else if (
        hasQueue ||
        fs.existsSync(path.join(cur, STUDIO_DIR_REL)) ||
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

function buildContractBlock(contract, roleKey, { hostPreaudit, lang }) {
  const roleSpec = roleKey ? contract.roles?.[roleKey] : null;
  const { project, projectRoot } = contract;
  const lines = [t('autoAccelerate.contractHeader', { marker: CONTRACT_MARKER, project, projectRoot }, lang)];
  if (hostPreaudit) {
    lines.push(t('autoAccelerate.contractHostPreaudit', {}, lang));
  } else if (roleSpec?.mode === 'external_cli') {
    const script = path.join(pluginRoot(), 'scripts', 'cli-brain.mjs');
    const subcommand = roleKey === 'auditor' ? 'audit' : 'exec';
    const ioFlag = subcommand === 'audit' ? '--input "<bundle.txt>"' : '--prompt-file "<task.md>"';
    const command = `${subcommand} --project "${projectRoot}" ${ioFlag}`;
    lines.push(t('autoAccelerate.contractExternal', { cli: roleSpec.cli, model: roleSpec.model, script, command }, lang));
  } else if (roleSpec?.mode === 'mcp_cli') {
    lines.push(t('autoAccelerate.contractMcp', { model: roleSpec.model, command: roleSpec.command }, lang));
  } else if (roleSpec?.hostModel) {
    lines.push(t('autoAccelerate.contractHostModel', { model: roleSpec.hostModel }, lang));
  }
  const forbidden = contract.boundaries?.forbiddenWriteRoots ?? [];
  if (forbidden.length) {
    lines.push(t('autoAccelerate.contractForbidden', { roots: forbidden.join(', ') }, lang));
  }
  if (contract.git?.allowPush === false) {
    lines.push(t('autoAccelerate.contractNoPush', {}, lang));
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

function prepareSubagent(args, payload, cfg, guardSubagents, lang) {
  const typeName = String(args.TypeName || args.typeName || '').trim();
  const promptKey = Object.prototype.hasOwnProperty.call(args, 'Prompt')
    ? 'Prompt'
    : Object.prototype.hasOwnProperty.call(args, 'prompt')
      ? 'prompt'
      : 'Prompt';
  const prompt = String(args[promptKey] || '');

  const normType = typeName.toLowerCase();
  if (!typeName || NON_ENGINEERING_SUBAGENTS.has(normType)) {
    return {};
  }

  const roleKey = ROLE_BY_TYPENAME[normType] || (/(?:audit|review)/i.test(typeName) ? 'auditor' : '');
  const promptContract = discoverContracts({ text: prompt })[0];
  const sessionContract = discoverContracts({ payload })[0];
  const primaryContract = promptContract || sessionContract;

  const readOnly = /(?:audit|review|research|architect)/i.test(typeName);
  if (guardSubagents && !readOnly) {
    // A project mentioned in a prompt cannot waive the invoking session's gate.
    const markers = new Set();
    for (const contract of [sessionContract, promptContract]) {
      const gateConfig = contract?.preWorkGate;
      if (gateConfig?.enabled === true && gateConfig.guardSubagents !== false) markers.add(gateConfig.marker || '▶');
    }
    for (const marker of markers) {
      const gate = inspectPreWorkGate(payload?.transcriptPath || payload?.transcript_path, { marker });
      if (gate.available && !gate.confirmed) {
        return { reason: t('autoAccelerate.preWorkGateSubagentBlocked', { typeName, marker }, lang) };
      }
    }
  }
  if (!cfg.enabled || !prompt) return {};

  const hostPreaudit = /\[HOST-PREAUDIT-ONLY\]/i.test(prompt);

  // Catch impossible routing: noematic-studio-auditor has commandExecutionPolicy: 'off', so it CANNOT run external_cli or mcp_cli shell commands!
  const auditorSpec = primaryContract?.roles?.auditor;
  if (
    cfg.contractAutoInject !== false &&
    ROLE_BY_TYPENAME[normType] === 'auditor' &&
    (auditorSpec?.mode === 'external_cli' || auditorSpec?.mode === 'mcp_cli') &&
    !hostPreaudit
  ) {
    const key = auditorSpec.mode === 'external_cli' ? 'autoAccelerate.auditorExternalMisroute' : 'autoAccelerate.auditorMcpMisroute';
    return {
      reason: t(key, {
        project: primaryContract.project,
        projectRoot: primaryContract.projectRoot,
        cli: auditorSpec.cli,
        model: auditorSpec.model,
        command: auditorSpec.command,
        script: path.join(pluginRoot(), 'scripts', 'cli-brain.mjs'),
      }, lang),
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
      hostPreaudit: hostPreaudit && roleKey === 'auditor', lang,
    });
    if (block) additions.push(block);
  }
  const wantPonytail =
    forceInjectPonytail ||
    (cfg.ponytailAutoInject && cfg.ponytailTargetTypes.some((t) => String(t).toLowerCase() === normType));
  if (!skipPonytail && wantPonytail && !cleanedPrompt.includes(PONYTAIL_MARKER)) {
    additions.push(buildPonytailBlock(cfg.ponytailInjectMode, lang));
  }
  if (cfg.codegraphHintAutoInject && !cleanedPrompt.includes(CODEGRAPH_MARKER)) {
    const cgProject = (primaryContract && hasCodegraphIndex(primaryContract.projectRoot))
      ? primaryContract.projectRoot
      : findCodegraphProject(payload);
    if (cgProject) {
      additions.push(buildCodegraphBlock(cgProject, roleKey === 'auditor', lang));
    }
  }
  if (roleKey === 'auditor' && !cleanedPrompt.includes(PENDING_VERIFY_MARKER)) {
    try {
      const targetProjectRoot = findTargetProjectRoot(primaryContract, payload, prompt);
      if (targetProjectRoot) {
        const piggybackBlock = buildPiggybackAuditBlock(targetProjectRoot, { lang });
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
  if (payload?.toolCall?.name !== 'invoke_subagent') {
    emitJson({ decision: 'allow' });
    return;
  }
  const rawCfg = loadGuardConfig();
  const cfg = loadAutoAccelerateConfig(rawCfg);
  const lang = resolveLang({ configLanguage: rawCfg.advisor?.display?.language });
  const guardSubagents = rawCfg.contractGuard?.enabled !== false &&
    rawCfg.contractGuard?.preWorkGateEnabled !== false && !isSubagentForExemption(payload);
  if (!cfg.enabled && !guardSubagents) return emitJson({ decision: 'allow' });

  const args = payload.toolCall.args || {};
  const batchKey = ['Subagents', 'subagents'].find((key) => Array.isArray(args[key]));
  const specs = batchKey ? args[batchKey] : [args];
  const results = specs.map((spec) => spec && typeof spec === 'object' ? prepareSubagent(spec, payload, cfg, guardSubagents, lang) : {});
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

if (direct(import.meta.url)) {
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
