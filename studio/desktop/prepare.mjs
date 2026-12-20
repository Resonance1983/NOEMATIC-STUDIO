// Reuse the reviewed Gemini HTML. Only wire its existing project controls.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync('../../outputs/NOEMATIC-STUDIO-S0-v3-UX.html','utf8').replaceAll('\r\n','\n');
let js=html.split('<script>')[1].split('</script>')[0];
function cut(a,b,middle){
 const start=js.indexOf(a),end=js.indexOf(b,start+a.length);
 assert(start>=0&&end>start,a);js=js.slice(0,start)+middle+js.slice(end);
}
cut('  var PROJECT_VERSIONS =','  var HANDOFF_STEPS =','  var PROJECT_VERSIONS = {};\n');
cut('  function renderHome(','  function renderProject(','');
cut('  function renderModels(','  function renderTokens(','');
cut('    /* Light Phase Proportion Breakdown */','  function makeFilterBtn','  }'+String.fromCharCode(10));
cut('  function renderSettings(','  function renderNav()', "  var NAV_ITEMS=[{id:'project',label:'项目交接',icon:'handoff'},{id:'tokens',label:'用量记录',icon:'tokens'}];\n");
cut('    actions.appendChild','  function renderMain()', "    actions.appendChild(el('button',{type:'button',className:'btn btn-sm',onClick:refresh,text:'刷新交接'}));\n  }\n");
cut("    if (state.view === 'home')","  function renderAll()", "    if(state.view==='tokens')renderTokens(main);else renderProject(main);\n  }\n");
cut('    root.appendChild(layerCard);','  function makeLayerTab','    root.appendChild(layerCard);\n  }\n');
cut("      el('div', { className: 'row', style: { gap: '8px' } }, [\n        el('span', { className: 'small', style: { fontWeight: '500' }, text: '模拟本地文件已变动'","    /* L1 / L2 / L3", "    ]));\n");
js=js.replace("'最新 v3 (AGY→Codex)'","'最新 · '+PROJECT_VERSIONS.v3.label").replace("'上一版 v2 (Codex→AGY)'","'上一版 · '+PROJECT_VERSIONS.v2.label")
.replace('最新交接快照 v3','最新交接快照').replace('上一版本 v2','上一版本')
.replace('  renderAll();\n})();',()=>fs.readFileSync('bind.js','utf8')+'\n})();');
cut('  var HANDOFF_STEPS =','  var state = deepClone','');
cut('  function computeTokenStats','  function getPrivacyLabel',fs.readFileSync('stats.js','utf8')+'\n');
js=js.replace("轻量化回看 AGY 与 Codex 的估算 Token 分布。只按本地会话日志推算，明确区分“本地估算”与“未知实际账单”。","仅统计本次联调的 CLI 回执，含探活和发现测试。两个平台的统计口径可能不同。")
.replace("估算总计（输入 + 输出）","回执合计")
.replace("'输入 ' + formatInt(stats.totalIn) + ' · 输出 ' + formatInt(stats.totalOut)","'未拆分输入与输出'")
.replace(" + ' · 输入 ' + formatInt(selectedRow.inTokens) + ' / 输出 ' + formatInt(selectedRow.outTokens)","")
.replace("分时段估算趋势","联调步骤用量").replace("单位：tokens（模拟数据）","单位：tokens（真实回执）")
.replace("已选时段","已选步骤").replace("该时段的输入/输出明细","该步骤的平台明细").replace("合计估算","合计")
.replace("未接入计费 API，仅显示本地估算","Token 数不代表账单").replace("估算 Token 柱状图","Token 柱状图");
assert(js.includes('const invoke='));
new Function(js);
fs.mkdirSync('web',{recursive:true});
fs.writeFileSync('web/studio.js',js);
const shell=html.slice(0,html.indexOf('<script>'))
.replace(/<span class="pill pill-sim"[^>]+>模拟数据<\/span>/,'<span class="pill pill-sim">本机实测 · 合成项目</span>');
fs.writeFileSync('web/index.html',shell+'<script src="studio.js"></script></body></html>');