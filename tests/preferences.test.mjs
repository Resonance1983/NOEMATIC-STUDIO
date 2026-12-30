import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ensurePreferencesFile,parsePreferences,addPreference,replacePreference,removePreference,buildPreferencesDigest,validatePreferences} from '../scripts/preferences.mjs';

test('adding to a sparse preference file preserves the custom preamble byte for byte', (t) => {
  const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'noematic-pref-preamble-'));
  t.after(() => fs.rmSync(globalDir, { recursive: true, force: true }));
  const file = path.join(globalDir, 'PREFERENCES.md');
  const preamble = '# My project preferences\r\n\r\n<!--\r\n## A heading inside a comment\r\n-->\r\n\r\nKeep this introduction.\r\n\r\n';
  fs.writeFileSync(file, preamble + '## Visuals\r\n- Keep icons small\r\n');

  assert.equal(validatePreferences(parsePreferences(fs.readFileSync(file, 'utf8'))).valid, false);
  assert.equal(addPreference({ globalDir, category: 'Visuals', text: 'Use readable labels' }).ok, true);
  assert.equal(addPreference({ globalDir, category: 'Flow', text: 'Keep actions reversible' }).ok, true);
  const saved = fs.readFileSync(file, 'utf8');
  assert.equal(saved.slice(0, preamble.length), preamble);
  const parsed = parsePreferences(saved);
  assert.deepEqual(parsed.categories, [
    { name: 'Visuals', items: ['Keep icons small', 'Use readable labels'] },
    { name: 'Flow', items: ['Keep actions reversible'] },
  ]);
  assert.equal(validatePreferences(parsed).valid, false);
});

test('preference bounds, duplicate, edits and digest',t=>{
 const globalDir=fs.mkdtempSync(path.join(os.tmpdir(),'noematic-pref-'));t.after(()=>fs.rmSync(globalDir,{recursive:true,force:true}));
 const file=ensurePreferencesFile({globalDir});
 const category=parsePreferences(fs.readFileSync(file,'utf8')).categories[0].name;
 assert.equal(buildPreferencesDigest({globalDir}),'');
 for(let i=1;i<=5;i++)assert.equal(addPreference({globalDir,category,text:'Item '+i}).ok,true);
 assert.equal(addPreference({globalDir,category,text:' ITEM 1 '}).code,'DUPLICATE');
 assert.equal(addPreference({globalDir,category,text:'extra'}).code,'CATEGORY_FULL');
 assert.equal(addPreference({globalDir,category:'New',text:'x'}).ok,true);
 assert.equal(addPreference({globalDir,category:'Too many',text:'x'}).code,'MAX_CATEGORIES_REACHED');
 assert.equal(replacePreference({globalDir,category,index:1,text:'Changed'}).ok,true);
 assert.equal(removePreference({globalDir,category,index:2}).ok,true);
 assert.match(buildPreferencesDigest({globalDir}),/Changed/);
 assert.equal(validatePreferences(parsePreferences(fs.readFileSync(file,'utf8'))).valid,true);
});

