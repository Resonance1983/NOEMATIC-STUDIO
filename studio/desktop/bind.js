// Live data mapping for the existing Gemini project view, no HTML from model output.
function mapped(h,from,to) {
  const label='交接 v'+h.version;
  return {
    label,timestamp:new Date(h.at).toLocaleString('zh-CN'),from,to,fromKey:from.toLowerCase(),toKey:to.toLowerCase(),
    l1Decisions:[{title:h.architecture,rationale:h.reason},{title:h.goal,rationale:h.plan},{title:h.open,rationale:h.pause}],
    l2Phases:[{id:'P1',name:'已完成',status:'已完成',dep:'—',acceptance:h.done},
      {id:'P2',name:h.phase,status:'待确认',dep:h.pause,acceptance:h.task},
      {id:'P3',name:'后续',status:'待开始',dep:h.open,acceptance:h.next}],
    l3Current:{focus:h.task,doneRecently:[h.done],undecided:[h.open,h.pause]},
    summaryText:[label,h.goal,h.architecture,h.reason,h.phase,h.plan,h.done,h.task,h.open,h.pause,h.next,
      '文件变动：'+(h.changed.join('、')||'未发现'),'恢复不授予权限'].join('\n')
  };
}
const invoke=window.__TAURI__.core.invoke;
let loading=false;
async function refresh(){
  if(loading)return;
  loading=true;
  try{
    const data=await invoke('snapshot');
    PROJECT_VERSIONS.v3=mapped(data.latest,'Codex','AGY');
    PROJECT_VERSIONS.v2=mapped(data.previous,'AGY','Codex');
    if(!['tokens','project'].includes(state.view))state.view='project';
    liveRows=data.rows;
    state.simulateFileChanges=false;
    const receipt=data.status;
    const note='AGY → Codex · '+(receipt.status==='delivered'?'已交付':receipt.status)+' · '+(receipt.spent??'未知')+' Tokens · '+(receipt.accepted?'已验收':'未验收');
    document.querySelector('.topbar-context').textContent=note;
    renderAll();
    if(data.check){
      const main=document.getElementById('main-content');
      const has=t=>main.textContent.includes(t);
      const click=t=>Array.from(main.querySelectorAll('button')).find(b=>b.textContent.includes(t)).click();
      click("L1 架构"); let ok=has(data.latest.architecture)&&has(data.latest.open)&&receipt.status==='delivered'&&!receipt.accepted&&receipt.spent>0;
      click('上一版');ok=ok&&has(data.previous.architecture)&&has(data.previous.reason);
      click('最新');click('L2 阶段');ok=ok&&has(data.latest.done);
      click('L3 当前');ok=ok&&has(data.latest.task);
      click('查看只读摘要全文');
      ok=ok&&document.getElementById('modal-panel').textContent.includes(data.latest.next);
      closeModal();
      document.querySelectorAll('#main-nav button')[1].click();
      click('本项目周期');
      const match=host=>main.querySelector('.figure-num').textContent===formatInt(data.rows.filter(x=>!host||x.host===host).reduce((v,x)=>v+x.tokens,0));
      ok=ok&&match();click('仅 AGY');ok=ok&&match('AGY');click('仅 Codex');ok=ok&&match('Codex');
      await invoke('checked',{ok,note:'versions, layers, receipt, summary, both token filters'});
    }
  }catch(e){

    document.getElementById('main-content').textContent='本机交接读取失败，请检查测试目录。';
    await invoke('checked',{ok:false,note:'read or render failed'});
  }finally{loading=false}
}
window.addEventListener('focus',()=>{if(document.getElementById('modal-backdrop').hidden)refresh()});
refresh();