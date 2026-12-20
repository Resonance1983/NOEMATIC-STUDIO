use std::{path::PathBuf,process::Command,os::windows::process::CommandExt};
use serde_json::Value;
fn base()->PathBuf{std::env::current_exe().unwrap().parent().unwrap().to_path_buf()}
fn exercise()->bool{
    probe() && std::env::args().any(|x|x=="--exercise-demo") &&
    std::env::var_os("STUDIO_PROJECT").is_none() && std::env::var_os("STUDIO_HOME").is_none()
}
fn probe()->bool{std::env::args().any(|x|x=="--check")}
#[tauri::command]
async fn snapshot(method:String,data:Value)->Result<Value,String>{
    tauri::async_runtime::spawn_blocking(move || {
        let root=base();
        use std::io::Write;
        use std::process::Stdio;
        if probe() && method!="desktop.snapshot" && !(exercise() && (method=="note.save" && data["id"]=="" && data["title"]=="离线索引联调" || method=="feedback.record" || method=="feedback.revoke" || method=="approval.decide" && data["decision"]=="reject")) {return Err("CHECK_READ_ONLY".to_string());}
        let input=serde_json::to_vec(&serde_json::json!({"method":method,"data":data})).unwrap();
        if input.len()>32768 {return Err("LIMIT".to_string());}
        let mut cmd=Command::new(root.join("node.exe"));
        cmd
          .arg(root.join("studio/desktop/service.mjs"))
          .current_dir(&root).env_clear()
          .env("SystemRoot",std::env::var_os("SystemRoot").unwrap_or_default())
          .env("ProgramFiles",std::env::var_os("ProgramFiles").unwrap_or_default())
                    .creation_flags(0x08000000).stdin(Stdio::piped()).stdout(Stdio::piped());
        for k in ["STUDIO_PROJECT","STUDIO_HOME"]{
            if let Some(val)=std::env::var_os(k){cmd.env(k,val);}
        }
        let mut child=cmd.spawn().map_err(|_|"CORE_UNAVAILABLE".to_string())?;
        child.stdin.take().unwrap().write_all(&input).map_err(|_|"IPC_FAILED".to_string())?;
        let p=child.wait_with_output().map_err(|_|"READ_FAILED".to_string())?;
        if !p.status.success(){return Err("READ_FAILED".to_string())}
        let mut data:Value=serde_json::from_slice(&p.stdout).map_err(|_|"BAD_DATA".to_string())?;
        data["check"]=Value::Bool(probe());data["exercise"]=Value::Bool(exercise());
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