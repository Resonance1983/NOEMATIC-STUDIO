import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');

if (!fs.existsSync(distDir)) {
  throw new Error('dist directory missing; run vite build first');
}

const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(full);
  }
}
walk(distDir);

const violations = [];
for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  if (!['.html', '.js', '.css'].includes(ext)) continue;
  const content = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file);

  if (ext === '.html') {
    if (/\son[a-z]+\s*=/i.test(content)) violations.push(`${rel}: inline event handler`);
    if (/<iframe/i.test(content)) violations.push(`${rel}: forbidden iframe`);
    if (/https?:\/\//i.test(content)) violations.push(`${rel}: external URL in HTML`);
  }
  if (ext === '.css') {
    const uncommented = content.replace(/\/\*[\s\S]*?\*\//g, '');
    if (/@import\s+url\(/i.test(uncommented) || /https?:\/\//i.test(uncommented)) {
      violations.push(`${rel}: external URL or @import url in CSS`);
    }
  }
  if (/\bccusage\b/i.test(content)) {
    violations.push(`${rel}: technical jargon 'ccusage' leaked into UI bundle`);
  }
}

if (violations.length) {
  console.error('STATIC_VERIFY_FAILED:\n' + violations.join('\n'));
  process.exit(1);
}

console.log(`STATIC_VERIFY_OK files=${files.length}`);
