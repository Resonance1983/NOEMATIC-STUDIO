use std::{path::PathBuf,process::Command,os::windows::process::CommandExt};
use serde_json::Value;
fn base()->PathBuf{std::env::current_exe().unwrap().parent().unwrap().to_path_buf()}
fn probe()->bool{std::env::args().any(|x|x=="--check")}
#[tauri::command]
async fn snapshot()->Result<Value,String>{
    tauri::async_runtime::spawn_blocking(|| {
        let root=base();
        let p=Command::new(root.join("node.exe"))
          .arg(root.join("studio/desktop/read.mjs"))
          .current_dir(&root).env_clear()
          .env("SystemRoot",std::env::var_os("SystemRoot").unwrap_or_default())
          .env("ProgramFiles",std::env::var_os("ProgramFiles").unwrap_or_default())
          .creation_flags(0x08000000).output().map_err(|_|"CORE_UNAVAILABLE".to_string())?;
        if !p.status.success(){return Err("READ_FAILED".to_string())}
        let mut data:Value=serde_json::from_slice(&p.stdout).map_err(|_|"BAD_DATA".to_string())?;
        data["check"]=Value::Bool(probe());
        Ok(data)
    }).await.map_err(|_|"IPC_FAILED".to_string())?
}
#[tauri::command]
fn checked(app:tauri::AppHandle, ok:bool,note:String){
    if probe(){eprintln!("WEBVIEW_CHECK={ok} {note}");app.exit(if ok {0} else {2});}
}
fn main(){
 tauri::Builder::default().setup(|app|{
   tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::App("index.html".into()))
     .inner_size(1240.,820.).title("NOEMATIC-STUDIO · S2").visible(!probe())
     .data_directory(base().join("webview-data")).build()?;
   Ok(())
 }).invoke_handler(tauri::generate_handler![snapshot,checked])
 .run(tauri::generate_context!()).expect("desktop");
}