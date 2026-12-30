import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { processIsAlive, withLock } from './lock.mjs';
import { ensureGitExcludeEntries } from './handoff.mjs';
import { buildPonytailBlock, loadAutoAccelerateConfig } from './auto-accelerate.mjs';
import {
  globalDir, homeDir, pluginRoot, readJsonSafe, writeJsonAtomic, findAgyBin, hasCodegraphIndex, direct,
} from './core.mjs';
import { resolveLang, t } from './i18n.mjs';

const exec = promisify(execFile);
const config = readJsonSafe(join(pluginRoot(), 'upstreams.json'));
const dataDir = () => resolve(process.env.NOEMATIC_STUDIO_DATA || process.env.PLUGIN_DATA || globalDir());
const refreshMs = config.refreshHours * 60 * 60 * 1000;
const versionPattern = /^\d+\.\d+\.\d+$/;
const commitPattern = /^[a-f0-9]{40}$/;
const registry = 'https://registry.npmjs.org/';
const installName = /^install-[A-Za-z0-9]+$/;
const msg = (key, vars = {}) => t(key, vars, resolveLang());
const usage = (syntax) => msg('config.helpUsage').replace(/node .*/, `node scripts/upstreams.mjs ${syntax}`);
const graphLock = (data) => join(data, '.codegraph-lock');
const graphLockOptions = () => ({
  staleMs: 30000,
  waitMs: 230000,
  busyMessage: msg('upstreams.graphBusy'),
});
const graphEnv = (data) => ({
  ...process.env, CODEGRAPH_TELEMETRY: '0', CODEGRAPH_NO_DOWNLOAD: '1',
  CODEGRAPH_INSTALL_DIR: join(data, 'codegraph-artifacts'),
});
const graphExclude = '.codegraph/';

async function projectDirectory(parameter) {
  const root = resolve(parameter);
  const cwd = await realpath(root).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(msg('handoffProjectMissing', { root }));
  });
  if (!(await stat(cwd)).isDirectory()) throw new Error(msg('handoffProjectMissing', { root }));
  return cwd;
}

async function fetchPublic(url, format) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Noematic-Studio', Accept: format === 'text' ? 'text/plain' : 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(msg('upstreams.httpError', { host: new URL(url).hostname, status: response.status }));
  return response[format]();
}

const checkedRecently = (record, force) => !force && record && Date.now() - record.checkedAt < refreshMs;

function usableGraph(data) {
  const record = readJsonSafe(join(data, 'codegraph.json'));
  if (!record || !versionPattern.test(record.version) || !installName.test(record.install)) return null;
  const shim = graphShim(join(data, record.install));
  return existsSync(shim) ? { ...record, shim } : null;
}

const graphShim = (prefix) => join(prefix, 'node_modules', '@colbymchenry', 'codegraph', 'npm-shim.js');

async function installGraph(data, version, current) {
  const prefix = await mkdtemp(join(data, 'install-'));
  const npmCli = [process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    .find((path) => path && basename(path) === 'npm-cli.js' && existsSync(path));
  try {
    if (!npmCli && process.platform === 'win32') throw new Error(msg('sync.dirMissing', { dir: 'npm-cli.js' }));
    const flags = ['install', '--prefix', prefix, '--no-save', '--ignore-scripts', '--no-audit', '--no-fund',
      '--fetch-retries=0', '--fetch-timeout=60000', '--registry', registry, `${config.codegraph.package}@${version}`];
    await exec(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...flags] : flags, {
      cwd: prefix, timeout: 90000, windowsHide: true,
      env: { ...process.env, npm_config_cache: join(data, 'npm-cache') }
    }).catch((err) => {
      const detail = err?.stderr?.trim()?.split(/\r?\n/)?.slice(-2)?.join(' | ');
      const message = msg('upstreams.graphInstallFailed', { version });
      throw new Error(detail ? `${message} (${detail})` : message);
    });
    const shim = graphShim(prefix);
    const probe = await exec(process.execPath, [shim, 'version'], {
      cwd: prefix, timeout: 12000, windowsHide: true, env: graphEnv(data)
    }).catch(() => { throw new Error(msg('upstreams.graphStartFailed', { version })); });
    if (probe.stdout.trim() !== version) throw new Error(msg('upstreams.graphVersionMismatch'));
    const record = { version, install: basename(prefix), previous: current?.install, checkedAt: Date.now() };
    writeJsonAtomic(join(data, 'codegraph.json'), record);
    await pruneGraphInstalls(data, record).catch(() => {});
    return { ...record, shim, result: 'updated' };
  } catch (error) {
    await rm(prefix, { recursive: true, force: true });
    throw error;
  }
}

async function refreshGraph(data, force = false) {
  const observed = usableGraph(data);
  if (checkedRecently(observed, force)) return { ...observed, result: 'cached' };
  await mkdir(data, { recursive: true });
  return withLock(graphLock(data), graphLockOptions(), async () => {
    const current = usableGraph(data);
    if (checkedRecently(current, false) &&
        (!force || current.install !== observed?.install || current.checkedAt !== observed?.checkedAt)) {
      return { ...current, result: 'cached' };
    }
    return updateGraph(data, current);
  });
}

async function updateGraph(data, current) {
  let attemptedVersion;
  try {
    const packagePath = config.codegraph.package.replace('/', '%2f');
    const { version } = await fetchPublic(`${registry}${packagePath}/latest`, 'json');
    if (typeof version !== 'string' || !versionPattern.test(version)) throw new Error(msg('upstreams.graphVersionUnsupported'));
    if (version !== current?.version) {
      attemptedVersion = version;
      return await installGraph(data, version, current);
    }
    const record = { version, install: current.install, previous: current.previous, checkedAt: Date.now() };
    writeJsonAtomic(join(data, 'codegraph.json'), record);
    await pruneGraphInstalls(data, record).catch(() => {});
    return { ...current, ...record, result: 'current' };
  } catch (error) {
    if (current) return { ...current, result: 'fallback', warning: error.message };
    if (attemptedVersion === config.codegraph.baseline) throw error;
    return { ...await installGraph(data, config.codegraph.baseline), result: 'fallback', warning: error.message };
  }
}

async function pruneGraphInstalls(data, { install, previous }) {
  const root = await realpath(data);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !installName.test(entry.name) || [install, previous].includes(entry.name)) continue;
    try {
      const folder = await realpath(join(root, entry.name));
      if (!samePath(dirname(folder), root) || basename(folder) !== entry.name) continue;
      if (Date.now() - (await stat(folder)).mtimeMs < 86400000) continue;
      const leases = (await readdir(folder)).map((name) => /^\.lease-(\d+)-/.exec(name)).filter(Boolean);
      if (leases.some((lease) => processIsAlive(Number(lease[1])))) continue;
      await rm(folder, { recursive: true, force: true });
    } catch {
      // Windows can retain file handles. A future refresh retries cleanup.
    }
  }
}

async function latestCommit(repository) {
  const { stdout } = await exec('git', ['ls-remote', repository, 'refs/heads/main'], {
    timeout: 12000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  }).catch(() => { throw new Error(msg('upstreams.githubCommitQueryFailed')); });
  const commit = stdout.split(/\s+/)[0];
  if (!commitPattern.test(commit)) throw new Error(msg('upstreams.mainCommitInvalid'));
  return commit;
}

async function getDocuments(source, revision) {
  const slug = new URL(source.repository).pathname;
  const docs = await Promise.all(source.files.map(async (path) => {
    const text = await fetchPublic(`https://raw.githubusercontent.com${slug}/${revision}/${path}`, 'text');
    const name = path.split('/').at(-2);
    if (text.length > 100000 || !text.startsWith('---') || !text.includes(`name: ${name}`)) {
      throw new Error(msg('upstreams.documentFormatChanged', { path }));
    }
    return [path, text];
  }));
  return Object.fromEntries(docs);
}

async function refreshPonytail(data, force = false) {
  const path = join(data, 'ponytail.json');
  const source = config.ponytail;
  const stored = readJsonSafe(path);
  const current = stored && commitPattern.test(stored.revision) &&
    source.files.every((path) => typeof stored.docs?.[path] === 'string') ? stored : null;
  if (checkedRecently(current, force)) return { ...current, result: 'cached' };
  let revision;
  let docs;
  let warning;
  try {
    revision = await latestCommit(source.repository);
    docs = revision === current?.revision ? current.docs : await getDocuments(source, revision);
  } catch (error) {
    if (current) return { ...current, result: 'fallback', warning: error.message };
    revision = source.baseline;
    docs = await getDocuments(source, revision);
    warning = error.message;
  }
  const record = { revision, docs, checkedAt: warning ? 0 : Date.now() };
  writeJsonAtomic(path, record);
  return { ...record, result: warning ? 'fallback' : revision === current?.revision ? 'current' : 'updated', warning };
}

function summary(record) {
  return { version: record.version ?? record.revision, status: record.result, warning: record.warning };
}

async function fastStatus(project, { queryCli = true } = {}) {
  const { plugin, server, repository } = config['agy-fast'];
  const info = { repository, plugin, mcpServer: `${plugin}_${server}` };
  const workspace = await projectDirectory(project || process.cwd());
  const [client, top] = await Promise.all([
    queryCli ? listNativePlugins(workspace) : { status: 'not-queried', entries: [] },
    exec('git', ['rev-parse', '--show-toplevel'], { cwd: workspace, timeout: 3000, windowsHide: true })
      .then(({ stdout }) => realpath(stdout.trim())).catch(() => '')
  ]);
  const result = { ...info, cli: client.status };
  const entries = client.entries.filter((entry) => entry?.name === plugin);
  const registered = entries.find((entry) => entry.enabled === true) ?? entries[0];
  if (registered?.enabled === true) return { ...result, version: registered.version, status: 'enabled' };

  const roots = [];
  const fromRoot = top ? relative(top, workspace) : '..';
  const inRepo = !isAbsolute(fromRoot) && !/^\.\.(?:[/\\]|$)/.test(fromRoot);
  for (let folder = workspace; ; folder = dirname(folder)) {
    roots.push({ scope: 'workspace', path: join(folder, '.agents') });
    if (!inRepo || samePath(folder, top) || dirname(folder) === folder) break;
  }
  roots.push({ scope: 'global', path: join(process.env.GEMINI_HOME || join(homeDir(), '.gemini'), 'config') });
  let invalid;
  for (const { scope, path } of roots) {
    const direct = await findFastMcp(join(path, 'mcp_config.json'), plugin);
    if (direct) return { ...result, scope, mcpServer: direct, status: 'mcp-configured' };
    if (registered) continue;
    const install = await findFastPlugin(join(path, 'plugins'), plugin, server);
    if (install?.status === 'installed') return { ...result, scope, ...install };
    if (install) invalid ??= { ...result, scope, ...install };
  }
  if (registered) return { ...result, version: registered.version, status: registered.enabled === false ? 'disabled' : 'installed' };
  return invalid ?? { ...result, status: 'not-detected' };
}

async function listNativePlugins(cwd) {
  const command = findAgyBin();
  if (!command) return { status: 'not-found', entries: [] };
  try {
    const { stdout } = await exec(command, ['plugin', 'list', '--json'], { cwd, timeout: 5000, windowsHide: true });
    const entries = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    if (Array.isArray(entries)) return { status: 'available', entries };
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'not-found', entries: [] };
  }
  return { status: 'unavailable', entries: [] };
}

async function findFastPlugin(root, plugin, server) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    return error.code === 'ENOENT' ? null : { status: 'unavailable', warning: msg('upstreams.pluginDirectoryUnavailable', { path: root }) };
  }
  const names = entries.filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name).sort((a, b) => Number(b === plugin) - Number(a === plugin));
  let invalid;
  for (const name of names) {
    let candidate = name === plugin || name.startsWith(`${plugin}-`);
    try {
      const path = join(root, name);
      const manifest = readJsonSafe(join(path, '.antigravity-plugin', 'plugin.json')) ??
        readJsonSafe(join(path, 'plugin.json'));
      if (manifest && manifest.name !== plugin) continue;
      if (manifest?.name === plugin) {
        candidate = true;
        const mcp = readJsonSafe(join(path, 'mcp_config.json'));
        if (mcp?.mcpServers?.[server]) return { status: 'installed', version: manifest.version };
      }
    } catch {
      // Keep checking other installations when one hand-installed folder is broken.
    }
    if (candidate) invalid = { status: 'unavailable', warning: msg('upstreams.fastDefinitionMissing') };
  }
  return invalid;
}

async function findFastMcp(path, plugin) {
  let config;
  try {
    const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
    const withoutComments = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      (token) => token.startsWith('"') ? token : '');
    config = JSON.parse(withoutComments.replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g,
      (token) => token.startsWith('"') ? token : ''));
  } catch {
    return null;
  }
  return Object.entries(config?.mcpServers ?? {}).find(([name, entry]) => entry && entry.disabled !== true && (
    name === plugin || name.startsWith(`${plugin}_`) ||
    [entry?.command, ...(Array.isArray(entry?.args) ? entry.args : [])].some((value) =>
      typeof value === 'string' && /(?:^|[\\/\s])agy-fast(?:[@\\/\s]|$)/i.test(value))))?.[0];
}

function samePath(first, second) {
  const left = resolve(first);
  const right = resolve(second);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

export async function prepareUpstreams({ force = false, project, checkOnly = false } = {}) {
  const data = dataDir();
  const providers = {
    codegraph: checkOnly ? cachedSummary(usableGraph(data)) : refreshGraph(data, force).then(summary),
    ponytail: checkOnly ? cachedSummary(readJsonSafe(join(data, 'ponytail.json'))) : refreshPonytail(data, force).then(summary),
    'agy-fast': fastStatus(project, { queryCli: !checkOnly })
  };
  const results = await Promise.allSettled(Object.values(providers));
  return Object.fromEntries(results.map((item, index) => [Object.keys(providers)[index], item.status === 'fulfilled' ?
    item.value : { status: 'unavailable', warning: item.reason.message }]));
}

function cachedSummary(record) {
  return record ? summary({ ...record, result: 'cached' }) : { status: 'not-cached' };
}

const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.cs', '.py', '.go', '.rs',
  '.java', '.kt', '.kts', '.cpp', '.cc', '.cxx', '.c', '.h', '.hpp',
  '.vue', '.svelte', '.rb', '.php', '.swift', '.dart', '.lua', '.gd', '.scala', '.ex', '.exs'
]);
const SKIP_SCAN_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'bin', 'binaries', 'obj', '.next', '.nuxt',
  '.venv', 'venv', '__pycache__', 'target', '.agents', '.codegraph', '.vs', 'library', 'temp', 'logs',
  'intermediate', 'deriveddatacache'
]);

async function countSourceFiles(root, limit, maxDepth = 8) {
  let count = 0;
  async function walk(dir, depth) {
    if (count >= limit || depth > maxDepth) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (count >= limit) return;
      if (entry.isDirectory()) {
        if (SKIP_SCAN_DIRS.has(entry.name.toLowerCase())) continue;
        await walk(join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        if (dot > 0 && SOURCE_EXTS.has(entry.name.slice(dot).toLowerCase())) {
          count += 1;
        }
      }
    }
  }
  await walk(root, 0);
  return count;
}

async function withGraphLease(data, fn) {
  if (!usableGraph(data)) await refreshGraph(data);
  const { graph, lease } = await withLock(graphLock(data), graphLockOptions(), async () => {
    const graph = usableGraph(data);
    if (!graph) throw new Error(msg('upstreams.graphCacheUnavailable'));
    const lease = await mkdtemp(join(data, graph.install, `.lease-${process.pid}-`));
    return { graph, lease };
  });
  try {
    return await fn(graph);
  } finally {
    await rmdir(lease).catch(() => {});
  }
}

async function execGraphQuiet(cwd, args) {
  const data = dataDir();
  return withGraphLease(data, async (graph) => {
    const { stdout, stderr } = await exec(process.execPath, [graph.shim, ...args], {
      cwd, timeout: 120000, windowsHide: true, env: graphEnv(data), maxBuffer: 2 * 1024 * 1024
    });
    return { stdout: stdout.trim(), stderr: stderr.trim() };
  });
}

export async function probeGraph(parameter) {
  if (!parameter || parameter.startsWith('--')) throw new Error(usage('graph probe <project-dir>'));
  const project = await projectDirectory(parameter);
  const indexed = hasCodegraphIndex(project);
  return { project, indexed, status: indexed ? 'index-present' : 'not-initialized' };
}

export async function ensureGraph(parameter, extraArgs = []) {
  if (!parameter || parameter.startsWith('--')) {
    throw new Error(usage('graph ensure <project-dir> [--min-files N] [--force]'));
  }
  const cwd = await projectDirectory(parameter);
  const aaCfg = loadAutoAccelerateConfig();
  const force = extraArgs.includes('--force');
  const minIdx = extraArgs.indexOf('--min-files');
  const minParsed = minIdx !== -1 ? Number(extraArgs[minIdx + 1]) : NaN;
  const minFiles = Number.isFinite(minParsed) && minParsed > 0
    ? Math.round(minParsed)
    : Math.max(1, Number(aaCfg.codegraphMinSourceFiles || 5));

  const alreadyIndexed = hasCodegraphIndex(cwd);
  if (!force && aaCfg.codegraphAutoInit === false) {
    return { status: 'disabled', project: cwd, indexed: alreadyIndexed };
  }

  if (alreadyIndexed) {
    const gitExcluded = ensureGitExcludeEntries(cwd, [graphExclude]);
    try {
      const res = await execGraphQuiet(cwd, ['sync']);
      return {
        status: 'synced',
        project: cwd,
        indexed: true,
        gitExcluded,
        summary: (res.stdout || res.stderr).split(/\r?\n/).slice(-3).join(' | ')
      };
    } catch (error) {
      return { status: 'stale_index', project: cwd, indexed: true, gitExcluded, warning: error.message };
    }
  }

  const sourceFilesFound = await countSourceFiles(cwd, minFiles);
  if (!force && sourceFilesFound < minFiles) {
    return {
      status: 'deferred_greenfield',
      project: cwd,
      indexed: false,
      sourceFilesFound,
      minSourceFiles: minFiles,
      nextTrigger: 'stage1-round1-before-audit'
    };
  }

  try {
    const res = await execGraphQuiet(cwd, ['init', '--yes', '--local-only']);
    if (!hasCodegraphIndex(cwd)) throw new Error(msg('upstreams.graphIndexMissing'));
    const gitExcluded = ensureGitExcludeEntries(cwd, [graphExclude]);
    return {
      status: 'initialized',
      project: cwd,
      indexed: true,
      sourceFilesFound,
      minSourceFiles: minFiles,
      gitExcluded,
      summary: (res.stdout || res.stderr).split(/\r?\n/).slice(-3).join(' | ')
    };
  } catch (error) {
    return { status: 'unavailable', project: cwd, indexed: false, sourceFilesFound, warning: error.message };
  }
}

function validateGraphQuery(query) {
  if (!query?.trim() || query.startsWith('-')) throw new Error(usage('graph explore <project-dir> <query>'));
}

export async function exploreGraph(parameter, query) {
  if (!parameter || parameter.startsWith('--')) throw new Error(usage('graph explore <project-dir> <query>'));
  validateGraphQuery(query);
  const project = await projectDirectory(parameter);
  return { project, ...await execGraphQuiet(project, ['explore', '--', query]) };
}

async function runGraph(action, parameter, ...rest) {
  if (action === 'ensure') {
    console.log(JSON.stringify(await ensureGraph(parameter, rest), null, 2));
    return;
  }
  const query = rest[0];
  let cwd;
  let args;
  if (action === 'serve') {
    args = ['serve', '--mcp', '--no-telemetry'];
  } else {
    if (!['init', 'status', 'sync', 'index', 'explore'].includes(action) || !parameter) {
      throw new Error(usage('graph <ensure|init|status|sync|index|explore> <project-dir> [query]'));
    }
    cwd = await projectDirectory(parameter);
    if (action === 'explore') validateGraphQuery(query);
    args = [action, ...(action === 'init' ? ['--yes', '--local-only'] : []),
      ...(action === 'explore' ? ['--', query] : [])];
  }
  const data = dataDir();
  const env = graphEnv(data);
  await withGraphLease(data, async (graph) => {
    const child = spawn(process.execPath, [graph.shim, ...args], {
      cwd, stdio: 'inherit', windowsHide: true,
      env: action === 'serve' ? { ...env, CODEGRAPH_HOST_PPID: String(process.ppid) } : env
    });
    await new Promise((done, reject) => {
      child.once('error', reject);
      child.once('exit', (status) => {
        process.exitCode = status ?? 1;
        done();
      });
    });
  });
  if (action === 'init' && cwd && (!process.exitCode || process.exitCode === 0)) {
    ensureGitExcludeEntries(cwd, [graphExclude]);
  }
}

async function findExamples(terms, language) {
  if (!terms || terms.length > 100 || !/^[\p{L}\p{N} ._+#/-]+$/u.test(terms) ||
      !language || language.length > 25 || !/^[\p{L}\p{N} +#-]+$/u.test(language)) {
    throw new Error(usage('examples "<public technical keywords>" "<language>"'));
  }
  const activeSince = new Date(Date.now() - 425 * 86400000).toISOString().slice(0, 10);
  const query = `${terms} language:"${language}" archived:false fork:false stars:>=50 pushed:>=${activeSince}`;
  const url = new URL('https://api.github.com/search/repositories');
  url.search = new URLSearchParams({ q: query, sort: 'stars', per_page: '30' });
  const data = await fetchPublic(url, 'json');
  if (!Array.isArray(data.items)) throw new Error(msg('upstreams.githubSearchMissingProjects'));
  const noise = /\b(awesome|tutorial|demo|boilerplate|course|starter|example|homework|practice)\b/i;
  return data.items.filter((repo) => !repo.fork && !repo.archived && !repo.disabled && repo.license?.spdx_id &&
    repo.license.spdx_id !== 'NOASSERTION' && repo.size >= 80 && !noise.test(`${repo.name} ${repo.description || ''}`))
    .sort((first, second) => exampleScore(second) - exampleScore(first))
    .slice(0, 5)
    .map((repo) => ({ title: repo.full_name, url: repo.html_url, license: repo.license.spdx_id,
      pushedAt: repo.pushed_at, stars: repo.stargazers_count, defaultBranch: repo.default_branch,
      topics: repo.topics?.slice(0, 6), description: repo.description }));
}

function exampleScore(repo) {
  const monthsSincePush = Math.max(0, Date.now() - Date.parse(repo.pushed_at)) / (30 * 86400000);
  return Math.log10(repo.stargazers_count + 1) + 1 / (1 + monthsSincePush);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'examples') {
    console.log(JSON.stringify(await findExamples(...args), null, 2));
    return;
  }
  if (command === 'fast') {
    console.log(JSON.stringify(await fastStatus(args[0]), null, 2));
    return;
  }
  if (command === 'graph' && args[0] === 'probe') {
    console.log(JSON.stringify(await probeGraph(args[1]), null, 2));
    return;
  }
  const checkOnly = command === 'prepare' && args.includes('--check-only');
  if (command === 'prepare') {
    const index = args.indexOf('--project');
    const project = index === -1 ? undefined : args[index + 1];
    if (index !== -1 && (!project || project.startsWith('--'))) throw new Error(usage('prepare [--project <project-dir>] [--refresh|--check-only]'));
    const report = await prepareUpstreams({ force: args.includes('--refresh'), project, checkOnly });
    console.log(JSON.stringify(checkOnly ? { checkOnly, ...report } : report, null, 2));
  }
  else if (command === 'graph') await runGraph(...args);
  else if (command === 'ponytail-digest') {
    await refreshPonytail(dataDir()).catch(() => {});
    const modeIdx = args.indexOf('--mode');
    const modeArg = modeIdx !== -1 ? args[modeIdx + 1] : args[0];
    const mode = modeArg === 'full' || modeArg === 'compact' ? modeArg : loadAutoAccelerateConfig().ponytailInjectMode;
    process.stdout.write(`${buildPonytailBlock(mode)}\n`);
  }
  else if (command === 'read') {
    const [name, path] = args;
    if (name !== 'ponytail' || !config.ponytail.files.includes(path)) {
      throw new Error(usage('read ponytail skills/ponytail/SKILL.md'));
    }
    const record = await refreshPonytail(dataDir());
    console.error(`${config.ponytail.repository}/blob/${record.revision}/${path}${record.warning ? ` (${record.warning})` : ''}`);
    process.stdout.write(record.docs[path]);
  } else throw new Error(usage('<prepare|fast|read|ponytail-digest|graph|examples>'));
}

if (direct(import.meta.url)) {
  await main().catch((error) => {
    console.error(`Noematic-Studio: ${error.message}`);
    process.exitCode = 1;
  });
}
