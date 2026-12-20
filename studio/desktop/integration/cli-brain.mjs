// S0-only model pilot. No project files, historical records or credentials in prompts.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const pilot=path.dirname(process.env.STUDIO_AGY);const home = path.join(pilot, 'isolated-home');
const cwd = path.join(root, 'prompt-workspace');
const outputs = process.env.STUDIO_LAB;
const model = 'gemini-4-neon-high';
const command = process.argv[2];
if (!['probe', 'exec'].includes(command)) throw Error('Expected probe or exec');
const receiptPath = path.join(outputs, `S2-design-${command}.json`);
if (existsSync(receiptPath)) throw Error('One authorized attempt already recorded');
if (command === 'exec') {
  const prior = JSON.parse(readFileSync(path.join(outputs, 'S2-design-probe.json'), 'utf8'));
  if (prior.status !== 'PASS' || prior.model !== model) throw Error('Verified probe required');
}
mkdirSync(cwd, {recursive: true});
const settings = path.join(root, 'session-deny.json');
writeFileSync(settings, JSON.stringify({agentMode:'', toolPermission:'strict', permissions:{allow:[], ask:[], deny:['read_file(*)','write_file(*)','read_url(*)','execute_url(*)','command(*)','mcp(*)']}}));
const prompt = command === 'probe'
  ? 'This is a text-only synthetic route probe. Do not use any tools or inspect files. Reply exactly STUDIO_S0_ROUTE_OK.'
  : readFileSync(path.join(root, 'design-prompt.txt'), 'utf8');
const env = {...process.env, USERPROFILE:home, HOME:home, APPDATA:home, LOCALAPPDATA:home, AGY_CONFIG_DIR:home};
const receipt = {status:'STARTED', requestedModel:model, model:null, usage:null, toolSteps:0, durationSeconds:null};
writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
const child = spawn(process.env.STUDIO_AGY, ['--print', prompt, '--model', model, '--output-format', 'stream-json', '--no-server', '--sandbox', '--disable-slash-commands', '--settings', settings, '--print-timeout', command === 'probe' ? '120s':'900s'], {cwd, env, stdio:['ignore','pipe','pipe'], windowsHide:true});
let buffer = '';
let result;
let stderrBytes = 0;
let invalid = false;
const parse = line => {
  if (!line.trim()) return;
  let event;
  try { event = JSON.parse(line); } catch { invalid = true; return; }
  if(event.event==='init'){receipt.model=event.init?.model??null;if(receipt.model!==model)child.kill();}
  if (event.event === 'step_update' && (event.step_update?.step_type === 'tool' || event.step_update?.subagent_info)) {
    receipt.toolSteps++;
    child.kill();
  }
  if (event.event === 'result') result = event.result;
};
child.stdout.setEncoding('utf8');
child.stdout.on('data', chunk => {
  buffer += chunk;
  if (buffer.length > 2_000_000) { invalid = true; child.kill(); return; }
  const lines = buffer.split(/\r?\n/); buffer = lines.pop();
  for (const line of lines) parse(line);
});
child.stderr.on('data', chunk => {stderrBytes += chunk.length;});
const exit = await new Promise(resolve => {child.once('error', () => resolve(-1)); child.once('close', resolve);});
parse(buffer);
receipt.exit = exit;
receipt.stderrBytes = stderrBytes;
receipt.usage = result?.usage ?? null;
receipt.durationSeconds = result?.duration_seconds ?? null;
receipt.resultStatus = result?.status ?? null;
const verified = exit === 0 && !invalid && receipt.model === model && receipt.toolSteps === 0 && result?.status === 'SUCCESS';
if (command === 'probe') {
  receipt.status = verified && result.response?.trim() === 'STUDIO_S0_ROUTE_OK' ? 'PASS' : 'FAIL';
} else {
  const html = result?.response?.trim().replace(/^```html\s*/i,'').replace(/\s*```$/,'');
  if (verified && /^<!doctype html>/i.test(html ?? '') && /<\/html>\s*$/i.test(html)) {
    writeFileSync(path.join(outputs, 'S2-knowledge.html'), html);
    receipt.status = 'PASS';
  } else receipt.status = 'FAIL';
}
// Error metadata may contain account information; leave raw details in official CLI only.
writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
console.log(JSON.stringify(receipt, null, 2));
if (receipt.status !== 'PASS') process.exitCode = 1;
