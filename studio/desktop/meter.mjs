import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
export function meter(lab){
 const phases=[
  ['探活','AGY-probe','Codex-probe'],
  ['首次交接','AGY-outbound'],
  ['反向交接','Codex-return','AGY-resume'],
  ['委派','AGY-manager','Codex-child'],
  ['回收','AGY-collect'],
  ['技能发现','AGY-discover','Codex-discover','Codex-discover-explicit'],
  ['自然语言','Codex-discover-save','Codex-discover-negative','Codex-discover-memory','Codex-discover-restore','Codex-discover-read'],
  ['本地工具','Codex-nativeResume','Codex-nativeNotes']
 ];
 const seen=new Set(),rows=[];
 for(const [label,...keys] of phases){
   for(const k of keys){
     const f=path.join(lab,k+'.json');
     if(!fs.existsSync(f))continue;
     const r=JSON.parse(fs.readFileSync(f,'utf8'));
     assert(r.host+'-'+r.name===k&&!seen.has(k)&&r.ok&&Number.isSafeInteger(r.tokens)&&r.tokens>0);
     seen.add(k);
     rows.push({label,host:r.host,tokens:r.tokens,at:fs.statSync(f).mtimeMs});
   }
 }
 return rows;
}