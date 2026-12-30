#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  loadGuardConfig, globalDir, guardConfigPath, pluginRoot, homeDir, direct, readJsonSafe,
  writeJsonAtomic, resolveThresholds, resolveInboxDir, hasCodegraphIndex, resolveProjectStudioDir, PENDING_VERIFY_REL,
} from './core.mjs';
import { inspectProjectContract } from './contract.mjs';
import { ensureStudioLayout, ensureGitExcludeEntries, loadHandoffSettings } from './handoff.mjs';
import { resolveLang, t } from './i18n.mjs';

const PLUGIN_ROOT = pluginRoot();
const HOOKS_PATH = path.join(PLUGIN_ROOT, 'hooks.json');

function parseDurationArg(raw, targetUnit = 'hours', lang = resolveLang()) {
  const s = String(raw || '').trim().toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!m) throw new Error(t('config.invalidTtlFormat', { raw }, lang));
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) throw new Error(t('config.ttlPositive', { raw }, lang));
  const unit = m[2] || (targetUnit === 'minutes' ? 'm' : 'h');
  const hours = unit.startsWith('d') ? val * 24 : unit.startsWith('h') ? val : val / 60;
  if (targetUnit === 'minutes') {
    const mins = Math.round(hours * 60 * 100) / 100;
    if (mins < 1 || mins > 10080) throw new Error(t('config.quotaTtlRange', { raw }, lang));
    return mins;
  }
  const roundedHours = Math.round(hours * 100) / 100;
  if (roundedHours < 0.25 || roundedHours > 720) throw new Error(t('config.ttlRange', { raw }, lang));
  return roundedHours;
}

function parseTokensArg(raw, { allowZero = false, lang = resolveLang() } = {}) {
  const s = String(raw || '').trim().toLowerCase();
  if (allowZero && /^(?:0+(?:\.0+)?k?)$/.test(s)) return 0;
  if (s.endsWith('k')) {
    const n = Number(s.slice(0, -1));
    if (Number.isFinite(n) && n > 0) return Math.round(n * 1000);
  }
  const n = Number(s);
  if (Number.isFinite(n) && n > 0) return n < 1000 ? Math.round(n * 1000) : Math.round(n);
  throw new Error(t('config.invalidTokens', { raw }, lang));
}

export function desiredHookStates(cfg) {
  return {
    // PreInvocation serves both context budget warnings and image inbox scanning
    'noematic-studio-context-budget': cfg.contextBudget.enabled === true || cfg.imageGuard.enabled === true,
    'noematic-studio-image-guard': cfg.imageGuard.enabled === true,
    // SessionStart is always kept enabled because it also delivers L3 contract, L1 sync, pitfalls, and preferences
    'noematic-studio-handoff': true,
    'noematic-studio-auto-accelerate': cfg.autoAccelerate.enabled === true || (cfg.contractGuard.enabled === true && cfg.contractGuard.preWorkGateEnabled === true),
    'noematic-studio-contract-guard': cfg.contractGuard.enabled === true,
    'noematic-studio-shell-guard': cfg.shellGuard.enabled === true,
  };
}

export function syncInstalledHooks(cfg, hooksFile) {
  const lang = resolveLang({ configLanguage: cfg.advisor?.display?.language });
  const hooks = readJsonSafe(hooksFile);
  const states = desiredHookStates(cfg);
  for (const [id, enabled] of Object.entries(states)) {
    const group = hooks?.[id];
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw new Error(t('config.missingHookGroup', { id }, lang));
    }
    group.enabled = enabled;
  }
  writeJsonAtomic(hooksFile, hooks);
  return { hooksFile, enabled: states };
}

function presetLabel(thresholds, lang) {
  const preset = thresholds.presetName.split(' ')[0];
  const key = { A: 'ctxPresetA', B: 'ctxPresetB', C: 'ctxPresetC', custom: 'ctxPresetCustom' }[preset];
  return key ? t(key, {}, lang) : preset;
}

function configSummary(cfg, lang) {
  return {
    core: {
      advisor: cfg.advisor,
      contextBudget: { enabled: cfg.contextBudget.enabled, activePreset: presetLabel(resolveThresholds(cfg), lang) },
      handoff: { enabled: cfg.handoff.enabled },
      contractGuard: cfg.contractGuard,
      shellGuard: cfg.shellGuard,
      contractAutoInject: cfg.autoAccelerate?.contractAutoInject !== false,
    },
    extras: {
      imageGuard: { enabled: cfg.imageGuard.enabled, autoCleanupInbox: cfg.imageGuard.autoCleanupInbox },
      codegraphAutoInit: Boolean(cfg.autoAccelerate?.codegraphAutoInit),
      ponytailAutoInject: Boolean(cfg.autoAccelerate?.ponytailAutoInject),
      autoAccelerateEnabled: Boolean(cfg.autoAccelerate?.enabled),
    },
  };
}

function printStatus(cfg, configPath, lang) {
  const thresholds = resolveThresholds(cfg);
  const out = {
    configPath,
    hooksPath: HOOKS_PATH,
    contextBudget: {
      enabled: cfg.contextBudget.enabled,
      activePreset: presetLabel(thresholds, lang),
      softWarnTokens: thresholds.soft,
      hardWarnTokens: thresholds.hard,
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
    ...configSummary(cfg, lang),
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

export async function runConfigCli(args) {
  const configDir = globalDir();
  const configPath = guardConfigPath(configDir);
  const cfg = loadGuardConfig({ globalDir: configDir });
  const rawOverrides = readJsonSafe(configPath);
  const overrides = rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides) ? rawOverrides : {};
  const setOverride = (section, key, value) => {
    cfg[section] = cfg[section] || {};
    cfg[section][key] = value;
    overrides[section] = overrides[section] && typeof overrides[section] === 'object' && !Array.isArray(overrides[section])
      ? overrides[section]
      : {};
    overrides[section][key] = value;
  };

  let lang = resolveLang({ configLanguage: cfg.advisor?.display?.language });
  let dirty = false;
  let action = 'status';
  let actionArg = '';
  let hooksFile = path.join(homeDir(), '.gemini', 'config', 'plugins', 'noematic-studio', 'hooks.json');
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      action = 'help';
    } else if (a === '--status') {
      action = 'status';
    } else if (a === '--sync-hooks') {
      action = 'sync-hooks';
    } else if (a === '--hooks-file') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(t('config.hooksFileRequired', {}, lang));
      hooksFile = path.resolve(args[++i]);
    } else if (a === '--set-preset') {
      const p = String(args[++i] || '').toUpperCase();
      if (!['A', 'B', 'C'].includes(p)) throw new Error(t('config.invalidPreset', { preset: p }, lang));
      setOverride('contextBudget', 'preset', p);
      dirty = true;
    } else if (a === '--set-custom') {
      const soft = parseTokensArg(args[++i], { lang });
      const hard = parseTokensArg(args[++i], { lang });
      if (hard < soft) throw new Error(t('config.hardLessThanSoft', {}, lang));
      setOverride('contextBudget', 'preset', 'custom');
      setOverride('contextBudget', 'custom', { softWarnTokens: soft, hardWarnTokens: hard });
      dirty = true;
    } else if (a === '--toggle-context') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('contextBudget', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-image') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('imageGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-cleanup') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('imageGuard', 'autoCleanupInbox', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-handoff') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('handoff', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-accelerate') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('autoAccelerate', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-codegraph-auto') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('autoAccelerate', 'codegraphAutoInit', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-ponytail-auto') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('autoAccelerate', 'ponytailAutoInject', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--set-ponytail-mode') {
      const m = String(args[++i] || '').toLowerCase();
      if (!['compact', 'full'].includes(m)) throw new Error(t('config.invalidPonytailMode', {}, lang));
      setOverride('autoAccelerate', 'ponytailInjectMode', m);
      dirty = true;
    } else if (a === '--toggle-contract-guard') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('contractGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-prework-gate' || a === '--toggle-protected-paths') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      const key = a === '--toggle-prework-gate' ? 'preWorkGateEnabled' : 'protectedPathsEnabled';
      setOverride('contractGuard', key, v === 'on');
      dirty = true;
    } else if (a === '--toggle-shell-guard') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('shellGuard', 'enabled', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--toggle-contract-inject') {
      const v = String(args[++i] || '').toLowerCase();
      if (!['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.invalidToggle', {}, lang));
      setOverride('autoAccelerate', 'contractAutoInject', v === 'on' || v === 'true');
      dirty = true;
    } else if (a === '--set-inbox') {
      const dir = String(args[++i] || '').trim();
      if (!dir) throw new Error(t('config.emptyInbox', {}, lang));
      setOverride('imageGuard', 'inboxRelativeDir', dir);
      dirty = true;
    } else if (a === '--set-image-threshold') {
      setOverride('imageGuard', 'blockMainSessionReadAboveTokens', parseTokensArg(args[++i], { allowZero: true, lang }));
      dirty = true;
    } else if (a === '--set-budget') {
      const mode = String(args[++i] || '').trim().toLowerCase();
      if (!['saver', 'balanced', 'quality'].includes(mode)) {
        throw new Error(t('config.invalidBudget', { mode }, lang));
      }
      setOverride('advisor', 'budgetMode', mode);
      dirty = true;
    } else if (a === '--set-language') {
      const language = String(args[++i] || '').trim().toLowerCase();
      if (!['auto', 'en', 'zh'].includes(language)) throw new Error(t('config.invalidLanguage', { language }, lang));
      const nextDisplay = { ...(cfg.advisor?.display || {}), language };
      setOverride('advisor', 'display', nextDisplay);
      lang = resolveLang({ configLanguage: language });
      dirty = true;
    } else if (a === '--set-currency') {
      const cur = String(args[++i] || '').trim().toUpperCase();
      if (!['AUTO', 'CNY', 'USD'].includes(cur)) throw new Error(t('config.invalidCurrency', { currency: cur }, lang));
      const nextDisplay = { ...(cfg.advisor?.display || {}), currency: cur === 'AUTO' ? 'auto' : cur };
      setOverride('advisor', 'display', nextDisplay);
      dirty = true;
    } else if (a === '--set-fx-rate') {
      const raw = String(args[++i] || '').trim().toLowerCase();
      let nextRate = null;
      if (!['auto', 'null', 'reset'].includes(raw)) {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 3 || n > 15) {
          throw new Error(t('config.invalidFxRate', { raw }, lang));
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
        const hours = parseDurationArg(dur, 'hours', lang);
        setOverride('advisor', 'authorityTtlHours', hours);
      } else if (kind === 'fx' || kind === 'rate') {
        setOverride('advisor', 'fxTtlHours', parseDurationArg(dur, 'hours', lang));
      } else if (kind === 'quota' || kind === 'quotas') {
        setOverride('advisor', 'quotaTtlMinutes', parseDurationArg(dur, 'minutes', lang));
      } else {
        throw new Error(t('config.invalidTtlKind', { kind: kind || '(empty)' }, lang));
      }
      dirty = true;
    } else if (a === '--set-plan') {
      const raw = String(args[++i] || '').trim();
      let id = '';
      let plan = '';
      if (raw.includes('=')) {
        const eq = raw.indexOf('=');
        id = raw.slice(0, eq).trim().toLowerCase();
        plan = raw.slice(eq + 1).trim().toLowerCase();
      } else {
        id = raw.toLowerCase();
        if (args[i + 1] && !args[i + 1].startsWith('--')) {
          plan = String(args[++i] || '').trim().toLowerCase();
        }
      }
      if (!id || !plan) throw new Error(t('config.planUsage', {}, lang));
      const { resolveProviders, PLAN_POOL_WEIGHTS } = await import('./model-advisor.mjs');
      const list = resolveProviders({ baseProviders: cfg.advisor?.providers });
      const target = list.find((p) => p.id.toLowerCase() === id);
      if (!target) throw new Error(t('config.providerNotFound', { id }, lang));
      if (target.kind !== 'subscription') throw new Error(t('config.planSubscriptionOnly', { id }, lang));
      if (['none', 'null', 'auto', 'clear', 'reset'].includes(plan)) {
        delete target.plan;
      } else {
        if (!Object.prototype.hasOwnProperty.call(PLAN_POOL_WEIGHTS, plan)) {
          throw new Error(t('config.invalidPlan', { plan, valid: Object.keys(PLAN_POOL_WEIGHTS).join(', ') }, lang));
        }
        target.plan = plan;
      }
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--set-pool-weight') {
      const raw = String(args[++i] || '').trim();
      let id = '';
      let weightRaw = '';
      if (raw.includes('=')) {
        const eq = raw.indexOf('=');
        id = raw.slice(0, eq).trim().toLowerCase();
        weightRaw = raw.slice(eq + 1).trim();
      } else {
        id = raw.toLowerCase();
        if (args[i + 1] && !args[i + 1].startsWith('--')) {
          weightRaw = String(args[++i] || '').trim();
        }
      }
      if (!id || !weightRaw) throw new Error(t('config.poolWeightUsage', {}, lang));
      const { resolveProviders } = await import('./model-advisor.mjs');
      const list = resolveProviders({ baseProviders: cfg.advisor?.providers });
      const target = list.find((p) => p.id.toLowerCase() === id);
      if (!target) throw new Error(t('config.providerNotFound', { id }, lang));
      if (target.kind !== 'subscription') throw new Error(t('config.poolWeightSubscriptionOnly', { id }, lang));
      if (['auto', 'none', 'null', 'reset'].includes(weightRaw.toLowerCase())) {
        delete target.poolWeight;
      } else {
        const n = Number(weightRaw);
        if (!Number.isFinite(n) || n < 0.2 || n > 10) {
          throw new Error(t('config.invalidPoolWeight', { raw: weightRaw }, lang));
        }
        target.poolWeight = Math.round(n * 100) / 100;
      }
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--upsert-provider' || a === '--upsert-provider-file') {
      const isFile = a.endsWith('-file');
      const src = args[++i];
      if (!src) throw new Error(t('config.providerArgRequired', { flag: a }, lang));
      const parsed = isFile
        ? JSON.parse(fs.readFileSync(path.resolve(src), 'utf8').replace(/^\uFEFF/, ''))
        : JSON.parse(src);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(t('config.providerMustBeObject', {}, lang));
      }
      const { sanitizeProvider, resolveProviders } = await import('./model-advisor.mjs');
      const clean = sanitizeProvider(parsed);
      if (!clean) throw new Error(t('config.providerNeedsId', {}, lang));
      const list = resolveProviders({ baseProviders: cfg.advisor?.providers });
      const idx = list.findIndex((p) => p.id.toLowerCase() === clean.id.toLowerCase());
      if (idx >= 0) list[idx] = clean;
      else list.push(clean);
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--remove-provider') {
      const id = String(args[++i] || '').trim().toLowerCase();
      if (!id) throw new Error(t('config.providerIdRequired', { flag: a }, lang));
      const { resolveProviders } = await import('./model-advisor.mjs');
      const list = resolveProviders({ baseProviders: cfg.advisor?.providers }).filter((p) => p.id.toLowerCase() !== id);
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--toggle-provider') {
      const id = String(args[++i] || '').trim().toLowerCase();
      const v = String(args[++i] || '').trim().toLowerCase();
      if (!id || !['on', 'off', 'true', 'false'].includes(v)) throw new Error(t('config.toggleProviderUsage', { flag: a }, lang));
      const { resolveProviders } = await import('./model-advisor.mjs');
      const list = resolveProviders({ baseProviders: cfg.advisor?.providers });
      const target = list.find((p) => p.id.toLowerCase() === id);
      if (!target) throw new Error(t('config.providerNotFound', { id }, lang));
      target.enabled = v === 'on' || v === 'true';
      setOverride('advisor', 'providers', list);
      dirty = true;
    } else if (a === '--list-providers') {
      action = 'list-providers';
    } else if (a === '--init-inbox') {
      action = 'init-inbox';
      actionArg = args[++i] || '';
    } else if (a === '--doctor') {
      action = 'doctor';
      actionArg = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : process.cwd();
    } else {
      throw new Error(t('config.unknownFlag', { flag: a }, lang));
    }
  }

  lang = resolveLang({ configLanguage: cfg.advisor?.display?.language });

  if (dirty) {
    overrides.schemaVersion = 2;
    writeJsonAtomic(configPath, overrides);
  }

  if (action === 'help') {
    process.stdout.write(
      [
        t('config.helpUsage', {}, lang),
        '  --status | --doctor ["<dir>"] | --list-providers | --init-inbox "<dir>"',
        '  --help | -h',
        '  --sync-hooks [--hooks-file "<path>"]',
        '  --set-preset A|B|C | --set-custom <softK> <hardK>',
        '  --set-ponytail-mode compact|full | --set-inbox <dir> | --set-image-threshold <tokens>',
        t('config.helpDisplay', {}, lang),
        t('config.helpTtl', {}, lang),
        t('config.helpPlan', {}, lang),
        '  --upsert-provider-file "<json>" | --upsert-provider \'<json>\' | --toggle-provider <id> on|off | --remove-provider <id>',
        t('config.helpPreWorkGate', {}, lang),
        t('config.helpProtectedPaths', {}, lang),
        '  --toggle-context|image|cleanup|handoff|accelerate|codegraph-auto|ponytail-auto|contract-guard|shell-guard|contract-inject on|off',
      ].join('\n') + '\n',
    );
    return;
  }

  if (action === 'sync-hooks') {
    process.stdout.write(`${JSON.stringify(syncInstalledHooks(cfg, hooksFile), null, 2)}\n`);
    return;
  }
  if (action === 'list-providers') {
    const { resolveProviders } = await import('./model-advisor.mjs');
    const providers = resolveProviders({ baseProviders: cfg.advisor?.providers });
    process.stdout.write(`${JSON.stringify(providers, null, 2)}\n`);
    return;
  }
  if (action === 'init-inbox') {
    let inboxDir = null;
    if (actionArg && !actionArg.startsWith('--') && fs.statSync(actionArg, { throwIfNoEntry: false })?.isDirectory()) {
      const settings = loadHandoffSettings();
      if (resolveInboxDir(actionArg, settings.imagesRelativeDir)) {
        inboxDir = ensureStudioLayout(actionArg, settings).imagesDir;
        if (!settings.autoIgnoreInGitExclude) ensureGitExcludeEntries(actionArg, [PENDING_VERIFY_REL]);
      }
    }
    process.stdout.write(`${JSON.stringify({ inboxDir, ok: Boolean(inboxDir) })}\n`);
    return;
  }
  if (action === 'doctor') {
    const absProject = path.resolve(actionArg || process.cwd());
    const activeHooksPath = fs.existsSync(hooksFile) ? hooksFile : HOOKS_PATH;
    const hooks = readJsonSafe(activeHooksPath, {}) || {};
    const hooksEnabled = Object.fromEntries(Object.entries(hooks).map(([k, v]) => [k, v?.enabled !== false]));
    const desired = desiredHookStates(cfg);
    const hooksOutOfSync = Object.entries(desired)
      .filter(([id, want]) => id in hooks && hooksEnabled[id] !== want)
      .map(([id]) => id);
    const hooksSyncHint = hooksOutOfSync.length
      ? t('config.hooksSyncHint', {
        groups: hooksOutOfSync.join(', '),
        script: path.join(PLUGIN_ROOT, 'scripts', 'config-cli.mjs'),
      }, lang)
      : null;
    const [{ runStatus: inspectGlobalSyncStatus }, { inspectHandoff }] = await Promise.all([
      import('./sync-agents.mjs'),
      import('./handoff.mjs'),
    ]);
    const l1 = inspectGlobalSyncStatus();
    const contractStatus = inspectProjectContract(absProject);
    const contract = contractStatus.contract;
    const handoff = inspectHandoff(absProject);
    const report = {
      ...configSummary(cfg, lang),
      pluginVersion: readJsonSafe(path.join(PLUGIN_ROOT, 'plugin.json'), {})?.version || 'unknown',
      projectDir: absProject,
      L1_globalCrossAgent: l1,
      L2_pluginGuards: {
        hooksEnabled,
        hooksOutOfSync,
        hooksSyncHint,
        contextBudgetPreset: presetLabel(resolveThresholds(cfg), lang),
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
  printStatus(cfg, configPath, lang);
}

if (direct(import.meta.url)) {
  try {
    await runConfigCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
