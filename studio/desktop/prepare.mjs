import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync('../../outputs/NOEMATIC-STUDIO-S2-UX-R1.html','utf8').replaceAll('\r\n','\n');
const script=html.match(/<script>([\s\S]+?)<\/script>/)[0];
const slice=(start,end)=>{
 const i=script.indexOf(start),j=script.indexOf(end,i+1);
 assert(i>=0&&j>i);
 return script.slice(i,j);
};
const shell=slice('function render()','renderModal();')
 .replace('三模型能力对比','能力对比').replace('历史 Token · 窗口比例 · 独立预算','记录与账户窗口').replace('采集控制与演示边界','采集权限')
 .replace('交互原型 · 示例数据','S2 · 本机项目').replace('重置演示','刷新').replace('本地许可采集开启','许可范围内采集');
const js=slice('function esc(','function createInitialState')+slice('function showToast(','function renderRadarSVG')+shell+'}\n'+fs.readFileSync('hub.js','utf8');
new Function(js);
const page=html.replace(script,'<script src="studio.js"></script>');
assert(!/<iframe|@import|https?:|on(click|load)=/i.test(page));
fs.mkdirSync('web',{recursive:true});
fs.writeFileSync('web/studio.js',js);
fs.writeFileSync('web/index.html',page);