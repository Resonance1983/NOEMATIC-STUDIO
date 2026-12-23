#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { inspectProjectContract, resolveProjectStudioDir, readJsonSafe, writeJsonAtomic } from './contract.mjs';
import { hasCodegraphIndex } from './codegraph-index.mjs';
import { loadGuardConfig, globalPath, direct, root, home } from './runtime-config.mjs';
import { resolveThresholds, resolveInboxDir } from './context-guard.mjs';
import { resolveLang, t } from './i18n.mjs';

const PLUGIN_ROOT = root;
const CONFIG_PATH = path.join(globalPath(), 'guard-config.json');
const HOOKS_PATH = path.join(PLUGIN_ROOT, 'hooks.json');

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

function configSummary(cfg) {
  return {
    core: {
      advisor: cfg.advisor,
      contextBudget: { enabled: cfg.contextBudget.enabled, activePreset: resolveThresholds(cfg).presetName },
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
    ...configSummary(cfg),
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

export async function runConfigCli(args) {
  const cfg = loadGuardConfig();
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
  let hooksFile = path.join(home(), '.gemini', 'config', 'plugins', 'noematic-studio', 'hooks.json');
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      action = 'help';
    } else if (a === '--status') {
      action = 'status';
    } else if (a === '--sync-hooks') {
      action = 'sync-hooks';
    } else if (a === '--hooks-file') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('--hooks-file requires a path');
      hooksFile = path.resolve(args[++i]);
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
    } else if (a === '--set-language') {
      const language = String(args[++i] || '').trim().toLowerCase();
      if (!['auto', 'en', 'zh'].includes(language)) throw new Error(t('config.invalidLanguage', { language }));
      const nextDisplay = { ...(cfg.advisor?.display || {}), language };
      setOverride('advisor', 'display', nextDisplay);
      dirty = true;
    } else if (a === '--set-currency') {
      const cur = String(args[++i] || '').trim().toUpperCase();
      if (!['AUTO', 'CNY', 'USD'].includes(cur)) throw new Error(t('config.invalidCurrency', { currency: cur }));
      const nextDisplay = { ...(cfg.advisor?.display || {}), currency: cur === 'AUTO' ? 'auto' : cur };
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
    const lang = resolveLang();
    process.stdout.write(
      [
        t('config.helpUsage', {}, lang),
        '  --status | --doctor ["<dir>"] | --list-providers | --list-relays | --init-inbox "<dir>"',
        '  --help | -h',
        '  --sync-hooks [--hooks-file "<path>"]',
        '  --set-preset A|B|C | --set-custom <softK> <hardK>',
        '  --set-ponytail-mode compact|full | --set-inbox <dir> | --set-image-threshold <tokens>',
        t('config.helpDisplay', {}, lang),
        t('config.helpTtl', {}, lang),
        '  --upsert-provider-file "<json>" | --upsert-provider \'<json>\' | --toggle-provider <id> on|off | --remove-provider <id>',
        t('config.helpAliases', {}, lang),
        '  --toggle-context|image|cleanup|handoff|accelerate|codegraph-auto|ponytail-auto|contract-guard|lane-guard|shell-guard|contract-inject on|off',
      ].join('\n') + '\n',
    );
    return;
  }

  if (action === 'sync-hooks') {
    const hooks = JSON.parse(fs.readFileSync(hooksFile, 'utf8').replace(/^\uFEFF/, ''));
    const hookStates = {
      // PreInvocation serves both context budget warnings and image inbox scanning
      'noematic-studio-context-budget': cfg.contextBudget.enabled === true || cfg.imageGuard.enabled === true,
      'noematic-studio-image-guard': cfg.imageGuard.enabled === true,
      // SessionStart is always kept enabled because it also delivers L3 contract, L1 sync, pitfalls, and preferences
      'noematic-studio-handoff': true,
      'noematic-studio-auto-accelerate': cfg.autoAccelerate.enabled === true,
      'noematic-studio-contract-guard': cfg.contractGuard.enabled === true,
      'noematic-studio-shell-guard': cfg.shellGuard.enabled === true,
    };
    const enabled = {};
    for (const [id, nextEnabled] of Object.entries(hookStates)) {
      if (!hooks[id] || typeof hooks[id] !== 'object' || Array.isArray(hooks[id])) throw new Error(`Missing hook group: ${id}`);
      enabled[id] = hooks[id].enabled = nextEnabled;
    }
    writeJsonAtomic(hooksFile, hooks);
    process.stdout.write(`${JSON.stringify({ hooksFile, enabled }, null, 2)}\n`);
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
      ...configSummary(cfg),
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

if (direct(import.meta.url)) {
  try {
    await runConfigCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
