(async()=>{
  try {
    const result=await window.__TAURI__.core.invoke('core_health');
    document.getElementById('result').textContent=JSON.stringify(result,null,2);
    await window.__TAURI__.core.invoke('finish_probe');
  } catch (e) {
    document.getElementById('result').textContent=String(e);
  }
})();
