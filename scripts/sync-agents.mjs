#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe, writeJsonAtomic } from './contract.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

import {home,globalPath,defaultPitfalls} from './runtime-config.mjs';
import {resolveLang,t} from './i18n.mjs';
import {ensurePreferencesFile,buildPreferencesDigest,parsePreferences} from './preferences.mjs';
const START_MARKER = '<!-- NOEMATIC-GLOBAL-PITFALLS:START -->';
const END_MARKER = '<!-- NOEMATIC-GLOBAL-PITFALLS:END -->';
const DEFAULT_GLOBAL_POLICY = {
  schemaVersion: 1,
  forbiddenWriteRoots: [],
  blockDestructiveReset: true,
  requireAskOnGitPush: true,
};

function ensureManagedBlock(existingContent, blockContent) {
  const type=blockContent.includes('NOEMATIC-GLOBAL-PREFERENCES:START')?'PREFERENCES':'PITFALLS';
  const pattern=new RegExp('<!-- NOEMATIC-GLOBAL-'+type+':START -->[\\s\\S]*?<!-- NOEMATIC-GLOBAL-'+type+':END -->','g');
  let seen=false;
  const next=existingContent.replace(pattern,()=>{if(seen)return '';seen=true;return blockContent.trim();});
  return seen?next:next+(next?(next.endsWith('\n')?'\n':'\n\n'):'')+blockContent.trim()+'\n';
}
function extractManagedBlock(raw) {
  const m = raw.match(/<!-- NOEMATIC-GLOBAL-PITFALLS:START -->([\s\S]*?)<!-- NOEMATIC-GLOBAL-PITFALLS:END -->/);
  return m ? m[1] : null;
}
function buildPitfallsBlock(file,platform,refreshDefaults=false){
  const lang=resolveLang({globalDir:path.dirname(file)});
  const defaults=defaultPitfalls(platform,lang);
  const raw=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  const managed=extractManagedBlock(raw);
  const otherHeading=defaultPitfalls(platform,lang==='en'?'zh':'en').split('\n')[0];
  if(!refreshDefaults&&managed&&raw.includes(START_MARKER)&&!managed.includes(otherHeading)){
    const cleaned=managed.split(/\r?\n/).filter(line=>!/费用成倍暴涨|图片零驻留/.test(line)).join('\n').trim();
    return START_MARKER+'\n'+cleaned+'\n'+END_MARKER+'\n';
  }
  const sourceText=managed!==null?managed:raw;
  const allDefaults=new Set(['en','zh'].flatMap(language=>['win32','linux'].flatMap(p=>defaultPitfalls(p,language).split('\n'))));
  const custom=sourceText.split(/\r?\n/).filter(line=>line.startsWith('- ')&&!allDefaults.has(line)&&!/费用成倍暴涨|图片零驻留/.test(line));
  return START_MARKER+'\n'+defaults+(custom.length?custom.join('\n')+'\n':'')+END_MARKER+'\n';
}
function syncMarkdownFile(targetPath, blockContent, dryRun) {
  const existed = fs.existsSync(targetPath);
  const prev = existed ? fs.readFileSync(targetPath, 'utf8') : '';
  const next = ensureManagedBlock(prev, blockContent);
  const changed = prev !== next;
  if (changed && !dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmp = `${targetPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, next, 'utf8');
      fs.renameSync(tmp, targetPath);
    } finally {
      if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    }
  }
  return { path: targetPath, existed, changed };
}

function installGlobalRuntime(dryRun, refreshDefaultPitfalls, {globalDir,homeDir,platform}) {
  const GLOBAL_AGENTS_DIR=globalDir, GLOBAL_POLICY_PATH=path.join(globalDir,'guard-policy.json'), GLOBAL_PITFALLS_PATH=path.join(globalDir,'GLOBAL_PITFALLS.md'), LOCAL_BIN_DIR=path.join(homeDir,'.local','bin');
  const DEFAULT_GLOBAL_PITFALLS=buildPitfallsBlock(GLOBAL_PITFALLS_PATH,platform,refreshDefaultPitfalls);
  const results = [];
  const scriptsToSync = ['contract.mjs', 'cli-brain.mjs', 'shell-guard.mjs'];
  if (!dryRun) {
    fs.mkdirSync(GLOBAL_AGENTS_DIR, { recursive: true });
  }
  for (const name of scriptsToSync) {
    const src = path.join(PLUGIN_ROOT, 'scripts', name);
    const dst = path.join(GLOBAL_AGENTS_DIR, name);
    const srcContent = fs.readFileSync(src, 'utf8');
    const dstContent = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null;
    const changed = srcContent !== dstContent;
    if (changed && !dryRun) {
      fs.writeFileSync(dst, srcContent, 'utf8');
    }
    results.push({ file: dst, changed });
  }

  // Seed or refresh GLOBAL_PITFALLS.md
  {
    const prev = fs.existsSync(GLOBAL_PITFALLS_PATH) ? fs.readFileSync(GLOBAL_PITFALLS_PATH, 'utf8') : '';
    const next = ensureManagedBlock(prev, DEFAULT_GLOBAL_PITFALLS);
    const changed = prev !== next;
    if (changed && !dryRun) {
      fs.writeFileSync(GLOBAL_PITFALLS_PATH, next, 'utf8');
    }
    results.push({ file: GLOBAL_PITFALLS_PATH, changed, seeded: !prev, refreshed: refreshDefaultPitfalls });
  }

  // Seed guard-policy.json if missing
  if (!fs.existsSync(GLOBAL_POLICY_PATH)) {
    if (!dryRun) {
      writeJsonAtomic(GLOBAL_POLICY_PATH, DEFAULT_GLOBAL_POLICY);
    }
    results.push({ file: GLOBAL_POLICY_PATH, changed: true, seeded: true });
  } else {
    results.push({ file: GLOBAL_POLICY_PATH, changed: false, seeded: false });
  }

  // Install PATH shims into ~/.local/bin (already on PATH alongside claude.exe on Windows/Linux/macOS)
  const globalCliBrain = path.join(GLOBAL_AGENTS_DIR, 'cli-brain.mjs');
  const cmdShimPath = path.join(LOCAL_BIN_DIR, 'cli-brain.cmd');
  const shShimPath = path.join(LOCAL_BIN_DIR, 'cli-brain');
  const cmdContent = `@echo off\r\nnode "${globalCliBrain}" %*\r\n`;
  const shContent = `#!/usr/bin/env sh\nexec node "${globalCliBrain.replace(/\\/g, '/')}" "$@"\n`;

  if (!dryRun) {
    fs.mkdirSync(LOCAL_BIN_DIR, { recursive: true });
  }
  for (const [shimPath, content, chmodExec] of [
    [cmdShimPath, cmdContent, false],
    [shShimPath, shContent, true],
  ]) {
    const prev = fs.existsSync(shimPath) ? fs.readFileSync(shimPath, 'utf8') : null;
    const changed = prev !== content;
    if (changed && !dryRun) {
      fs.writeFileSync(shimPath, content, 'utf8');
      if (chmodExec && platform !== 'win32') {
        try {
          fs.chmodSync(shimPath, 0o755);
        } catch {
          // ignore
        }
      }
    }
    results.push({ file: shimPath, changed });
  }

  return results;
}

function syncClaudeSettingsHook(dryRun, {globalDir:GLOBAL_AGENTS_DIR,homeDir,lang=resolveLang({globalDir:GLOBAL_AGENTS_DIR})}) {
  const claudeDir = path.join(homeDir, '.claude');
  const settingsPath = path.join(claudeDir, 'settings.json');
  if (!fs.existsSync(claudeDir)) {
    return { path: settingsPath, skipped: true, reason: t('sync.dirMissing', { dir: '~/.claude' }, lang) };
  }
  let current = {};
  if (fs.existsSync(settingsPath)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      return { path: settingsPath, skipped: true, error: t('sync.claudeParseError', { error: err.message }, lang) };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { path: settingsPath, skipped: true, error: t('sync.claudeRootInvalid', {}, lang) };
    }
    if (parsed.hooks !== undefined && (!parsed.hooks || typeof parsed.hooks !== 'object' || Array.isArray(parsed.hooks))) {
      return { path: settingsPath, skipped: true, error: t('sync.claudeHooksInvalid', {}, lang) };
    }
    if (parsed.hooks?.PreToolUse !== undefined && !Array.isArray(parsed.hooks.PreToolUse)) {
      return { path: settingsPath, skipped: true, error: t('sync.claudePreToolInvalid', {}, lang) };
    }
    current = parsed;
  }
  const next = structuredClone(current);
  if (!next.hooks || typeof next.hooks !== 'object') next.hooks = {};
  if (!Array.isArray(next.hooks.PreToolUse)) next.hooks.PreToolUse = [];

  const guardPath = path.join(GLOBAL_AGENTS_DIR, 'shell-guard.mjs').replace(/\\/g, '/');
  const desiredCommand = `node "${guardPath}" --hook pre-tool-use`;

  let foundGroup = next.hooks.PreToolUse.find(
    (g) =>
      g &&
      g.matcher === 'Bash' &&
      Array.isArray(g.hooks) &&
      g.hooks.some((h) => typeof h?.command === 'string' && h.command.includes('shell-guard.mjs')),
  );

  if (foundGroup) {
    for (const h of foundGroup.hooks) {
      if (typeof h?.command === 'string' && h.command.includes('shell-guard.mjs')) {
        h.type = 'command';
        h.command = desiredCommand;
      }
    }
  } else {
    next.hooks.PreToolUse.push({
      matcher: 'Bash',
      hooks: [
        {
          type: 'command',
          command: desiredCommand,
        },
      ],
    });
  }

  const prevStr = JSON.stringify(current, null, 2);
  const nextStr = JSON.stringify(next, null, 2);
  const changed = prevStr !== nextStr;
  if (changed && !dryRun) {
    if (fs.existsSync(settingsPath)) {
      const backupPath = `${settingsPath}.noematic-backup`;
      if (!fs.existsSync(backupPath)) {
        fs.copyFileSync(settingsPath, backupPath);
      }
    }
    writeJsonAtomic(settingsPath, next);
  }
  return { path: settingsPath, changed, hookCommand: desiredCommand };
}

function getTargets(includeGemini = false, home) {
  const targets = [
    {
      agent: 'claude-code',
      dir: path.join(home, '.claude'),
      file: path.join(home, '.claude', 'CLAUDE.md'),
      always: false,
    },
    {
      agent: 'codex-cli',
      dir: path.join(home, '.codex'),
      file: path.join(home, '.codex', 'AGENTS.md'),
      always: false,
    },
  ];
  const geminiMd = path.join(home, '.gemini', 'GEMINI.md');
  if (includeGemini || fs.existsSync(geminiMd)) {
    targets.push({
      agent: 'gemini-cli',
      dir: path.join(home, '.gemini'),
      file: geminiMd,
      always: false,
    });
  }
  return targets;
}

function normalizeTargets(targets, lang = resolveLang()) {
  if (targets == null) return null;
  const aliases = new Map([
    ['codex', 'codex-cli'], ['codex-cli', 'codex-cli'],
    ['claude', 'claude-code'], ['claude-code', 'claude-code'],
    ['gemini', 'gemini-cli'], ['gemini-cli', 'gemini-cli'],
  ]);
  const selected = new Set();
  for (const target of targets) {
    const name = target.trim().toLowerCase();
    if (name === 'all') {
      for (const agent of aliases.values()) selected.add(agent);
    } else {
      if (!aliases.has(name)) throw new Error(t('sync.unknownTarget', { target }, lang));
      selected.add(aliases.get(name));
    }
  }
  return selected;
}

export function runSync({dryRun=false,includeGemini=false,targets=null,refreshDefaultPitfalls=false,homeDir=home(),globalDir=globalPath(homeDir),platform=process.platform}={}) {
  const lang = resolveLang({ globalDir });
  const selected = normalizeTargets(targets, lang);
  includeGemini = includeGemini || Boolean(selected?.has('gemini-cli'));
  const GLOBAL_AGENTS_DIR=globalDir, GLOBAL_PITFALLS_PATH=path.join(globalDir,'GLOBAL_PITFALLS.md');
  const options={globalDir,homeDir,platform};
  if(!dryRun)ensurePreferencesFile(options);
  const DEFAULT_GLOBAL_PITFALLS=buildPitfallsBlock(GLOBAL_PITFALLS_PATH,platform,refreshDefaultPitfalls);
  const digest=buildPreferencesDigest(options);
  const preferenceBlock='<!-- NOEMATIC-GLOBAL-PREFERENCES:START -->\n'+digest+'\n<!-- NOEMATIC-GLOBAL-PREFERENCES:END -->';
  const runtime = installGlobalRuntime(dryRun, refreshDefaultPitfalls,options);
  const block = DEFAULT_GLOBAL_PITFALLS;

  const markdownSync = [];
  for (const tTarget of getTargets(includeGemini,homeDir)) {
    if (selected && !selected.has(tTarget.agent)) continue;
    if (!tTarget.always && !fs.existsSync(tTarget.dir) && !(includeGemini && tTarget.agent === 'gemini-cli')) {
      markdownSync.push({ agent: tTarget.agent, path: tTarget.file, skipped: true, reason: t('sync.dirMissing', { dir: tTarget.dir }, lang) });
      continue;
    }
    const pitRes = syncMarkdownFile(tTarget.file, block, dryRun);
    let prefChanged = false;
    if (digest || (fs.existsSync(tTarget.file) && fs.readFileSync(tTarget.file, 'utf8').includes('NOEMATIC-GLOBAL-PREFERENCES:START'))) {
      prefChanged = syncMarkdownFile(tTarget.file, preferenceBlock, dryRun).changed;
    }
    markdownSync.push({ agent: tTarget.agent, ...pitRes, changed: pitRes.changed || prefChanged });
  }

  const claudeHook = selected && !selected.has('claude-code')
    ? { skipped: true, reason: t('sync.claudeNotSelected', {}, lang) }
    : syncClaudeSettingsHook(dryRun, { ...options, lang });
  return {
    ok: true,
    dryRun,
    globalDir: GLOBAL_AGENTS_DIR,
    sourcePitfalls: GLOBAL_PITFALLS_PATH,
    runtime,
    markdownSync,
    claudeHook,
  };
}

export function runStatus({homeDir=home(),globalDir=globalPath(homeDir),platform=process.platform}={}) {
  const homePath=homeDir,GLOBAL_AGENTS_DIR=globalDir,GLOBAL_POLICY_PATH=path.join(globalDir,'guard-policy.json'),GLOBAL_PITFALLS_PATH=path.join(globalDir,'GLOBAL_PITFALLS.md'),LOCAL_BIN_DIR=path.join(homeDir,'.local','bin');
  const pref=path.join(globalDir,'PREFERENCES.md'),preferencesExists=fs.existsSync(pref);
  const preferencesCount=preferencesExists?parsePreferences(fs.readFileSync(pref,'utf8')).categories.reduce((n,c)=>n+c.items.length,0):0;
  const blockExists = (p) => fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes(START_MARKER);
  const claudeDirExists = fs.existsSync(path.join(homePath, '.claude'));
  const codexDirExists = fs.existsSync(path.join(homePath, '.codex'));
  const claudeSettings = readJsonSafe(path.join(homePath, '.claude', 'settings.json'), null);
  const claudeHookWired = Boolean(
    Array.isArray(claudeSettings?.hooks?.PreToolUse) && claudeSettings.hooks.PreToolUse.some((g) =>
      g?.hooks?.some((h) => typeof h?.command === 'string' && h.command.includes('shell-guard.mjs')),
    ),
  );
  const runtimeInSync = ['contract.mjs', 'cli-brain.mjs', 'shell-guard.mjs'].every((name) => {
    const src = path.join(PLUGIN_ROOT, 'scripts', name);
    const dst = path.join(GLOBAL_AGENTS_DIR, name);
    try {
      return fs.existsSync(dst) && fs.readFileSync(src, 'utf8') === fs.readFileSync(dst, 'utf8');
    } catch {
      return false;
    }
  });
  const cliBrainCmdShim = fs.existsSync(path.join(LOCAL_BIN_DIR, 'cli-brain.cmd'));
  const cliBrainShShim = fs.existsSync(path.join(LOCAL_BIN_DIR, 'cli-brain'));
  const globalPitfallsExists = fs.existsSync(GLOBAL_PITFALLS_PATH);
  const syncedRules = {
    antigravityPlugin: fs.existsSync(path.join(PLUGIN_ROOT,'plugin.json')),
    claudeCode: blockExists(path.join(homePath, '.claude', 'CLAUDE.md')),
    codexCli: blockExists(path.join(homePath, '.codex', 'AGENTS.md')),
    geminiCli: blockExists(path.join(homePath, '.gemini', 'GEMINI.md')),
  };

  const pendingReasons = [];
  const lang=resolveLang({globalDir});
  if (!preferencesExists) pendingReasons.push(t('sync.preferencesMissing',{},lang));
  if (!globalPitfallsExists) pendingReasons.push(t('sync.pitfallsMissing',{},lang));
  if (!runtimeInSync) pendingReasons.push(t('sync.runtimeOutdated',{},lang));
  if (platform === 'win32' ? !cliBrainCmdShim : !cliBrainShShim) {
    pendingReasons.push(t('sync.shimMissing',{},lang));
  }
  if (claudeDirExists && (!syncedRules.claudeCode || !claudeHookWired)) {
    pendingReasons.push(t('sync.claudePending',{},lang));
  }
  if (codexDirExists && !syncedRules.codexCli) {
    pendingReasons.push(t('sync.codexPending',{},lang));
  }

  return {
    globalDir: GLOBAL_AGENTS_DIR,
    globalPitfallsExists,preferencesExists,preferencesCount,advisorCacheExists:fs.existsSync(path.join(globalDir,'advisor-cache.json')),
    globalPolicyPath: GLOBAL_POLICY_PATH,
    runtimeInSync,
    cliBrainCmdShim,
    cliBrainShShim,
    syncedRules,
    detectedAgents: { claude: claudeDirExists, codex: codexDirExists, gemini: fs.existsSync(path.join(homePath, '.gemini', 'GEMINI.md')) },
    claudePreToolUseHookWired: claudeHookWired,
    needsSync: pendingReasons.length > 0,
    pendingReasons,
  };
}

function appendGlobalPitfall(text, { includeGemini = false } = {}) {
  const GLOBAL_AGENTS_DIR = globalPath();
  const lang = resolveLang({ globalDir: GLOBAL_AGENTS_DIR });
  const GLOBAL_PITFALLS_PATH=path.join(GLOBAL_AGENTS_DIR,'GLOBAL_PITFALLS.md');
  const cleanText = String(text || '').replace(/[\r\n]+/g, ' ').trim();
  if (!cleanText) throw new Error(t('sync.pitfallRequired', {}, lang));
  if (cleanText.includes(START_MARKER) || cleanText.includes(END_MARKER)) {
    throw new Error(t('sync.pitfallHasMarker', {}, lang));
  }
  if (!fs.existsSync(GLOBAL_PITFALLS_PATH)) {
    runSync({ includeGemini });
  }
  const raw = fs.readFileSync(GLOBAL_PITFALLS_PATH, 'utf8');
  const idx = raw.lastIndexOf(END_MARKER);
  if (idx === -1) throw new Error(t('sync.pitfallMissingEnd', { file: GLOBAL_PITFALLS_PATH, marker: END_MARKER }, lang));
  const line = `- ${cleanText}\n`;
  const updated = `${raw.slice(0, idx).trimEnd()}\n${line}${raw.slice(idx)}`;
  fs.writeFileSync(GLOBAL_PITFALLS_PATH, updated, 'utf8');
  return runSync({ dryRun: false, includeGemini });
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'status';
  const includeGemini = args.includes('--include-gemini');
  const refreshDefaultPitfalls = args.includes('--refresh-defaults');
  const targetIndex = args.indexOf('--targets');
  if (targetIndex !== -1 && (!args[targetIndex + 1] || args[targetIndex + 1].startsWith('--'))) {
    throw new Error(t('sync.targetsRequired', {}, resolveLang()));
  }
  const targets = targetIndex === -1 ? null : args[targetIndex + 1].split(',');
  if (cmd === 'sync') {
    process.stdout.write(
      `${JSON.stringify(runSync({ dryRun: args.includes('--dry-run'), includeGemini, targets, refreshDefaultPitfalls }), null, 2)}\n`,
    );
    return;
  }
  if (cmd === 'dry-run') {
    process.stdout.write(
      `${JSON.stringify(runSync({ dryRun: true, includeGemini, targets, refreshDefaultPitfalls }), null, 2)}\n`,
    );
    return;
  }
  if (cmd === 'status') {
    process.stdout.write(`${JSON.stringify(runStatus(), null, 2)}\n`);
    return;
  }
  if (cmd === 'add-pitfall') {
    const entryParts = [];
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--targets') { i++; continue; }
      if (args[i].startsWith('--')) continue;
      entryParts.push(args[i]);
    }
    process.stdout.write(`${JSON.stringify(appendGlobalPitfall(entryParts.join(' '), { includeGemini }), null, 2)}\n`);
    return;
  }
  process.stdout.write(`${t('sync.help', {}, resolveLang())}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`[sync-agents] ${err?.message || String(err)}\n`);
    process.exit(1);
  }
}
