(()=>{
 const invoke=window.__TAURI__.core.invoke;
 const get=async(method,data)=>{
   const r=await invoke('snapshot',{method,data});
   if(r.error)throw new Error(r.error);
   return r;
 };
 const api=Object.freeze({snapshot:async()=>{
   const r=await get('desktop.snapshot',{});
   if(r.check&&!window.__started){
     window.__started=true;
     setTimeout(async()=>{
       let ok=false;
       try{
         const nav=id=>document.getElementById('nav-'+id).click();
         const has=t=>document.body.textContent.includes(t);
         ok=r.snapshot.handoffs.length>0&&has(r.snapshot.handoffs[0].architecture);
         nav('notes');ok=ok&&r.snapshot.notes.every(n=>has(n.title));
         if(r.exercise && !r.snapshot.notes.length) {
           const hit=t=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===t).click();
           const code=crypto.randomUUID().split('-')[0];
           hit('新建笔记');
           document.querySelector('#modal-dialog input').value='离线索引联调';
           document.querySelector('#modal-dialog textarea').value='索引采用双字切分。本次联调连接码 '+code;
           hit('创建笔记');
           for(let i=0;i<160&&!has(code);i++)await new Promise(resolve=>setTimeout(resolve,100));
           ok=ok&&has(code);
         }
         nav('models');ok=ok&&r.snapshot.models.every(m=>has(m.name));
         const hit=t=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===t).click();
         const done=async()=>{for(let i=0;i<110&&!document.getElementById('modal-backdrop').hidden;i++)await new Promise(resolve=>setTimeout(resolve,100));};
         if(r.exercise&&!r.snapshot.feedback.length){
           hit('记录项目反馈');hit('4 星');hit('提交反馈');await done();
           const rated=(await get('desktop.snapshot',{})).snapshot;
           ok=ok&&rated.feedback.length===1&&rated.comparisons.frontend[0].personal.stars===4;
           hit('撤销');hit('确认撤销');await done();
           ok=ok&&!(await get('desktop.snapshot',{})).snapshot.feedback.length;
         }
         nav('usage');ok=ok&&document.querySelectorAll('svg').length>0;
         nav('requests');ok=ok&&r.snapshot.requests.every(q=>has(q.task));
         if(r.exercise&&r.snapshot.requests.length===1&&r.snapshot.requests[0].status==='pending'&&r.snapshot.requests[0].task==='测试拒绝，不运行'){
           hit('拒绝');hit('确认拒绝请求');await done();
           ok=ok&&(await get('desktop.snapshot',{})).snapshot.requests[0].status==='rejected';
         }
         ok=ok&&document.getElementById('global-error').hidden;
       }catch{ok=false}
       await invoke('checked',{ok,note:'project, notes, feedback, usage, consent'});
     },250);
   }
   return r.snapshot;
 },act:async(method,data)=>(await get(method,data)).snapshot});
 Object.defineProperty(window,'studio',{value:api});
})();