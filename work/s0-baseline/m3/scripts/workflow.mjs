import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { withLock } from './lock.mjs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const requiredText = (value) => typeof value === 'string' && value.trim().length > 0;
const pitfallKey = /^[a-z0-9][a-z0-9./-]{0,79}$/;

function approvedChecks(stage, report) {
  if (!stage || !requiredText(stage.id) || !requiredText(report.stage) || stage.id.trim() !== report.stage.trim() ||
      !Array.isArray(stage.checks) || !stage.checks.some((check) => check?.required === true)) {
    throw new Error('验收清单必须与审计阶段一致，并包含强制验收项');
  }
  const checks = new Map();
  for (const check of stage.checks) {
    if (!check || !requiredText(check.id) || typeof check.required !== 'boolean' || checks.has(check.id.trim())) {
      throw new Error('获批清单中的验收项需要唯一 ID 和 required');
    }
    checks.set(check.id.trim(), check.required);
  }
  return checks;
}

function validScore(score) {
  return typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100;
}

export function verdict(report, stage) {
  if (!report || !requiredText(report.auditor) || !requiredText(report.revision) ||
      !Array.isArray(report.authors) || report.authors.length === 0 || report.authors.some((name) => !requiredText(name)) ||
      !Array.isArray(report.checks) || !Array.isArray(report.findings)) {
    throw new Error('审计记录应包含 auditor、authors、revision、checks 和 findings');
  }
  const auditor = report.auditor.trim().toLowerCase();
  if (report.authors.some((name) => name.trim().toLowerCase() === auditor)) {
    throw new Error('审计者不能是该交付物的作者');
  }
  const expected = stage === undefined ? null : approvedChecks(stage, report);
  const { round = 1 } = report;
  const maxRounds = expected ? (stage.maxRounds ?? 2) : (report.maxRounds ?? 2);
  if (expected && report.maxRounds !== undefined && report.maxRounds !== maxRounds) {
    throw new Error('报告中的复审轮数上限与获批清单不一致');
  }
  if (!Number.isSafeInteger(round) || !Number.isSafeInteger(maxRounds) || round < 1 || round > maxRounds) {
    throw new Error('审计轮数必须满足 1 ≤ round ≤ maxRounds');
  }
  const minimumScore = expected ? stage.minimumScore : undefined;
  if (minimumScore !== undefined && !validScore(minimumScore)) throw new Error('审批评分门槛必须为 0 到 100');
  if (expected && report.minimumScore !== undefined && report.minimumScore !== minimumScore) {
    throw new Error('报告中的评分门槛与获批清单不一致');
  }
  if (report.score !== undefined && !validScore(report.score)) throw new Error('审计分数必须为 0 到 100');
  const scoreFailed = minimumScore !== undefined && !(report.score >= minimumScore);
  const ids = new Set();
  for (const check of report.checks) {
    if (!check || !requiredText(check.id) || ids.has(check.id.trim()) || typeof check.required !== 'boolean' ||
        !['pass', 'fail', 'pending'].includes(check.status) || !requiredText(check.evidence)) {
      throw new Error('每条验收项需要唯一 ID、required、状态和证据或待验原因');
    }
    const id = check.id.trim();
    if (expected && (!expected.has(id) || expected.get(id) !== check.required)) {
      throw new Error(`验收项 ${id} 或其 required 与获批清单不一致`);
    }
    ids.add(id);
  }
  if (!expected && !report.checks.some((check) => check.required)) throw new Error('审计至少要包含一条强制验收项');
  for (const finding of report.findings) {
    if (!finding || !['blocker', 'major', 'warning'].includes(finding.severity) ||
        !requiredText(finding.evidence) || !requiredText(finding.summary) || !requiredText(finding.action)) {
      throw new Error('每条发现需要 severity、summary、evidence 和 action');
    }
  }
  const outstanding = report.checks.filter((check) => check.status !== 'pass');
  const blockingChecks = outstanding.filter((check) => check.required).map((check) => check.id.trim());
  const warningChecks = outstanding.filter((check) => !check.required).map((check) => check.id.trim());
  const missingChecks = expected ? [...expected.keys()].filter((id) => !ids.has(id)) : [];
  for (const id of missingChecks) (expected.get(id) ? blockingChecks : warningChecks).push(id);
  const blockingFindings = report.findings.filter((finding) => finding.severity !== 'warning').map((finding) => finding.summary);
  const warningFindings = report.findings.filter((finding) => finding.severity === 'warning').map((finding) => finding.summary);
  const blocked = blockingChecks.length > 0 || blockingFindings.length > 0 || scoreFailed;
  const hasWarnings = warningChecks.length > 0 || warningFindings.length > 0;
  return {
    ...(expected ? { stage: stage.id.trim(), missingChecks } : {}),
    ...(report.score !== undefined ? { score: report.score } : {}),
    ...(minimumScore !== undefined ? { minimumScore, scoreFailed } : {}),
    revision: report.revision, round,
    verdict: blocked ? 'FAIL' : hasWarnings ? 'PASS WITH WARNINGS' : 'PASS',
    next: blocked ? (round === maxRounds ? 'REASSESS_PREMISE' : 'REQUEST_CHANGES') : 'ACCEPT_STAGE',
    blockingChecks, blockingFindings, warningChecks, warningFindings
  };
}

const entryPattern = /^<!-- agy-studio:pitfall ([a-z0-9][a-z0-9./-]{0,79}) -->\r?\n[\s\S]*?^<!-- \/agy-studio:pitfall -->\r?\n?/gm;

async function recordPitfall(project, record) {
  if (!record || typeof record.key !== 'string' || !pitfallKey.test(record.key) ||
      !['rootCause', 'prevention', 'evidence'].every((field) => requiredText(record[field]))) {
    throw new Error('错题需要稳定的 domain/topic 键、rootCause、prevention 和 evidence');
  }
  const { retireKeys = [] } = record;
  if (!Array.isArray(retireKeys) || retireKeys.some((key) => typeof key !== 'string' ||
      !pitfallKey.test(key) || key === record.key)) {
    throw new Error('retireKeys 只能包含经核对的其他错题键');
  }
  const root = await realpath(project);
  let folder = root;
  for (const name of ['.agents', 'agy-studio']) {
    const target = join(folder, name);
    try {
      const existing = await lstat(target);
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new Error('错题本父目录必须是项目内的普通目录');
      }
      const realTarget = await realpath(target);
      const within = relative(root, realTarget);
      if (!within || /^\.\.(?:[/\\]|$)/.test(within) || isAbsolute(within)) {
        throw new Error('错题本目录必须位于项目内');
      }
      folder = realTarget;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await mkdir(target);
      folder = await realpath(target);
    }
  }
  const path = join(folder, 'PITFALLS.md');
  const lock = join(folder, '.pitfalls-lock');
  return withLock(lock, { staleMs: 30000, waitMs: 10000, busyMessage: '错题本正在更新，请稍后重试' }, async () => {
    let text = '# AGY-Studio 项目错题本\n';
    try {
      const file = await lstat(path);
      if (!file.isFile() || file.isSymbolicLink()) throw new Error('错题本必须是项目中的普通文件');
      text = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const item = [`<!-- agy-studio:pitfall ${record.key} -->`, `## ${record.key}`,
      `- 根因：${oneLine(record.rootCause)}`, `- 预防：${oneLine(record.prevention)}`,
      `- 证据：${oneLine(record.evidence)}`, '<!-- /agy-studio:pitfall -->', ''].join(eol);
    let replaced = false;
    const retired = new Set();
    let marker = '\u0000';
    while (text.includes(marker)) marker += '\u0000';
    const updated = text.replace(entryPattern, (block, key) => {
      if (retireKeys.includes(key)) {
        retired.add(key);
        return marker;
      }
      if (key !== record.key) return block;
      if (replaced) return marker;
      replaced = true;
      return item;
    }).replace(new RegExp(`(?:\\r?\\n|${marker})*${marker}(?:\\r?\\n|${marker})*`, 'g'),
      (gap, offset, content) => {
        if (!offset || offset + gap.length === content.length) return '';
        return eol + eol;
      });
    const stage = await mkdtemp(join(folder, '.pitfalls-write-'));
    try {
      const file = join(stage, 'PITFALLS.md');
      await writeFile(file, replaced ? updated : `${updated.trimEnd()}${eol}${eol}${item}`, 'utf8');
      await rename(file, path);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    return { file: path, key: record.key, updated: replaced, retired: [...retired] };
  });
}

function oneLine(text) {
  return String(text || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().replace(/\s+/g, ' ').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function main() {
  const args=process.argv.slice(2);
  const strict=args.includes('--strict-exit');
  const [command, first, second,...extra] = args.filter(a=>a!=='--strict-exit');
  if(extra.length || (strict && (command!=='verdict'||!second)))throw new Error('strict-exit 需要获批清单');
  const load = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  if (command === 'verdict' && first) {
    const result=verdict(await load(first), second ? await load(second) : undefined);
    console.log(JSON.stringify(result,null,2));
    if(strict && result.verdict==='FAIL')process.exitCode=2;
  }
  else if (command === 'pitfall' && first && second) {
    console.log(JSON.stringify(await recordPitfall(first, await load(second)), null, 2));
  } else throw new Error('用法：workflow.mjs verdict <审计.json> [已批准验收项.json] | pitfall <项目目录> <记录.json>');
}

if(resolve(process.argv[1]||'')===fileURLToPath(import.meta.url))await main().catch((error) => {
  console.error(`AGY-Studio: ${error.message}`);
  process.exitCode = 1;
});
