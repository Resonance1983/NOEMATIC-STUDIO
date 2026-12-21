#![windows_subsystem = "windows"]

use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    env, fs,
    ffi::c_void,
    io::{BufRead, BufReader, Read, Write},
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf, Prefix, Component},
    process::{Child, Command, Stdio},
    ptr,
    sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    AppHandle, Emitter, Manager, PhysicalPosition, State, Theme, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const MAX_FRAME: usize = 512 * 1024;
const CREATE_NO_WINDOW: u32 = 0x08000000;
type Handle = *mut c_void;

#[repr(C)]
#[derive(Default)]
struct BasicLimitInformation {
    per_process_user_time_limit: i64,
    per_job_user_time_limit: i64,
    limit_flags: u32,
    minimum_working_set_size: usize,
    maximum_working_set_size: usize,
    active_process_limit: u32,
    affinity: usize,
    priority_class: u32,
    scheduling_class: u32,
}
#[repr(C)]
#[derive(Default)]
struct IoCounters {
    read_operations: u64,
    write_operations: u64,
    other_operations: u64,
    read_bytes: u64,
    write_bytes: u64,
    other_bytes: u64,
}
#[repr(C)]
#[derive(Default)]
struct ExtendedLimitInformation {
    basic: BasicLimitInformation,
    io: IoCounters,
    process_memory_limit: usize,
    job_memory_limit: usize,
    peak_process_memory_used: usize,
    peak_job_memory_used: usize,
}
#[repr(C)]
#[derive(Default)]
struct Rect { left: i32, top: i32, right: i32, bottom: i32 }

#[link(name = "kernel32")]
extern "system" {
    fn CreateJobObjectW(attributes: Handle, name: *const u16) -> Handle;
    fn SetInformationJobObject(job: Handle, class: i32, info: Handle, length: u32) -> i32;
    fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
    fn CreateMutexW(attrs: Handle, initial_owner: i32, name: *const u16) -> Handle;
    fn GetLastError() -> u32;
    fn CreateEventW(attrs: Handle, manual_reset: i32, initial_state: i32, name: *const u16) -> Handle;
    fn OpenEventW(desired_access: u32, inherit: i32, name: *const u16) -> Handle;
    fn SetEvent(handle: Handle) -> i32;
    fn WaitForSingleObject(handle: Handle, millis: u32) -> u32;
    fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
    fn GlobalLock(memory: Handle) -> Handle;
    fn GlobalUnlock(memory: Handle) -> i32;
    fn GlobalFree(memory: Handle) -> Handle;
}
#[link(name = "user32")]
extern "system" {
    fn OpenClipboard(owner: Handle) -> i32;
    fn EmptyClipboard() -> i32;
    fn SetClipboardData(format: u32, memory: Handle) -> Handle;
    fn CloseClipboard() -> i32;
    fn SystemParametersInfoW(action: u32, param: u32, data: Handle, flags: u32) -> i32;
}
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: Handle, attribute: u32, value: *const c_void, size: u32) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn RegGetValueW(
        hkey: isize,
        sub_key: *const u16,
        value: *const u16,
        flags: u32,
        pdw_type: *mut u32,
        pv_data: *mut c_void,
        pcb_data: *mut u32,
    ) -> i32;
}

fn windows_prefers_dark() -> bool {
    let sub_key: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\0".encode_utf16().collect();
    let value: Vec<u16> = "AppsUseLightTheme\0".encode_utf16().collect();
    let mut dword_val: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            0x80000001u32 as i32 as isize, // HKEY_CURRENT_USER is sign-extended on Win64.
            sub_key.as_ptr(),
            value.as_ptr(),
            0x00000010,
            ptr::null_mut(),
            (&mut dword_val as *mut u32).cast(),
            &mut size,
        )
    };
    status != 0 || dword_val == 0
}

fn apply_window_theme(win: &WebviewWindow, dark: bool) {
    let _ = win.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
    let bg = if dark { Color(15, 18, 24, 255) } else { Color(249, 250, 252, 255) };
    let _ = win.set_background_color(Some(bg));
    if let Ok(hwnd) = win.hwnd() {
        let raw = hwnd.0 as Handle;
        let dark_flag: i32 = if dark { 1 } else { 0 };
        // COLORREF uses 0x00BBGGRR layout:
        // Obsidian: #0f1218 caption, #1e242d border, #f3f5f8 text
        // Frost:    #f9fafc caption, #dadfe5 border, #0f172a text
        let caption: u32 = if dark { 0x0018120F } else { 0x00FCFAF9 };
        let border: u32 = if dark { 0x002D241E } else { 0x00E5DFDA };
        let text: u32 = if dark { 0x00F8F5F3 } else { 0x002A170F };
        unsafe {
            let _ = DwmSetWindowAttribute(raw, 20, (&dark_flag as *const i32).cast(), 4);
            let _ = DwmSetWindowAttribute(raw, 19, (&dark_flag as *const i32).cast(), 4);
            let _ = DwmSetWindowAttribute(raw, 35, (&caption as *const u32).cast(), 4);
            let _ = DwmSetWindowAttribute(raw, 34, (&border as *const u32).cast(), 4);
            let _ = DwmSetWindowAttribute(raw, 36, (&text as *const u32).cast(), 4);
        }
    }
}

// Store the owned, non-inheritable kernel handle as an integer so the bridge is Send.
struct Job(usize);
impl Job {
    fn new() -> Result<Self, String> {
        unsafe {
            let handle = CreateJobObjectW(ptr::null_mut(), ptr::null());
            if handle.is_null() { return Err("JOB_CREATE_FAILED".into()); }
            let job = Self(handle as usize);
            let mut limits = ExtendedLimitInformation::default();
            limits.basic.limit_flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if SetInformationJobObject(handle, 9, (&mut limits as *mut ExtendedLimitInformation).cast(), std::mem::size_of_val(&limits) as u32) == 0 {
                return Err("JOB_CONFIG_FAILED".into());
            }
            Ok(job)
        }
    }
    fn attach(&self, child: &Child) -> Result<(), String> {
        if unsafe { AssignProcessToJobObject(self.0 as Handle, child.as_raw_handle()) } == 0 {
            return Err("JOB_ASSIGN_FAILED".into());
        }
        Ok(())
    }
}
impl Drop for Job {
    fn drop(&mut self) { unsafe { CloseHandle(self.0 as Handle); } }
}

fn node_path(base: &Path) -> PathBuf {
    if let Some(node) = env::var_os("STUDIO_NODE") { return node.into(); }
    let beside = base.join("node.exe");
    if beside.is_file() { beside } else { "node.exe".into() }
}
fn daemon_path(base: &Path) -> Result<PathBuf, String> {
    if let Some(daemon) = env::var_os("STUDIO_V4_DAEMON") {
        let path = PathBuf::from(daemon);
        return path.is_file().then_some(path).ok_or_else(|| "DAEMON_NOT_FOUND".into());
    }
    // Handles packaged sibling layouts and Cargo's target/debug or target/release layout.
    for root in base.ancestors().chain(Path::new(env!("CARGO_MANIFEST_DIR")).ancestors()) {
        for relative in ["v4/daemon.mjs", "studio/v4/daemon.mjs", "../../v4/daemon.mjs"] {
            let candidate = root.join(relative);
            if candidate.is_file() { return Ok(candidate); }
        }
    }
    Err("DAEMON_NOT_FOUND".into())
}
fn home_dir() -> Result<PathBuf, String> {
    if let Some(home) = env::var_os("STUDIO_V4_HOME") { return Ok(home.into()); }
    env::var_os("LOCALAPPDATA").or_else(|| env::var_os("USERPROFILE"))
        .map(|home| PathBuf::from(home).join("NoematicStudio"))
        .ok_or_else(|| "HOME_NOT_FOUND".into())
}

struct KernelHandle(usize);
impl Drop for KernelHandle {
    fn drop(&mut self) { unsafe { CloseHandle(self.0 as Handle); } }
}
struct InstanceGuard {
    _mutex: KernelHandle,
    wake: Arc<KernelHandle>,
    stop: Arc<AtomicBool>,
    listener: Mutex<Option<thread::JoinHandle<()>>>,
}
impl InstanceGuard {
    // None means a primary instance already exists for this home.
    fn acquire(home: &Path) -> Result<Option<Self>, String> {
        let home = home.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
        let suffix = home.trim_end_matches('\\').bytes().fold(0xcbf29ce484222325u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
        });
        let mutex_name: Vec<u16> = format!("Local\\NoematicStudioV4Mutex_{suffix:016x}\0").encode_utf16().collect();
        let wake_name: Vec<u16> = format!("Local\\NoematicStudioV4Wake_{suffix:016x}\0").encode_utf16().collect();
        unsafe {
            let handle = CreateMutexW(ptr::null_mut(), 0, mutex_name.as_ptr());
            let already_exists = GetLastError() == 183; // ERROR_ALREADY_EXISTS
            if handle.is_null() { return Err("INSTANCE_MUTEX_FAILED".into()); }
            let mutex = KernelHandle(handle as usize);
            if already_exists {
                // The primary may still be between CreateMutexW and CreateEventW.
                for _ in 0..50 {
                    let event = OpenEventW(0x0002, 0, wake_name.as_ptr()); // EVENT_MODIFY_STATE
                    if !event.is_null() {
                        SetEvent(event);
                        CloseHandle(event);
                        break;
                    }
                    thread::sleep(Duration::from_millis(10));
                }
                return Ok(None);
            }
            let event = CreateEventW(ptr::null_mut(), 0, 0, wake_name.as_ptr());
            if event.is_null() { return Err("INSTANCE_EVENT_FAILED".into()); }
            Ok(Some(Self { _mutex: mutex, wake: Arc::new(KernelHandle(event as usize)),
                stop: Arc::new(AtomicBool::new(false)), listener: Mutex::new(None) }))
        }
    }
    fn listen(&self, app: AppHandle) {
        let wake = self.wake.clone();
        let stop = self.stop.clone();
        let listener = thread::spawn(move || {
            while unsafe { WaitForSingleObject(wake.0 as Handle, 0xffffffff) } == 0 {
                if stop.load(Ordering::Acquire) { break; }
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let state = handle.state::<AppState>();
                    let _ = perform_window_action(&handle, &state, "open_main");
                    let _ = handle.emit("studio:wakeup", ());
                });
            }
        });
        *self.listener.lock().expect("wake listener lock") = Some(listener);
    }
    fn stop(&self) {
        self.stop.store(true, Ordering::Release);
        unsafe { SetEvent(self.wake.0 as Handle); }
        if let Ok(mut listener) = self.listener.lock() {
            if let Some(listener) = listener.take() { let _ = listener.join(); }
        }
    }
}
impl Drop for InstanceGuard {
    fn drop(&mut self) { self.stop(); }
}

type ReplySender = mpsc::Sender<Result<Value, String>>;
struct DaemonBridge {
    child: Child,
    job: Option<Job>,
    requests: Option<mpsc::Sender<(Vec<u8>, ReplySender)>>,
    next_id: u128,
    // Keep recent diagnostics bounded without forwarding potentially sensitive stderr to the UI.
    _stderr: Arc<Mutex<VecDeque<String>>>,
    stderr_done: mpsc::Receiver<()>,
    stopped: Option<bool>,
}
impl DaemonBridge {
    fn start() -> Result<Self, String> {
        let exe = env::current_exe().map_err(|_| "EXE_PATH_FAILED")?;
        let base = exe.parent().ok_or("EXE_PATH_FAILED")?;
        let job = Job::new()?;
        let mut command = Command::new(node_path(base));
        command.arg(daemon_path(base)?).creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(home) = env::var_os("STUDIO_V4_HOME") { command.arg(home); }
        let mut child = command.spawn().map_err(|_| "DAEMON_START_FAILED")?;
        if let Err(error) = job.attach(&child) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        let mut stdin = child.stdin.take().expect("piped stdin");
        let mut stdout = BufReader::new(child.stdout.take().expect("piped stdout"));
        let stderr = child.stderr.take().expect("piped stderr");
        let ring = Arc::new(Mutex::new(VecDeque::with_capacity(32)));
        let buffer = ring.clone();
        let (stderr_tx, stderr_done) = mpsc::channel();
        thread::spawn(move || {
            let mut line = Vec::new();
            // Truncate individual lines too, while always consuming through newline.
            for byte in BufReader::new(stderr).bytes().map_while(Result::ok) {
                if byte == b'\n' {
                    if let Ok(mut lines) = buffer.lock() {
                        if lines.len() == 32 { lines.pop_front(); }
                        lines.push_back(String::from_utf8_lossy(&line).into_owned());
                    }
                    line.clear();
                } else if line.len() < 4096 { line.push(byte); }
            }
            if !line.is_empty() {
                if let Ok(mut lines) = buffer.lock() {
                    if lines.len() == 32 { lines.pop_front(); }
                    lines.push_back(String::from_utf8_lossy(&line).into_owned());
                }
            }
            let _ = stderr_tx.send(());
        });
        let (tx, rx) = mpsc::channel::<(Vec<u8>, ReplySender)>();
        // Blocking pipes live on a worker so the bridge can enforce RPC and exit deadlines.
        thread::spawn(move || {
            for (frame, reply) in rx {
                let result = (|| {
                    stdin.write_all(&frame).and_then(|_| stdin.flush()).map_err(|_| "IPC_WRITE_FAILED")?;
                    let mut line = Vec::new();
                    stdout.by_ref().take((MAX_FRAME + 2) as u64).read_until(b'\n', &mut line).map_err(|_| "IPC_READ_FAILED")?;
                    if line.last() != Some(&b'\n') || line.len() > MAX_FRAME + 1 { return Err("IPC_INVALID_FRAME".into()); }
                    serde_json::from_slice(&line).map_err(|_| "IPC_INVALID_JSON".into())
                })();
                let failed = result.is_err();
                let _ = reply.send(result);
                if failed { break; }
            }
        });
        let mut bridge = Self { child, job: Some(job), requests: Some(tx),
            next_id: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos(),
            _stderr: ring, stderr_done, stopped: None };
        match bridge.request("health", json!({}), Duration::from_secs(5)) {
            Ok(health) if health["healthy"] == true => {}
            Ok(_) => return Err(bridge.diagnostic("DAEMON_UNHEALTHY".into())),
            Err(error) if bridge.requests.is_some() => return Err(bridge.diagnostic(error)),
            Err(error) => return Err(error),
        }
        Ok(bridge)
    }
    fn diagnostic(&self, fallback: String) -> String {
        // stderr is read on an independent pipe; allow its final line to arrive after EOF.
        let _ = self.stderr_done.recv_timeout(Duration::from_millis(200));
        const KNOWN_CODES: &[&str] = &["DAEMON_ALREADY_RUNNING", "PRIVATE_DIRECTORY_REQUIRED",
            "UNSAFE_PATH", "STORAGE_PROJECT_OVERLAP", "UNSUPPORTED_SCHEMA", "DAEMON_START_FAILED"];
        if let Ok(lines) = self._stderr.lock() {
            for line in lines.iter().rev() {
                for token in line.split(|c: char| !c.is_ascii_uppercase() && !c.is_ascii_digit() && c != '_') {
                    if KNOWN_CODES.contains(&token) { return token.to_string(); }
                }
            }
        }
        fallback
    }
    fn rpc(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let timeout = match method {
            "coldstart.run_extract" => Duration::from_secs(75),
            "arbiter.drain" if params["liveExtract"] == true => {
                // Each queued job may need both 34-second channel attempts.
                let limit = params["limit"].as_u64().unwrap_or(500).clamp(1, 500);
                Duration::from_secs(75 * limit)
            }
            "coldstart.preview_usage" | "coldstart.import_usage" | "coldstart.preview_local_snippets" => Duration::from_secs(30),
            "apis.test" | "quotas.refresh" => Duration::from_secs(25),
            _ => Duration::from_secs(15),
        };
        self.request(method, params, timeout)
    }
    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        self.next_id += 1;
        let id = format!("req-{}", self.next_id);
        let mut frame = serde_json::to_vec(&json!({"protocolVersion":1,"requestId":id,"method":method,"params":params}))
            .map_err(|_| "IPC_INVALID_JSON")?;
        if frame.len() > MAX_FRAME { return Err("MESSAGE_TOO_LARGE".into()); }
        frame.push(b'\n');
        let (tx, rx) = mpsc::channel();
        if self.requests.as_ref().ok_or("DAEMON_STOPPED")?.send((frame, tx)).is_err() {
            self.requests.take();
            let _ = self.child.kill();
            self.job.take();
            return Err(self.diagnostic("IPC_WRITE_FAILED".into()));
        }
        let response = match rx.recv_timeout(timeout) {
            Ok(Ok(value)) => value,
            other => {
                self.requests.take();
                let _ = self.child.kill();
                self.job.take();
                return Err(self.diagnostic(match other { Ok(Err(error)) => error, _ => "IPC_TIMEOUT".into() }));
            }
        };
        if response["protocolVersion"] != 1 || response["requestId"] != id {
            self.requests.take();
            let _ = self.child.kill();
            self.job.take();
            return Err("IPC_REPLY_MISMATCH".into());
        }
        if response["ok"] == true { return Ok(response["result"].clone()); }
        Err(response["error"]["code"].as_str().unwrap_or("STUDIO_ERROR").into())
    }
    fn shutdown(&mut self) -> bool {
        if let Some(clean) = self.stopped { return clean; }
        let deadline = Instant::now() + Duration::from_secs(2);
        let acknowledged = self.request("shutdown", json!({}), deadline.saturating_duration_since(Instant::now()))
            .is_ok_and(|value| value["shutdown"] == true);
        self.requests.take(); // closes stdin once the pipe worker finishes
        let clean = loop {
            match self.child.try_wait() {
                Ok(Some(status)) => break acknowledged && status.success(),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
                _ => {
                    let _ = self.child.kill();
                    break false;
                }
            }
        };
        self.job.take();
        self.stopped = Some(clean);
        clean
    }
}
impl Drop for DaemonBridge {
    fn drop(&mut self) { self.shutdown(); }
}

struct AppState { daemon: Mutex<DaemonBridge>, check: bool, home: PathBuf, instance: Option<InstanceGuard> }
impl AppState {
    fn rpc(&self, method: &str, params: Value) -> Result<Value, String> {
        let mut daemon = self.daemon.lock().map_err(|_| "IPC_LOCK_FAILED")?;
        if daemon.requests.is_none() && daemon.stopped.is_none() && !self.check {
            let _ = daemon.child.wait();
            daemon.job.take();
            *daemon = DaemonBridge::start()?;
        }
        daemon.rpc(method, params)
    }
    fn shutdown(&self) -> bool { self.daemon.lock().map(|mut daemon| daemon.shutdown()).unwrap_or(false) }
    fn try_shutdown(&self) -> bool { self.daemon.try_lock().map(|mut daemon| daemon.shutdown()).unwrap_or(false) }
}

#[tauri::command]
async fn studio_rpc(app: AppHandle, method: String, params: Option<Value>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if method == "shutdown" { return Err("USE_WINDOW_ACTION".into()); }
        if state.check && !["health", "workspace.snapshot", "project.list", "models.scores", "roles.summary", "handoff.list", "preferences.list", "guards.get", "quotas.list", "usage.list", "arbiter.status", "coldstart.batches"].contains(&method.as_str()) {
            return Err("CHECK_READ_ONLY".into());
        }
        state.rpc(&method, params.unwrap_or_else(|| json!({})))
    }).await.map_err(|_| "IPC_FAILED".to_string())?
}
#[tauri::command]
fn app_env(state: State<'_, AppState>) -> Value {
    json!({"check":state.check,"platform":"windows","version":"0.4.6","homeDir":state.home.to_string_lossy()})
}
fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(label).ok_or_else(|| "WINDOW_UNAVAILABLE".into())
}
fn position_tray(tray: &WebviewWindow) -> Result<(), String> {
    let mut area = Rect::default();
    if unsafe { SystemParametersInfoW(0x0030, 0, (&mut area as *mut Rect).cast(), 0) } == 0 {
        return Err("WORK_AREA_UNAVAILABLE".into());
    }
    let size = tray.outer_size().map_err(|_| "WINDOW_SIZE_FAILED")?;
    let x = (area.right - size.width as i32 - 8).max(area.left);
    let y = (area.bottom - size.height as i32 - 8).max(area.top);
    tray.set_position(PhysicalPosition::new(x, y)).map_err(|_| "WINDOW_POSITION_FAILED".into())
}
fn perform_window_action(app: &AppHandle, state: &AppState, action: &str) -> Result<(), String> {
    match action {
        action if !state.check && (action == "open_main" || action.starts_with("open_main:")) => {
            let nav = action.strip_prefix("open_main:");
            if nav.is_some_and(|value| !["projects", "models", "preferences", "usage", "settings", "onboarding"].contains(&value)) {
                return Err("INVALID_WINDOW_ACTION".into());
            }
            window(app, "tray")?.hide().map_err(|_| "WINDOW_HIDE_FAILED")?;
            let main = window(app, "main")?;
            main.show().map_err(|_| "WINDOW_SHOW_FAILED")?;
            main.unminimize().map_err(|_| "WINDOW_SHOW_FAILED")?;
            main.set_focus().map_err(|_| "WINDOW_FOCUS_FAILED")?;
            if let Some(nav) = nav { let _ = main.emit("studio:navigate", nav); }
            Ok(())
        }
        "hide_main_show_tray" if !state.check => window(app, "main")?.hide().map_err(|_| "WINDOW_HIDE_FAILED".into()),
        "toggle_tray" if !state.check => {
            let tray = window(app, "tray")?;
            if tray.is_visible().map_err(|_| "WINDOW_STATE_FAILED")? {
                tray.hide().map_err(|_| "WINDOW_HIDE_FAILED".into())
            } else {
                position_tray(&tray)?;
                tray.show().map_err(|_| "WINDOW_SHOW_FAILED")?;
                tray.set_focus().map_err(|_| "WINDOW_FOCUS_FAILED".into())
            }
        }
        "hide_tray" => window(app, "tray")?.hide().map_err(|_| "WINDOW_HIDE_FAILED".into()),
        "quit" if !state.check => {
            state.try_shutdown();
            app.exit(0);
            Ok(())
        }
        _ => Err("INVALID_WINDOW_ACTION".into()),
    }
}
#[tauri::command]
fn window_action(app: AppHandle, state: State<'_, AppState>, action: String) -> Result<(), String> {
    perform_window_action(&app, &state, &action)
}
#[tauri::command]
async fn open_project_docs(app: AppHandle, project_root: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if state.check { return Err("CHECK_READ_ONLY".into()); }
        let projects = state.rpc("project.list", json!({}))?;
        let bound = projects.as_array().is_some_and(|rows| rows.iter().any(|row| row["root_path"].as_str() == Some(&project_root)));
        if !bound { return Err("UNBOUND_PROJECT".into()); }
        let root = PathBuf::from(project_root);
        if !matches!(root.components().next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_))) || !root.is_absolute() || !root.is_dir() {
            return Err("INVALID_PROJECT_PATH".into());
        }
        let canonical = fs::canonicalize(&root).map_err(|_| "INVALID_PROJECT_PATH")?;
        let expected = format!("\\\\?\\{}", root.to_string_lossy());
        if !canonical.to_string_lossy().eq_ignore_ascii_case(&expected) { return Err("INVALID_PROJECT_PATH".into()); }
        let docs = root.join(".agents").join("agy-studio");
        let target = if docs.is_dir() { docs } else { root };
        let checked = fs::canonicalize(&target).map_err(|_| "INVALID_PROJECT_PATH")?;
        if !checked.starts_with(&canonical) || !checked.is_dir() { return Err("INVALID_PROJECT_PATH".into()); }
        let explorer = PathBuf::from(env::var_os("SystemRoot").ok_or("EXPLORER_UNAVAILABLE")?).join("explorer.exe");
        Command::new(explorer).arg(&target).spawn().map_err(|_| "EXPLORER_UNAVAILABLE")?;
        Ok(target.to_string_lossy().into_owned())
    }).await.map_err(|_| "IPC_FAILED".to_string())?
}

#[tauri::command]
fn copy_to_clipboard(window: WebviewWindow, text: String) -> Result<(), String> {
    let mut utf16: Vec<u16> = text.encode_utf16().collect();
    if utf16.len() > 8192 || utf16.contains(&0) { return Err("INVALID_CLIPBOARD_TEXT".into()); }
    utf16.push(0);
    let owner = window.hwnd().map_err(|_| "WINDOW_UNAVAILABLE")?;
    unsafe {
        let memory = GlobalAlloc(0x0002, utf16.len() * 2); // GMEM_MOVEABLE
        if memory.is_null() { return Err("CLIPBOARD_ALLOC_FAILED".into()); }
        let address = GlobalLock(memory);
        if address.is_null() { GlobalFree(memory); return Err("CLIPBOARD_ALLOC_FAILED".into()); }
        ptr::copy_nonoverlapping(utf16.as_ptr(), address.cast::<u16>(), utf16.len());
        GlobalUnlock(memory);
        if OpenClipboard(owner.0 as Handle) == 0 { GlobalFree(memory); return Err("CLIPBOARD_BUSY".into()); }
        let success = EmptyClipboard() != 0 && !SetClipboardData(13, memory).is_null(); // CF_UNICODETEXT
        CloseClipboard();
        if !success { GlobalFree(memory); return Err("CLIPBOARD_WRITE_FAILED".into()); }
        // On success Windows takes ownership of the movable memory block.
        Ok(())
    }
}
#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String) -> Result<String, String> {
    let resolved = match theme.as_str() {
        "obsidian" => "obsidian",
        "frost" => "frost",
        "system" => if windows_prefers_dark() { "obsidian" } else { "frost" },
        _ => return Err("INVALID_THEME".into()),
    };
    let dark = resolved == "obsidian";
    for label in ["main", "tray"] {
        if let Some(win) = app.get_webview_window(label) {
            apply_window_theme(&win, dark);
            if theme == "system" {
                // Keep native theme-change notifications enabled in system mode.
                let _ = win.set_theme(None);
            }
        }
    }
    let _ = app.emit("studio:theme-changed", json!({ "appearance": theme, "resolved": resolved }));
    Ok(resolved.to_string())
}
#[tauri::command]
fn report_check(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>, ok: bool, note: String) {
    if state.check && window.label() == "main" {
        eprintln!("WEBVIEW_CHECK={ok} {}", note.replace(['\r', '\n'], " "));
        let clean = state.shutdown();
        eprintln!("DAEMON_SHUTDOWN={clean}");
        app.exit(if ok && clean { 0 } else { 2 });
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let check = env::args().any(|arg| arg == "--check");
    let minimized = env::args().any(|arg| arg == "--tray");
    let home = home_dir()?;
    let instance = if check { None } else {
        match InstanceGuard::acquire(&home)? {
            Some(guard) => Some(guard),
            None => return Ok(()),
        }
    };
    if check {
        // A hard deadline also covers a stalled WebView/event loop or blocked startup.
        thread::spawn(|| {
            thread::sleep(Duration::from_secs(20));
            eprintln!("WEBVIEW_CHECK=false watchdog timeout");
            std::process::exit(2); // OS closes the owned Job Object on process exit.
        });
    }
    let mut daemon = DaemonBridge::start()?;
    if check {
        daemon.rpc("workspace.snapshot", json!({}))?;
    }
    let state = AppState { daemon: Mutex::new(daemon), check, home, instance };
    let app = tauri::Builder::default().manage(state).setup(move |app| {
        let dark = true;
        let theme = Theme::Dark;
        let background = Color(15, 18, 24, 255);
        let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html?view=main".into()))
            .title("NOEMATIC STUDIO").inner_size(1240., 820.).min_inner_size(980., 680.)
            .theme(Some(theme)).background_color(background)
            .visible(!check && !minimized).build()?;
        apply_window_theme(&main, dark);
        let main_handle = main.clone();
        main.on_window_event(move |event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = main_handle.hide();
                }
                WindowEvent::ThemeChanged(_) => {
                    let resolved = if windows_prefers_dark() { "obsidian" } else { "frost" };
                    let _ = main_handle.app_handle().emit("studio:system-theme-changed", resolved);
                }
                _ => {}
            }
        });
        // Only the hidden main webview runs the frontend check, avoiding competing reports.
        if check { return Ok(()); }
        let tray = WebviewWindowBuilder::new(app, "tray", WebviewUrl::App("index.html?view=tray".into()))
            .title("NOEMATIC STUDIO TRAY").inner_size(368., 540.).decorations(false).always_on_top(true)
            .theme(Some(theme)).background_color(background)
            .skip_taskbar(true).resizable(false).visible(false).build()?;
        apply_window_theme(&tray, dark);
        let tray_handle = tray.clone();
        tray.on_window_event(move |event| match event {
            WindowEvent::Focused(false) if !check => { let _ = tray_handle.hide(); }
            WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); let _ = tray_handle.hide(); }
            _ => {}
        });
        let open = MenuItem::with_id(app, "open_main", "打开主窗口", true, None::<&str>)?;
        let toggle = MenuItem::with_id(app, "toggle_tray", "切换托盘浮窗", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &toggle, &quit])?;
        let icon = app.default_window_icon().ok_or("TRAY_ICON_UNAVAILABLE")?.clone();
        TrayIconBuilder::with_id("studio").icon(icon).menu(&menu).show_menu_on_left_click(false)
            .on_menu_event(|app, event| {
                let _ = perform_window_action(app, &app.state::<AppState>(), event.id().as_ref());
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                    let app = tray.app_handle();
                    let _ = perform_window_action(app, &app.state::<AppState>(), "toggle_tray");
                }
            }).build(app)?;
        if let Some(instance) = &app.state::<AppState>().instance {
            instance.listen(app.handle().clone());
        }
        Ok(())
    }).invoke_handler(tauri::generate_handler![studio_rpc, app_env, window_action, open_project_docs, copy_to_clipboard, set_window_theme, report_check])
        .build(tauri::generate_context!())?;
    app.run(|app, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app.state::<AppState>();
            if let Some(instance) = &state.instance { instance.stop(); }
            state.try_shutdown();
        }
    });
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("STUDIO_START_FAILED: {error}");
        std::process::exit(2);
    }
}
