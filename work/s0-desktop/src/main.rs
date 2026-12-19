use std::{path::PathBuf, process::Command};

fn directory() -> PathBuf {
    std::env::current_exe().expect("application path")
        .parent().expect("application directory").to_path_buf()
}

#[tauri::command]
fn core_health() -> Result<serde_json::Value, String> {
    let root = directory();
    let output = Command::new(root.join("node.exe"))
        .arg(root.join("core-probe.mjs"))
        .current_dir(&root)
        .env_clear()
        .env("SystemRoot", std::env::var_os("SystemRoot").unwrap_or_default())
        .output().map_err(|e| e.to_string())?;
    if !output.status.success() { return Err("node probe failed".into()); }
    let json = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    if std::env::args().any(|a| a == "--probe-and-close") {
        std::fs::write(root.join("probe-result.json"), &output.stdout).map_err(|e| e.to_string())?;
    }
    Ok(json)
}

#[tauri::command]
fn finish_probe(app: tauri::AppHandle) {
    if std::env::args().any(|a| a == "--probe-and-close") {
        app.exit(0);
    }
}

fn main() {
    if std::env::args().any(|a| a == "--core-only") {
        println!("{}", core_health().expect("core probe"));
        return;
    }
    tauri::Builder::default()
      .setup(|app| {
          let data_directory = directory().join("webview-data");
          std::fs::create_dir_all(&data_directory)?;
          tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
              .title("Studio Core S0 technical probe")
              .inner_size(640.0, 260.0)
              .data_directory(data_directory)
              .build().map_err(|e| format!("window/WebView2 initialization: {e}"))?;
          eprintln!("WINDOW_CREATED");
          let pixels = [0x36u8,0x70,0x9a,0xff].repeat(16*16);
          let icon = tauri::image::Image::new_owned(pixels,16,16);
          tauri::tray::TrayIconBuilder::with_id("s0-probe").icon(icon).tooltip("Studio S0 technical probe").build(app)
              .map_err(|e| format!("tray initialization: {e}"))?;
          eprintln!("TRAY_CREATED");
          Ok(())
      })
      .invoke_handler(tauri::generate_handler![core_health,finish_probe])
      .run(tauri::generate_context!())
      .expect("desktop technical probe");
}
