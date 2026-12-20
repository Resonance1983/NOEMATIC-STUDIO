const invoke=window.__TAURI__.core.invoke;
let state={nav:'overview',modelView:'profile'},busy=false,version=0,filter='',modal=document.getElementById('modal-root');
const btn=(title,action,value='',style='btn-sm')=>`<button class="btn ${style}" data-action="${action}" data-value="${esc(value)}">${esc(title)}</button>`;
const card=(title,body,action='')=>`<section class="card"><div class="card-head"><h3 class="card-title">${esc(title)}</h3>${action}</div>${body}</section>`;
const page=(label,title,desc,body)=>`<div class="page-head"><div><div class="eyebrow">${label}</div><h1 class="page-title">${esc(title)}</h1><p class="page-desc">${esc(desc)}</p></div></div><div class="stack">${body}</div>`;
const small=t=>'<p class="card-sub">'+esc(t)+'</p>';
const time=t=>t?new Date(t).toLocaleString():'未知';
const grid=a=>'<div class="grid-2">'+a.join('')+'</div>';
const bar=p=>`<div class="bar-track"><div class="bar-fill" style="width:${Number(p)}%"></div></div>`;
const getActiveProject=()=>({name:state.root.split(/[\\/]/).pop()});
function quota(i){
 const q=i.quota;
 if(i.status!=='connected')return small(i.linked?'配置已变动，请检查连接。':'接入后显示官方额度窗口。');
 return (q?.windows||[]).map(w=>`<div style="margin-bottom:14px"><div class="card-head"><span>${esc(w.label)}</span><strong>${Number(w.left.toFixed(1))}% 剩余</strong></div>${bar(w.left)}${small('重置于 '+time(w.reset))}</div>`).join('')+
 small((q?.mode||'额度未知')+' · '+(q?.stale||!q?.at||Date.now()-q.at>360000?'未更新 · ':'')+time(q?.at));
}
const quotas=()=>grid(state.integrations.map(i=>card(i.host,quota(i),btn('管理','go','integrations'))));
function renderOverview(){
 const last=state.handoffs[0],n=state.integrations.filter(x=>x.status==='connected').length;
 return page('PERSONAL CONTINUITY STUDIO','继续手边的创作',getActiveProject().name+' · '+n+'/2 已接入',
 (n<2?'<div class="banner">连接项目后可自动更新额度和接收模型反馈。'+btn('前往接入管理','go','integrations','btn-primary')+'</div>':'')+
 grid([card('上次停在这里',last?'<strong>'+esc(last.goal)+'</strong>'+small(last.next):small('还没有交接。在当前 Harness 中说「用 Studio 交接」。'),btn('进入项目','go','projects')),
 card('最近的经验',state.events.slice(0,3).map(e=>small(e.model+' · '+e.dimension+' · '+e.value)).join('')||small('收到明确反馈后显示。'),btn('查看画像','go','models'))])+quotas());
}
function renderProjects(){
 const h=state.handoffs[version];
 return page('PROJECT CONTINUITY',getActiveProject().name,state.root,card('工程交接',
 '<div class="row">'+state.handoffs.map((x,i)=>btn('版本 '+(x.version??state.handoffs.length-i),'version',i,i===version?'btn-soft':'btn-sm')).join('')+'</div>'+
 (h?Object.entries({目标:h.goal,架构:h.architecture,理由:h.reason,阶段:h.phase,规划:h.plan,任务:h.task,已完成:h.done,待定:h.open,下一步:h.next}).map(([k,v])=>'<p><b>'+k+'</b>　'+esc(v)+'</p>').join(''):small('还没有可接续的版本。'))+
 '<p>【/NOEMATIC-STUDIO】接续</p>')+state.notes.map(n=>card(n.title,small(n.body))).join(''));
}
function renderModels(){
 const rows=state.events.filter(e=>!filter||state.domains[filter].includes(e.dimension));
 const groups=new Map();
 for(const e of rows){
 const key=e.model+' · '+e.dimension;
 if(!groups.has(key))groups.set(key,[]);
 groups.get(key).push(e);
 }
 const head='<div class="row">'+['',...Object.keys(state.domains)].map(k=>btn(k||'全部领域','filter',k,filter===k?'btn-primary':'btn-sm')).join('')+'</div>';
 const cards=[...groups].map(([key,list])=>{
 const scores=list.filter(x=>typeof x.value==='number'),avg=scores.length?scores.reduce((s,x)=>s+x.value,0)/scores.length:null;
 const details=list.map(e=>'<div style="margin-top:14px">'+small(e.host+' · '+e.source+(e.turn?' · 对第 '+e.turn+' 轮':'')+' · '+time(e.at))+'<div class="row"><b>'+esc(e.value)+'</b>'+btn('改分','edit',e.id)+btn('撤销','revoke',e.id)+'</div></div>').join('');
 return card(key,'<div class="row"><strong>个人 '+(avg===null?'—':avg.toFixed(1))+'</strong><span class="tag">公开参考 —</span></div>'+(avg===null?'':bar(avg*10))+small(scores.length+' 条评分'+(scores.length<3?' · 样本少':'')+' · '+list.filter(e=>e.value==='正向').length+' 正向 · '+list.filter(e=>e.value==='负向').length+' 负向')+ (list.some(x=>x.turn)?'<p>'+list.filter(x=>x.turn).map(x=>esc(x.value)).join(' · ')+'</p>':'')+'<details><summary>查看证据与修正</summary>'+details+'</details>');
 });
 return page('MODEL EXPERIENCE','模型经验','同一模型和维度的明确评分按十分制取平均。方向性反馈单列，公开参考缺失时留空。',head+
 (cards.length?grid(cards):card('等待经验',small('在接入管理开启结构化反馈。需要宿主调用 studio_capture，未读取对话历史。')))+
 state.feedback.map(f=>card(state.models[f.index].name,small(f.task==='frontend'?'历史前端评分 '+f.stars+' / 5':'历史修复记录 · 缺陷 '+f.defects))).join(''));
}
function renderUsage(){return page('USAGE','用量与额度','窗口百分比来自官方接口。Token 记录不换算订阅余额，未知的 API 预算不推算。',quotas()+card('已记录用量',state.usage.map(x=>small(x.host+' · '+x.label+' · '+x.tokens+' Token · '+time(x.at))).join('')||small('暂无已导入或结算的记录。')))}
function renderIntegrations(){
 return page('INTEGRATIONS','接入管理','仅当前项目 · '+state.root,grid(state.integrations.map(i=>{
 const {host,status,installed,linked}=i;
 const ok=status==='connected';
 return card(host,'<div class="row"><span class="tag accent">'+(installed?'已发现 CLI':'未发现 CLI')+'</span><span class="tag">'+({ready:'待接入',connected:'已写入配置',changed:'配置变动',conflict:'已有配置，已保留'})[status]+'</span></div><p>'+ (host==='AGY'?'/noematic-studio':'$noematic-studio')+'</p>'+small('Skill + MCP · '+(i.feedback?'已允许结构化经验':'不采集评价'))+'<br>'+quota(i)+'<br>'+
 (ok&&host==='AGY'?'<div class="row">'+btn(i.implicit?'关闭对话采集':'开启对话采集','hook',i.implicit?'off':'on')+small(i.implicit?(i.seen?'已收到对话事件':'等待会话事件'):'默认关闭')+'</div><br>':'')+
 (ok?btn('解除连接','off',host,'btn-danger'):installed&&status==='ready'?btn('配置权限并连接','on',host,'btn-primary'):small('请核对本机路径与已有配置，Studio 不会覆盖。')));
 })) + card('接入后',small('请在受信项目中重开 Harness，检查 studio 工具是否加载。AGY 与 Codex 共用项目技能。已连接时每五分钟更新额度。解除后保留既有记录。')));
}
function renderExtensions(){return page('EXTENSIONS','扩展','可选组件尚未启用。',grid(['上下文提醒','图片守卫'].map(t=>card(t,small('未安装')))))}
function renderSettings(){return page('PREFERENCES','设置','仅影响当前项目。',card('自动采集',small('暂停阻止新评价写入，仍可查看旧记录或更新额度。恢复后不补读历史。'),btn(state.paused?'恢复采集':'暂停采集','pause')))}

function dialog(title,body,action,value){
 modal.innerHTML='<div class="modal-backdrop"><div role="dialog" aria-modal="true" class="modal-card stack"><h2>'+esc(title)+'</h2>'+body+'<div class="row">'+btn('取消','close')+btn('确认','confirm-'+action,value,'btn-primary')+'</div></div></div>';
 modal.querySelector('button').focus();
}
async function update(method='desktop.snapshot',data={}){
 if(busy)return;busy=true;
 const check=method==='desktop.snapshot';
 try{
 if(!check)showToast('正在更新…');
 const r=await invoke('snapshot',{method,data});
 if(r.error)throw Error(r.error);
 Object.assign(state,r.snapshot,{collectionPaused:r.snapshot.paused});
 modal.innerHTML='';render();
 if(!check)showToast('已更新');
 if(r.check){
 let ok=true;
 for(const nav of ['overview','integrations','models','usage','settings','projects','extensions']){
  state.nav=nav;render();ok=ok&&!!document.querySelector('.content .card, .content .page-title');
 }
 await invoke('checked',{ok,note:'S2 hub pages'});return false;
 }
 return true;
 }catch(e){showToast('操作未完成 · '+String(e.message||'请检查接入'));if(!state.root)document.getElementById('app').textContent='请检查项目绑定和私有库路径。'}
 finally{busy=false}
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')modal.innerHTML=''});
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-action]');if(!b||busy)return;
 const {action:a,value:v,nav}=b.dataset;
 if(a==='go'||a==='nav'){state.nav=nav||v;state.mobileNavOpen=false}
 else if(a==='toggle-mobile-nav'||a==='close-mobile-nav')state.mobileNavOpen=a==='toggle-mobile-nav';
 else if(a==='close'){modal.innerHTML='';return}
 else if(a==='reset-demo')return update('hub.refresh');
 else if(a==='filter')filter=v;
 else if(a==='version')version=Number(v);
 else if(a==='pause')return update('hub.pause',{paused:!state.paused});
 else if(a==='on')return dialog('接入 '+v,small(state.root)+'<p>项目规则 AGENTS.md、.agents/skills 和 '+(v==='AGY'?'.agents/mcp_config.json':'.codex/config.toml')+'</p>'+small('接入会查询官方额度。工具可读取最新交接和最近 50 条项目笔记。配置含本机路径，请勿提交到版本库。不读取历史或保存密钥。')+'<label><input type="checkbox" id="feedback"> 允许自动记录结构化反馈、测试与已有审查</label>',a,v);
 else if(a==='off')return dialog('解除 '+v,small('移除本端托管配置。最后一端断开时卸载本次新增的共享技能，保留个人记录。'),a,v);
 else if(a==='hook')return dialog(v==='on'?'开启 AGY 对话采集':'关闭 AGY 对话采集',small(v==='on'?'在本项目创建 .agents/hooks.json。本地规则处理每轮输入，仅保留匿名关联和反馈标签，不读取历史。模型经验不自动打分。需要 AGY 信任并加载 Hook。':'移除本项目托管的 Hook 和会话关联，保留已保存的经验。'),a,v);
 else if(a==='confirm-hook')return update('hub.hook',{on:v==='on'});
 else if(a==='confirm-on'||a==='confirm-off')return update('hub.link',{host:v,on:a==='confirm-on',feedback:!!document.querySelector('#feedback:checked')});
 else if(a==='edit'||a==='revoke')return dialog(a==='edit'?'修正评分':'撤销这条经验？',a==='edit'?'<input type="number" id="score" min="0" max="10" step="0.1" placeholder="0 – 10">':small('从画像移除，重复导入不恢复。'),a,v);
 else if(a==='confirm-edit'||a==='confirm-revoke'){
 const value=a==='confirm-edit'?document.getElementById('score').valueAsNumber:null;
 if(value!==null&&!(value>=0&&value<=10))return showToast('请输入 0 到 10 之间的分数');
 return update('hub.edit',{id:v,revision:state.events.find(x=>x.id===v).revision,value});
 }
 render();
});
update().then(ok=>{if(ok&&state.integrations.some(x=>x.linked))update('hub.refresh')});
setInterval(()=>{if(!modal.childElementCount&&state.root)update('hub.refresh')},300000);
window.addEventListener('focus',()=>{if(state.root&&!modal.childElementCount)update()});