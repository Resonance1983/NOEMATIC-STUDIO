#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTRACT_REL_PATH,
  DEFAULT_CONTRACT,
  inspectProjectContract,
  readJsonSafe,
  validateContractObject,
  writeJsonAtomic,
} from './contract.mjs';
import {
  STUDIO_REL_DIR,
  ensureStudioLayout,
  inspectGitState,
  loadHandoffSettings,
} from './handoff.mjs';
import { runStatus as inspectGlobalSyncStatus } from './sync-agents.mjs';
import { hasCodegraphIndex } from './codegraph-index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function printHelp() {
  process.stdout.write(
    [
      '用法: node scripts/init-project.mjs ["<项目目录>"] [选项]',
      '',
      '选项:',
      '  --with-graph           M1 仅允许与 --dry-run 一起预览',
      '  --graph-dir "<子目录>"  指定 CodeGraph 索引目录（相对项目目录或绝对路径，适合大型仓库或 Monorepo 聚焦核心源码子目录）',
      '  --skip-prepare         跳过 upstreams.mjs prepare 上游依赖与缓存检查',
      '  --skip-contract        跳过默认 .agents/agy-studio/contract.json 初始化',
      '  --dry-run              仅只读预览初始化计划与现状，不创建目录或修改文件',
      '  --help, -h             显示帮助',
    ].join('\n') + '\n',
  );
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
  if (opts.withGraph && !opts.dryRun) throw new Error('M1 不允许安装或同步外部图谱');
  if (!fs.existsSync(projectRoot) || !fs.statSync(projectRoot).isDirectory()) {
    throw new Error(`项目目录不存在或不是目录: ${projectRoot}`);
  }

  const pluginVersion = readJsonSafe(path.join(PLUGIN_ROOT, 'plugin.json'), {})?.version || 'unknown';
  const settings = loadHandoffSettings();
  const git = inspectGitState(projectRoot);
  const studioDir = path.join(projectRoot, STUDIO_REL_DIR);
  const handoffPath = resolveScopedPath(projectRoot, settings.relativePath);
  const historyDir = resolveScopedPath(projectRoot, settings.historyRelativeDir);
  const imagesDir = resolveScopedPath(projectRoot, settings.imagesRelativeDir);
  const contractPath = path.join(projectRoot, CONTRACT_REL_PATH);
  // Validate before creating anything, including local Git excludes.
  const preflight = inspectProjectContract(projectRoot);
  if (preflight.exists && (!preflight.valid || preflight.contract.schemaVersion !== 1)) {
    process.exitCode = 2;
    console.log(JSON.stringify({ok:false,contractBlocked:true,dryRun:opts.dryRun,projectRoot,
      contract:{contractPath,valid:false,errors:preflight.valid?['不支持的契约版本']:preflight.errors}}));
    return;
  }
  const graphTarget = opts.graphDir ? path.resolve(projectRoot, opts.graphDir) : projectRoot;
  if (opts.graphDir && (!fs.existsSync(graphTarget) || !fs.statSync(graphTarget).isDirectory())) {
    throw new Error(`--graph-dir 指定目录不存在: ${graphTarget}`);
  }

  let layoutResult;
  if (opts.dryRun) {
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
  if (opts.skipContract) {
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
  if (opts.skipPrepare || opts.dryRun) {
    upstreamsResult = { skipped: true, reason: opts.dryRun ? 'dry-run' : 'skip-prepare' };
  } else {
    try {
      upstreamsResult = runJsonChild('upstreams.mjs', ['prepare', '--check-only', '--project', projectRoot], 30000);
    } catch (err) {
      upstreamsResult = { status: 'warning', error: err?.message || String(err) };
    }
  }

  const alreadyIndexed = hasCodegraphIndex(graphTarget);
  const codegraphResult = {
      status: alreadyIndexed ? 'already-indexed' : opts.withGraph ? 'would-ensure-on-apply' : 'not-initialized',
      targetDir: graphTarget,
      recommendedCommand: null,
  };

  let l1Sync;
  try {
    l1Sync = inspectGlobalSyncStatus();
  } catch (err) {
    l1Sync = { needsSync: null, error: err?.message || String(err) };
  }

  if (contractResult.valid === false) process.exitCode = 2;
  const nextSteps = [];
  if (contractResult.created) {
    nextSteps.push('已生成默认契约 .agents/agy-studio/contract.json，可按需补充 roles（subagent/external_cli/mcp_cli）、protectedPaths 与 forbiddenWriteRoots。');
  } else if (contractResult.existed && contractResult.valid === false) {
    nextSteps.push(`检测到现有 contract.json 存在校验问题，请修复后运行 contract.mjs validate "${projectRoot}"。`);
  }
  if (codegraphResult.status === 'not-initialized' || codegraphResult.status === 'would-ensure-on-apply') {
    nextSteps.push('M1 仅检查图谱状态，未安装或建立索引。');
  }
  if (l1Sync?.needsSync) {
    nextSteps.push('全局同步状态仅供参考，M1 不接管既有安装。');
  }
  if (nextSteps.length === 0) {
    nextSteps.push('可通过 /agy-studio 离线试算，M1 不派发任务。');
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: contractResult.valid !== false,
        contractBlocked: contractResult.valid === false,
        dryRun: opts.dryRun,
        pluginVersion,
        projectRoot,
        git,
        layout: layoutResult,
        contract: contractResult,
        upstreams: upstreamsResult,
        codegraph: codegraphResult,
        l1Sync,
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
