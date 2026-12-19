import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const html = fs.readFileSync(new URL('../../outputs/Studio-Core-S0-UX-Prototype.html', import.meta.url), 'utf8');
assert.match(html, /connect-src 'none'/i);
assert.doesNotMatch(html, /<(?:script|link|img|iframe|object|embed)\b[^>]*(?:src|href)\s*=/i);
assert.doesNotMatch(html, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB)\b/);
const source = html.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
assert.ok(source);
const script = new vm.Script(source, {filename:'Gemini-design-inline.js'});
console.log('PASS local-only declarations and inline JavaScript syntax');

// Exercise the state/render handlers with a limited DOM fixture. No browser or
// rendering claims; real keyboard, layout and WebView remain user acceptance.
const nodes = new Map();
for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
  const id=match[1];
  if (nodes.has(id)) continue;
  const handlers={};
  nodes.set(id, {id, handlers, dataset:{}, value:'', checked:false, innerHTML:'', textContent:'', className:'', classList:{add(){},remove(){},toggle(){}}, selectedOptions:[{text:'Fixture'}], addEventListener(name,handler){handlers[name]=handler;}});
}
const handlers={};
const document={getElementById:id=>nodes.get(id)??null, querySelectorAll:()=>[], addEventListener:(name,handler)=>{handlers[name]=handler;}};
const context = vm.createContext({document, setTimeout:()=>0, clearTimeout:()=>{}, console:{log(){}}});
script.runInContext(context,{timeout:2000});
const get=id=>nodes.get(id);
assert.match(get('ovKpis').innerHTML,/88,300/);
assert.match(get('uDedupTag').textContent,/9,200/);
assert.equal(get('impOptIn').checked,false);
assert.equal(get('btnImpRun').disabled,true);
get('fTime').handlers.change({target:{value:'today'}});
assert.match(get('ovKpis').innerHTML,/39,100/);
get('costInput').value='2.50';
get('btnSetCost').handlers.click();
assert.match(get('uCostKv').innerHTML,/\$2\.50/);
get('btnUnkCost').handlers.click();
assert.match(get('uCostKv').innerHTML,/未知/);
get('btnResetCost').handlers.click();
assert.match(get('uCostKv').innerHTML,/系统按单价估算/);
get('impOptIn').handlers.change({target:{checked:true}});
get('btnImpPrev').handlers.click();
assert.equal(get('btnImpRun').disabled,false);
get('btnImpRun').handlers.click();
assert.equal(get('btnImpStop').disabled,false);
get('btnImpStop').handlers.click();
assert.match(get('impBox').textContent,/已中止/);
get('btnImpDel').handlers.click();
assert.match(get('impBox').textContent,/彻底删除/);
get('btnGateAudit').handlers.click();
get('btnGateUat').handlers.click();
assert.match(get('gateOverall').textContent,/两项模拟门禁已满足/);
console.log('PASS synthetic DOM fixture: initial rendering, dates, token dedup, cost correction, import lifecycle, and simulated gates');
console.log('Browser visual and accessibility acceptance still pending.');
