#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveProjectStudioDir,
  resolveContractPath,
  DEFAULT_CONTRACT,
  inspectProjectContract,
  readJsonSafe,
  validateContractObject,
  writeJsonAtomic,
} from './contract.mjs';
import {
  ensureStudioLayout,
  inspectGitState,
  loadHandoffSettings,
} from './handoff.mjs';
import { runStatus as inspectGlobalSyncStatus } from './sync-agents.mjs';
import { hasCodegraphIndex } from './codegraph-index.mjs';

import {ensurePreferencesFile} from './preferences.mjs';
import {ensurePitfalls, globalPath, loadGuardConfig} from './runtime-config.mjs';
import {resolveProviders} from './model-advisor.mjs';
import {resolveLang, t} from './i18n.mjs';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function printHelp() {
  process.stdout.write(`${t('init.help', {}, resolveLang())}\n`);
}

function parseArgs(argv) {
  const opts = {
    projectDir: '',
    withGraph: false,
    graphDir: '',
    skipPrepare: false,
    skipContract: false,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      opts.help = true;
    } else if (a === '--with-graph') {
      opts.withGraph = true;
    } else if (a === '--skip-prepare') {
      opts.skipPrepare = true;
    } else if (a === '--skip-contract') {
      opts.skipContract = true;
    } else if (a === '--no-global') {opts.noGlobal=true;
    } else if (a === '--global-only') {
      opts.globalOnly = true;
    } else if (a === '--dry-run') {
      opts.dryRun = true;
    } else if (a === '--graph-dir') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error('--graph-dir 需要传入一个子目录路径');
      }
      opts.graphDir = next;
    } else if (!a.startsWith('--') && !opts.projectDir) {
      opts.projectDir = a;
    } else {
      throw new Error(`未知参数: ${a}`);
    }
  }
  return opts;
}

function resolveScopedPath(projectRoot, relOrAbs) {
  return path.isAbsolute(relOrAbs) ? path.resolve(relOrAbs) : path.resolve(projectRoot, relOrAbs);
}

function runJsonChild(scriptName, args, timeoutMs) {
  const scriptPath = path.join(__dirname, scriptName);
  const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout.trim() || '{}');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const projectRoot = path.resolve(opts.projectDir || process.cwd());
  if (!fs.existsSync(projectRoot) || !fs.statSync(projectRoot).isDirectory()) {
    throw new Error(`项目目录不存在或不是目录: ${projectRoot}`);
  }

  const pluginVersion = readJsonSafe(path.join(PLUGIN_ROOT, 'plugin.json'), {})?.version || 'unknown';
  const settings = loadHandoffSettings(projectRoot);
  const globalConfigured = fs.existsSync(path.join(globalPath(), 'guard-config.json')) || fs.existsSync(path.join(globalPath(), 'PREFERENCES.md'));
  if (opts.globalOnly && opts.noGlobal) throw new Error('--global-only cannot be combined with --no-global');
  if(!opts.dryRun&&!opts.noGlobal){ensurePreferencesFile();ensurePitfalls();}
  const git = inspectGitState(projectRoot);
  const studioDir = resolveProjectStudioDir(projectRoot).dir;
  const handoffPath = resolveScopedPath(projectRoot, settings.relativePath);
  const historyDir = resolveScopedPath(projectRoot, settings.historyRelativeDir);
  const imagesDir = resolveScopedPath(projectRoot, settings.imagesRelativeDir);
  const contractPath = resolveContractPath(projectRoot);
  const graphTarget = opts.graphDir ? path.resolve(projectRoot, opts.graphDir) : projectRoot;
  if (!opts.globalOnly && opts.graphDir && (!fs.existsSync(graphTarget) || !fs.statSync(graphTarget).isDirectory())) {
    throw new Error(`--graph-dir 指定目录不存在: ${graphTarget}`);
  }

  let layoutResult;
  if (opts.globalOnly) {
    layoutResult = { skipped: true, reason: 'global-only', studioDir };
  } else if (opts.dryRun) {
    layoutResult = {
      dryRun: true,
      studioDir,
      studioDirExists: fs.existsSync(studioDir),
      handoffPath,
      handoffExists: fs.existsSync(handoffPath),
      historyDir,
      historyDirExists: fs.existsSync(historyDir),
      imagesDir,
      imagesDirExists: fs.existsSync(imagesDir),
      pitfallsExists: fs.existsSync(path.join(studioDir, 'PITFALLS.md')),
    };
  } else {
    const createdLayout = ensureStudioLayout(projectRoot, settings);
    layoutResult = {
      dryRun: false,
      ...createdLayout,
      pitfallsExists: fs.existsSync(path.join(createdLayout.studioDir, 'PITFALLS.md')),
    };
  }

  let contractResult;
  if (opts.skipContract || opts.globalOnly) {
    contractResult = {
      skipped: true,
      existed: fs.existsSync(contractPath),
      created: false,
      contractPath,
    };
  } else if (fs.existsSync(contractPath)) {
    const validation = inspectProjectContract(projectRoot);
    contractResult = {
      skipped: false,
      existed: true,
      created: false,
      contractPath,
      valid: validation.valid,
      errors: validation.errors,
    };
  } else if (opts.dryRun) {
    contractResult = {
      skipped: false,
      existed: false,
      created: false,
      wouldCreate: true,
      contractPath,
      valid: null,
      errors: [],
    };
  } else {
    const starter = {
      ...structuredClone(DEFAULT_CONTRACT),
      project: path.basename(projectRoot),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(contractPath, starter);
    const validation = validateContractObject(starter);
    contractResult = {
      skipped: false,
      existed: false,
      created: true,
      contractPath,
      valid: validation.valid,
      errors: validation.errors,
    };
  }

  let upstreamsResult;
  if (opts.globalOnly) {
    upstreamsResult = { skipped: true, reason: 'global-only' };
  } else if (opts.skipPrepare || opts.dryRun) {
    upstreamsResult = { skipped: true, reason: opts.dryRun ? 'dry-run' : 'skip-prepare' };
  } else {
    try {
      upstreamsResult = runJsonChild('upstreams.mjs', ['prepare', '--project', projectRoot], 30000);
    } catch (err) {
      upstreamsResult = { status: 'warning', error: err?.message || String(err) };
    }
  }

  const alreadyIndexed = hasCodegraphIndex(graphTarget);
  let codegraphResult;
  if (opts.globalOnly) {
    codegraphResult = { skipped: true, reason: 'global-only' };
  } else if (opts.withGraph && !opts.dryRun) {
    try {
      codegraphResult = runJsonChild('upstreams.mjs', ['graph', 'ensure', graphTarget, '--force'], 120000);
    } catch (err) {
      codegraphResult = { status: 'warning', targetDir: graphTarget, error: err?.message || String(err) };
    }
  } else {
    codegraphResult = {
      status: alreadyIndexed ? 'already-indexed' : opts.withGraph ? 'would-ensure-on-apply' : 'not-initialized',
      targetDir: graphTarget,
      recommendedCommand: `node "${path.join(__dirname, 'upstreams.mjs')}" graph ensure "${graphTarget}" --force`,
    };
  }

  let l1Sync;
  try {
    l1Sync = inspectGlobalSyncStatus();
  } catch (err) {
    l1Sync = { needsSync: null, error: err?.message || String(err) };
  }

  const nextSteps = [];
  const cfg = loadGuardConfig();
  const advisor = cfg.advisor;
  const lang = resolveLang({ configLanguage: advisor?.display?.language });
  const activeProviders = resolveProviders({
    baseProviders: advisor.providers,
    legacyChannels: advisor.channels,
    legacyRelays: advisor.relays,
  }).filter(p => p.enabled);
  const onboarding = {
    globalConfigured,
    recommendedMode: globalConfigured ? 'fast-project-init' : 'full-onboarding',
    advisorSummary: {
      language: advisor.display.language || 'auto',
      currency: advisor.display.currency,
      budgetMode: advisor.budgetMode,
      enabledProviders: activeProviders.map(p => ({ id: p.id, name: p.name, kind: p.kind })),
      relayCount: activeProviders.filter(p => p.kind === 'relay').length,
      ttl: { authorityHours: advisor.authorityTtlHours, fxHours: advisor.fxTtlHours, quotaMinutes: advisor.quotaTtlMinutes },
    },
    extras: {
      codegraphAutoInit: Boolean(cfg.autoAccelerate?.codegraphAutoInit),
      ponytailAutoInject: Boolean(cfg.autoAccelerate?.ponytailAutoInject),
      imageGuardEnabled: Boolean(cfg.imageGuard?.enabled),
      detectedExternalAgents: l1Sync?.detectedAgents || {},
    },
  };
  if (contractResult.created) {
    nextSteps.push(t('init.contractCreated', { rel: path.relative(projectRoot, contractPath).replace(/\\/g, '/') }, lang));
  } else if (contractResult.existed && contractResult.valid === false) {
    nextSteps.push(t('init.contractInvalid', { root: projectRoot }, lang));
  }
  if (codegraphResult.status === 'not-initialized' || codegraphResult.status === 'would-ensure-on-apply') {
    nextSteps.push(t('init.graphHint', { upstreams: path.join(__dirname, 'upstreams.mjs'), target: graphTarget }, lang));
  }
  if (l1Sync?.needsSync) {
    nextSteps.push(t('init.l1Pending', { reasons: (l1Sync.pendingReasons || []).join(lang === 'zh' ? '；' : '; '), sync: path.join(__dirname, 'sync-agents.mjs') }, lang));
  }
  if (nextSteps.length === 0) {
    nextSteps.push(t('init.ready', {}, lang));
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        dryRun: opts.dryRun,
        pluginVersion,
        projectRoot,
        git,
        layout: layoutResult,
        contract: contractResult,
        upstreams: upstreamsResult,
        codegraph: codegraphResult,
        l1Sync,
        onboarding,
        nextSteps,
      },
      null,
      2,
    )}\n`,
  );
}

try {
  main();
} catch (err) {
  process.stderr.write(`[init-project] ${err?.message || String(err)}\n`);
  process.exit(1);
}
