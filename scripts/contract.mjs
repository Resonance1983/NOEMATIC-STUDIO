#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  STUDIO_DIR_REL, CONTRACT_REL_PATH, globalDir, globalPolicyPath, resolveProjectStudioDir,
  resolveContractPath, readJsonSafe, writeJsonAtomic, normalizePosix, normalizeComparePath,
  isSameOrInside, globToRegExp, matchAnyGlob, extractPathsFromText, inspectTranscriptHead,
  isMainSessionForInjection, isSubagentForExemption, readFileTailUtf8, direct,
} from './core.mjs';
import { t, resolveLang } from './i18n.mjs';

export {
  STUDIO_DIR_REL, CONTRACT_REL_PATH, resolveProjectStudioDir, resolveContractPath, readJsonSafe,
  writeJsonAtomic, normalizePosix, normalizeComparePath, isSameOrInside, globToRegExp, matchAnyGlob,
  extractPathsFromText, inspectTranscriptHead, isMainSessionForInjection, isSubagentForExemption,
  readFileTailUtf8,
};

export const DEFAULT_CONTRACT = {
  schemaVersion: 2,
  project: '',
  updatedAt: '',
  preWorkGate: {
    enabled: true,
    marker: '▶',
    ignorePaths: ['.agents/**'],
    guardSubagents: true,
  },
  boundaries: {
    forbiddenWriteRoots: [],
    protectedPaths: [],
    onProtectedPath: 'ask',
  },
  git: {
    allowPush: false,
    blockDestructiveReset: true,
  },
  manager: {
    adversarialReview: {
      maxReworkRounds: 2,
      passCriteria: 'no_p1_blockers',
      onExceedMaxReworkRounds: 'stop_and_report_user',
      p2Policy: 'record_in_handoff_and_defer',
    },
    delegationFallback: {
      allowManagerDecision: true,
      mustNotifyUser: true,
      preserveAuditIndependence: true,
    },
  },
  roles: {},
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isBoolean = (value) => typeof value === 'boolean';
const isString = (value) => typeof value === 'string';
const isNonEmptyString = (value) => isString(value) && Boolean(value.trim());
const isStringArray = (value) => Array.isArray(value) && value.every(isNonEmptyString);
const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0;

export function validateContractObject(raw, lang = resolveLang()) {
  if (!isObject(raw)) return { valid: false, errors: [t('contract.object', { field: 'contract.json' }, lang)] };
  if (raw.lanes !== undefined) return { valid: false, errors: [t('contract.upgradeV2', {}, lang)] };

  const errors = [];
  const check = (field, value, accepts, key, vars = {}) => {
    if (value === undefined || accepts(value)) return;
    errors.push(t(`contract.${key}`, { field, ...vars }, lang));
  };
  const choice = (field, value, choices) => {
    check(field, value, (candidate) => choices.includes(candidate), 'choice', { choices: choices.join(' | ') });
  };
  const booleans = (prefix, values, keys) => {
    for (const key of keys) check(`${prefix}.${key}`, values?.[key], isBoolean, 'boolean');
  };

  choice('schemaVersion', raw.schemaVersion, [2]);
  check('project', raw.project, isString, 'string');
  check('updatedAt', raw.updatedAt, isString, 'string');

  const { preWorkGate, boundaries, git, manager, roles } = raw;
  for (const [field, value] of Object.entries({ preWorkGate, boundaries, git, manager, roles })) {
    check(field, value, isObject, 'object');
  }
  if (isObject(preWorkGate)) {
    booleans('preWorkGate', preWorkGate, ['enabled', 'guardSubagents']);
    check('preWorkGate.marker', preWorkGate.marker, isNonEmptyString, 'nonEmptyString');
    check('preWorkGate.ignorePaths', preWorkGate.ignorePaths, isStringArray, 'stringArray');
  }
  if (isObject(boundaries)) {
    for (const key of ['forbiddenWriteRoots', 'protectedPaths']) {
      check(`boundaries.${key}`, boundaries[key], isStringArray, 'stringArray');
    }
    choice('boundaries.onProtectedPath', boundaries.onProtectedPath, ['deny', 'ask', 'force_ask', 'allow']);
  }
  if (isObject(git)) booleans('git', git, ['allowPush', 'blockDestructiveReset']);
  if (isObject(manager)) {
    const { adversarialReview: review, delegationFallback: fallback } = manager;
    check('manager.adversarialReview', review, isObject, 'object');
    check('manager.delegationFallback', fallback, isObject, 'object');
    if (isObject(review)) {
      check('manager.adversarialReview.maxReworkRounds', review.maxReworkRounds, isNonNegativeInteger, 'nonNegativeInteger');
      choice('manager.adversarialReview.passCriteria', review.passCriteria, ['no_p1_blockers', 'no_p0_blockers', 'zero_findings']);
      choice('manager.adversarialReview.onExceedMaxReworkRounds', review.onExceedMaxReworkRounds, ['stop_and_report_user']);
      choice('manager.adversarialReview.p2Policy', review.p2Policy, ['record_in_handoff_and_defer', 'fix_in_round', 'ignore']);
    }
    if (isObject(fallback)) {
      booleans('manager.delegationFallback', fallback, ['allowManagerDecision', 'mustNotifyUser', 'preserveAuditIndependence']);
    }
  }
  if (isObject(roles)) {
    for (const [name, spec] of Object.entries(roles)) {
      const field = `roles.${name}`;
      if (!isObject(spec)) {
        errors.push(t('contract.object', { field }, lang));
        continue;
      }
      choice(`${field}.mode`, spec.mode, ['external_cli', 'mcp_cli', 'host', 'subagent']);
      choice(`${field}.hostModel`, spec.hostModel, ['inherit', 'flash_lite', 'flash', 'pro']);
      choice(`${field}.cli`, spec.cli, ['claude', 'codex']);
      choice(`${field}.sandbox`, spec.sandbox, ['read-only', 'workspace-write', 'danger-full-access']);
      check(`${field}.note`, spec.note, isString, 'string');
      check(`${field}.model`, spec.model, isNonEmptyString, 'nonEmptyString');
      check(`${field}.command`, spec.command, isNonEmptyString, 'nonEmptyString');
      const requiredFields = spec.mode === 'external_cli' ? ['cli', 'model']
        : spec.mode === 'mcp_cli' ? ['command', 'model'] : [];
      for (const key of requiredFields) {
        if (spec[key] === undefined) errors.push(t('contract.required', { field: `${field}.${key}` }, lang));
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function mergeContract(raw, projectRoot, contractPath = '') {
  if (!isObject(raw)) return null;
  const defaults = structuredClone(DEFAULT_CONTRACT);
  return {
    schemaVersion: defaults.schemaVersion,
    project: raw.project || path.basename(projectRoot),
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    projectRoot: path.resolve(projectRoot),
    contractPath: contractPath || resolveContractPath(projectRoot),
    preWorkGate: { ...defaults.preWorkGate, ...raw.preWorkGate },
    boundaries: { ...defaults.boundaries, ...raw.boundaries },
    git: { ...defaults.git, ...raw.git },
    manager: {
      adversarialReview: { ...defaults.manager.adversarialReview, ...raw.manager?.adversarialReview },
      delegationFallback: { ...defaults.manager.delegationFallback, ...raw.manager?.delegationFallback },
    },
    roles: raw.roles ?? defaults.roles,
  };
}

export function loadProjectContract(projectRoot, lang = resolveLang()) {
  if (!projectRoot) return null;
  const status = inspectProjectContract(projectRoot, lang);
  if (status.exists && !status.valid) {
    const error = new Error(t('contract.invalid', {
      path: status.contractPath,
      errors: status.errors.join(t('advisor.separator', {}, lang)),
    }, lang));
    error.code = 'INVALID_PROJECT_CONTRACT';
    throw error;
  }
  return status.contract;
}

export function inspectProjectContract(projectRoot, lang = resolveLang()) {
  const absRoot = path.resolve(projectRoot);
  const contractPath = resolveContractPath(absRoot);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(contractPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { contractPath, exists: false, valid: null, errors: [], contract: null };
    }
    const reason = error instanceof SyntaxError
      ? t('contract.invalidJson', {}, lang)
      : t('contract.readFailed', { code: error.code ?? t('advisor.unknown', {}, lang) }, lang);
    return { contractPath, exists: true, valid: false, errors: [reason], contract: null };
  }
  const validation = validateContractObject(raw, lang);
  return {
    contractPath,
    exists: true,
    ...validation,
    contract: validation.valid ? mergeContract(raw, absRoot, contractPath) : null,
  };
}

export function findContractForPath(fileOrDirPath) {
  if (!fileOrDirPath || typeof fileOrDirPath !== 'string') return null;
  let cur;
  try {
    cur = path.resolve(fileOrDirPath);
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) {
      cur = path.dirname(cur);
    } else if (!fs.existsSync(cur) && path.extname(cur)) {
      cur = path.dirname(cur);
    }
  } catch {
    return null;
  }
  for (let depth = 0; depth < 12; depth++) {
    const contract = loadProjectContract(cur);
    if (contract) return contract;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

export function loadGlobalPolicy() {
  const raw = readJsonSafe(globalPolicyPath(globalDir()));
  return {
    forbiddenWriteRoots: Array.isArray(raw?.forbiddenWriteRoots)
      ? raw.forbiddenWriteRoots.filter((x) => typeof x === 'string' && x.trim())
      : [],
    blockDestructiveReset: raw?.blockDestructiveReset !== false,
    requireAskOnGitPush: raw?.requireAskOnGitPush !== false,
  };
}

export function discoverContracts({ payload = {}, extraPaths = [], text = '' } = {}) {
  const candidates = [];
  for (const p of extraPaths) if (p) candidates.push(p);
  for (const p of extractPathsFromText(text)) candidates.push(p);
  if (payload?.cwd) candidates.push(payload.cwd);
  if (Array.isArray(payload?.workspacePaths)) {
    for (const wp of payload.workspacePaths) if (wp) candidates.push(wp);
  }
  if (payload?.artifactDirectoryPath) {
    const activeState = readJsonSafe(
      path.join(payload.artifactDirectoryPath, 'scratch', '.noematic_studio_active_project.json'),
      null,
    );
    if (activeState?.projectRoot) candidates.push(activeState.projectRoot);
  }
  const seen = new Set();
  const contracts = [];
  for (const c of candidates) {
    const contract = findContractForPath(c);
    if (!contract) continue;
    const key = normalizeComparePath(contract.projectRoot);
    if (seen.has(key)) continue;
    seen.add(key);
    contracts.push(contract);
  }
  return contracts;
}

export function rememberActiveProject(artifactDirectoryPath, projectRoot) {
  if (!artifactDirectoryPath || !projectRoot) return;
  try {
    const statePath = path.join(artifactDirectoryPath, 'scratch', '.noematic_studio_active_project.json');
    writeJsonAtomic(statePath, {
      projectRoot: path.resolve(projectRoot),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // best-effort
  }
}

function runCli(args, lang = resolveLang()) {
  const [cmd, projectDir] = args;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    process.stdout.write(`${t('contract.help', {}, lang)}\n`);
    return;
  }
  const root = path.resolve(projectDir || process.cwd());
  const target = resolveContractPath(root);
  if (cmd === 'init') {
    if (fs.existsSync(target)) {
      process.stdout.write(`${JSON.stringify({ ok: true, existed: true, contractPath: target }, null, 2)}\n`);
      return;
    }
    const created = {
      ...structuredClone(DEFAULT_CONTRACT),
      project: path.basename(root),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(target, created);
    process.stdout.write(`${JSON.stringify({ ok: true, existed: false, contractPath: target }, null, 2)}\n`);
    return;
  }
  if (cmd === 'show') {
    const contract = loadProjectContract(root, lang);
    process.stdout.write(`${JSON.stringify(contract || { exists: false, contractPath: target }, null, 2)}\n`);
    return;
  }
  if (cmd === 'validate') {
    const { exists, valid, errors, contractPath } = inspectProjectContract(root, lang);
    process.stdout.write(`${JSON.stringify({ valid: valid === true, errors: exists ? errors : [t('contract.notFound', {}, lang)], contractPath }, null, 2)}\n`);
    if (!valid) process.exitCode = 1;
    return;
  }
  throw new Error(t('preferences.unknownCommand', { cmd }, lang));
}

if (direct(import.meta.url)) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
