// VersePC Tauri 后端入口
// 职责：模块声明、窗口控制命令、路径获取命令、命令注册

mod api;
mod ai;
pub(crate) mod bridge;
mod auth;
mod avatar;
mod commands_paths;
mod crash_analyzer;
mod dialog;
mod download;
mod easytier;
mod enderlink_online;
mod favicon;
mod filesystem;
mod horizon;
mod install;
mod java;
pub(crate) mod launch;
mod modloaders;
mod modpack;
mod mods;
mod nbt;
mod network;
pub(crate) mod platform;
mod plugin_exec;
mod plugin_policy;
mod plugins;
mod private_server;
#[cfg(target_os = "windows")]
mod promote;
#[cfg(not(target_os = "windows"))]
mod promote {
    /// 非 Windows 平台没有 UAC 提权流程
    pub fn try_run_promote_process() -> bool {
        false
    }
    /// 非 Windows 平台不支持系统级内存优化
    pub fn run_memory_optimize() -> Result<(), String> {
        Err("内存优化仅支持 Windows".to_string())
    }
}
mod redstone_online;
mod resource;
mod saves;
pub mod server_host;
pub mod server_host_daemon;
mod storage;
mod transfer;
mod system;
#[cfg(test)]
mod test_support;
mod tts;
mod updater;
mod utils;
mod versions;
mod wallpaper_engine;
#[allow(dead_code)]
mod web_panel;
mod scene_renderer;

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use tauri::{Emitter, Manager, PhysicalPosition, Position};

/// 窗口缩放防抖计数：每次 Resized 递增，只有延迟结束时仍是最后一次才写盘
static WINDOW_RESIZE_GEN: AtomicU64 = AtomicU64::new(0);
/// 关闭流程已开始：关闭动画会移动窗口并使其退出最大化，此时不能再覆盖已保存的最终状态
static WINDOW_CLOSING: AtomicBool = AtomicBool::new(false);

// ============== Windows 内存压缩：EmptyWorkingSet ==============
// 调用 Windows psapi.dll 的 EmptyWorkingSet，将进程不活跃的内存页交换出物理内存
// 这就是"最小化后内存数字大幅下降"的核心手段
#[cfg(target_os = "windows")]
fn trim_working_set() {
    use std::ffi::c_void;
    #[link(name = "psapi")]
    unsafe extern "system" {
        fn EmptyWorkingSet(hProcess: *mut c_void) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
    }
    unsafe {
        let handle = GetCurrentProcess();
        if !handle.is_null() {
            EmptyWorkingSet(handle);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_working_set() {
    // 非 Windows 平台不做处理
}

/// 压缩整个进程树的工作集（本进程 + 所有 WebView2 子进程）。
/// 说明：250MB 内存里绝大部分来自 WebView2 的渲染/GPU 子进程，
/// 只压缩主进程意义不大；这里枚举子进程逐个压缩，任务管理器里的数字才会真正降下来。
#[cfg(target_os = "windows")]
fn trim_working_set_tree() {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::mem;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct PROCESSENTRY32W {
        dwSize: u32,
        cntUsage: u32,
        th32ProcessID: u32,
        th32DefaultHeapID: usize,
        th32ModuleID: u32,
        cntThreads: u32,
        th32ParentProcessID: u32,
        pcPriClassBase: i32,
        dwFlags: u32,
        szExeFile: [u16; 260],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcessId() -> u32;
        fn CreateToolhelp32Snapshot(dwFlags: u32, th32ProcessID: u32) -> *mut c_void;
        fn Process32FirstW(hSnapshot: *mut c_void, lppe: *mut PROCESSENTRY32W) -> i32;
        fn Process32NextW(hSnapshot: *mut c_void, lppe: *mut PROCESSENTRY32W) -> i32;
        fn OpenProcess(dwDesiredAccess: u32, bInheritHandle: i32, dwProcessId: u32) -> *mut c_void;
        fn CloseHandle(hObject: *mut c_void) -> i32;
    }
    #[link(name = "psapi")]
    unsafe extern "system" {
        fn EmptyWorkingSet(hProcess: *mut c_void) -> i32;
    }

    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    // OpenProcess 需要这两个权限才能打开 WebView2 子进程并压缩其工作集
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_SET_QUOTA: u32 = 0x0100;

    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot.is_null() {
            return;
        }
        let mut pe = PROCESSENTRY32W {
            dwSize: mem::size_of::<PROCESSENTRY32W>() as u32,
            cntUsage: 0,
            th32ProcessID: 0,
            th32DefaultHeapID: 0,
            th32ModuleID: 0,
            cntThreads: 0,
            th32ParentProcessID: 0,
            pcPriClassBase: 0,
            dwFlags: 0,
            szExeFile: [0; 260],
        };
        // 建立 父PID -> [子PID] 映射
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        if Process32FirstW(snapshot, &mut pe) != 0 {
            loop {
                children
                    .entry(pe.th32ParentProcessID)
                    .or_default()
                    .push(pe.th32ProcessID);
                if Process32NextW(snapshot, &mut pe) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);

        // 从当前进程出发，按进程树遍历所有后代并逐个压缩
        let root = GetCurrentProcessId();
        let mut stack: Vec<u32> = vec![root];
        while let Some(pid) = stack.pop() {
            if let Some(cs) = children.get(&pid) {
                for &c in cs {
                    stack.push(c);
                }
            }
            if pid == root {
                continue;
            }
            let handle = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                0,
                pid,
            );
            if !handle.is_null() {
                EmptyWorkingSet(handle);
                CloseHandle(handle);
            }
        }

        // 主进程自身也压一次
        trim_working_set();
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_working_set_tree() {
    trim_working_set();
}

/// 执行一次完整的内存优化
/// 1. 提示前端做垃圾回收 + 壁纸挂起
/// 2. 压缩整个进程树的工作集（含 WebView2 子进程，任务管理器里可见的内存明显下降）
fn do_full_memory_optimize(app_handle: &tauri::AppHandle) {
    // 1. 通知前端执行内存清理（壁纸挂起、释放可选缓存、提示GC）
    if let Some(win) = app_handle.get_webview_window("main") {
        let _ = win.emit("memory-optimize-request", ());
    }
    // 2. Windows API 工作集压缩（覆盖 WebView2 子进程，这步让任务管理器里的数字明显变小）
    trim_working_set_tree();
}

// ============== 窗口控制 ==============

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn window_maximize(window: tauri::WebviewWindow) {
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
    } else if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

/// 显示主窗口（前端 splash 首屏渲染完成后调用，避免启动时"黑屏闪一下"）
#[tauri::command]
fn window_show(window: tauri::WebviewWindow) {
    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) {
    // 关闭前先记录窗口尺寸，避免动画移动后把位移/尺寸写进记忆
    WINDOW_RESIZE_GEN.fetch_add(1, AtomicOrdering::SeqCst);
    save_window_state(&window);

    // 自动更新：若已有下载完成的更新包，直接进入"替换+重启"流程（安装脚本会退出进程并重启新版本），
    // 不再播放关闭动画，避免旧进程占用 exe 导致替换失败。
    // 安装失败时 auto_install_on_close 返回 false，继续走正常关闭（与 PCL 一致，更新失败不能卡住退出）。
    if crate::updater::auto_install_on_close(window.app_handle()) {
        return;
    }

    // 关闭动画会让最大化窗口退出最大化并移动位置，此后的 Resized / CloseRequested
    // 不能再写盘，否则会把“最大化”状态覆盖成普通窗口
    WINDOW_CLOSING.store(true, AtomicOrdering::SeqCst);

    // 关闭前触发前端 CSS 关闭动画
    let _ = window.emit("request-close-animate", ());

    // 动画放在独立线程里跑：不依赖 Tauri 异步运行时，后台下载/扫描占满线程池时也不会拖住关闭
    let win = window.clone();
    std::thread::spawn(move || close_window_with_animation(win));
}

/// 播放关闭动画并关闭窗口。任何一步失败都必须真正关闭，避免“点关闭没反应”。
fn close_window_with_animation(win: tauri::WebviewWindow) {
    // 位置读取失败时无法播放动画，直接隐藏并关闭（原实现会在这里静默返回，导致窗口关不掉）
    let position = win.outer_position().ok().map(|pos| {
        let h = win
            .inner_size()
            .ok()
            .map(|s| s.height as i32)
            .unwrap_or(800);
        (pos.x, pos.y, h)
    });

    if let Some((start_x, start_y, win_h)) = position {
        // 移动距离 = 窗口高度 + 100px，确保完全移出屏幕
        let distance = win_h + 100;
        let target_y = start_y - distance;
        // 总时长 300ms，20 步×15ms
        let steps = 20u32;
        let step_delay_ms = 15u64;

        for i in 1..=steps {
            std::thread::sleep(std::time::Duration::from_millis(step_delay_ms));
            let progress = i as f64 / steps as f64;
            // easeOutCubic 缓动：先快后慢
            let eased = 1.0 - (1.0 - progress).powi(3);
            let y = start_y + ((target_y - start_y) as f64 * eased) as i32;
            let _ = win.set_position(Position::Physical(PhysicalPosition {
                x: start_x,
                y,
            }));
        }
    }

    let _ = win.hide();
    let _ = win.close();

    // 兜底：hide/close 被系统拒绝时强制退出进程，
    // 与 PCL 的 EndProgramForce 一致——用户点“关闭”必须真的退出。
    let app = win.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        if app.get_webview_window("main").is_some() {
            app.exit(0);
        }
    });
}

#[tauri::command]
fn window_destroy(window: tauri::WebviewWindow) {
    WINDOW_RESIZE_GEN.fetch_add(1, AtomicOrdering::SeqCst);
    save_window_state(&window);
    WINDOW_CLOSING.store(true, AtomicOrdering::SeqCst);
    let _ = window.close();
}

#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

/// 记录启动阶段耗时（诊断用）：把前端 init() 各阶段耗时追加写入 logs/startup-timing.log
#[tauri::command]
fn write_startup_timing(content: String) -> bool {
    let dir = storage::resolve_data_dir().join("logs");
    let _ = std::fs::create_dir_all(&dir);
    use std::io::Write;
    let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f").to_string();
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("startup-timing.log"))
        .and_then(|mut f| {
            writeln!(f, "[{}] {}", ts, content)
        })
        .is_ok()
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn window_is_fullscreen(window: tauri::WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn window_restore(window: tauri::WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.set_focus();
}

#[tauri::command]
fn window_is_minimized(window: tauri::WebviewWindow) -> bool {
    window.is_minimized().unwrap_or(false)
}

#[tauri::command]
fn window_set_size(window: tauri::WebviewWindow, width: f64, height: f64) -> bool {
    use tauri::LogicalSize;
    window.set_size(LogicalSize { width, height }).is_ok()
}

// ============== 主窗口尺寸记忆 / 启动全屏 ==============
/// store.json 中的键名
const WINDOW_STATE_KEY: &str = "versepc_window_state";
const WINDOW_REMEMBER_SIZE_KEY: &str = "versepc_window_remember_size";
const WINDOW_START_FULLSCREEN_KEY: &str = "versepc_window_start_fullscreen";
/// 与 tauri.conf.json 的 minWidth/minHeight 不同：这里只是过滤异常值的下限，
/// 不限制用户把窗口缩到多小；否则 800×450 附近或更小的窗口会因 DPI 取整而无法记忆。
const MIN_SAVED_WINDOW_WIDTH: f64 = 320.0;
const MIN_SAVED_WINDOW_HEIGHT: f64 = 200.0;

/// 读取布尔型窗口设置：兼容 "1"/"0" 字符串、true/false 与数字；缺失时使用 default
fn window_flag_enabled(store: &storage::Store, key: &str, default: bool) -> bool {
    match store.get(key) {
        Some(Value::Bool(v)) => v,
        Some(Value::String(v)) => v == "1" || v.eq_ignore_ascii_case("true"),
        Some(Value::Number(v)) => v.as_i64().unwrap_or(0) != 0,
        Some(Value::Null) | None => default,
        _ => default,
    }
}

/// 启动时按设置恢复上次关闭前的窗口尺寸/最大化状态，并处理启动全屏
fn apply_saved_window_state(window: &tauri::WebviewWindow) {
    let store = window.app_handle().state::<storage::Store>();
    // 窗口大小记忆默认开启：保留 1.7.2 已有的自动记忆行为，用户可在个性化设置中关闭
    let remember_size = window_flag_enabled(&store, WINDOW_REMEMBER_SIZE_KEY, true);
    let start_fullscreen = window_flag_enabled(&store, WINDOW_START_FULLSCREEN_KEY, false);

    if remember_size
        && let Some(state) = store.get(WINDOW_STATE_KEY) {
            let width = state.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let height = state.get("height").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if width >= MIN_SAVED_WINDOW_WIDTH && height >= MIN_SAVED_WINDOW_HEIGHT {
                let _ = window.set_size(tauri::LogicalSize::new(width, height));
                // 只记忆尺寸，不记忆位置：还原后重新居中，避免窗口落在已拔掉的显示器上
                let _ = window.center();
            }
            if !start_fullscreen
                && state.get("maximized").and_then(|v| v.as_bool()).unwrap_or(false)
            {
                let _ = window.maximize();
            }
        }

    // 启动全屏优先于尺寸记忆：窗口仍隐藏时设置，避免显示后再切换造成闪烁
    if start_fullscreen {
        let _ = window.set_fullscreen(true);
    }
}

/// 保存当前窗口尺寸；最大化/全屏时保留上次的常规尺寸，仅更新状态标记
fn save_window_state(window: &tauri::WebviewWindow) {
    if WINDOW_CLOSING.load(AtomicOrdering::SeqCst) {
        return;
    }
    let store = window.app_handle().state::<storage::Store>();
    // 用户关闭“记住启动器窗口大小”后不再写入，避免关闭该选项仍产生尺寸记录
    if !window_flag_enabled(&store, WINDOW_REMEMBER_SIZE_KEY, true) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let prev = store.get(WINDOW_STATE_KEY).unwrap_or_else(|| json!({}));
    let mut width = prev.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let mut height = prev.get("height").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if !maximized && !fullscreen && !minimized
        && let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
            let logical = size.to_logical::<f64>(scale);
            if logical.width >= MIN_SAVED_WINDOW_WIDTH && logical.height >= MIN_SAVED_WINDOW_HEIGHT {
                width = logical.width;
                height = logical.height;
            }
        }
    let _ = store.set(
        WINDOW_STATE_KEY.into(),
        json!({ "width": width, "height": height, "maximized": maximized }),
    );
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

// ============== 设置存储命令（store.json KV 存储） ==============
#[tauri::command]
fn store_get(state: tauri::State<storage::Store>, key: String) -> Option<Value> {
    state.get(&key)
}

#[tauri::command]
fn store_set(state: tauri::State<storage::Store>, key: String, value: Value) -> bool {
    state.set(key, value)
}

#[tauri::command]
fn store_delete(state: tauri::State<storage::Store>, key: String) -> bool {
    state.delete(&key)
}

// ============== 系统工具命令 ==============

/// 扩展商店页面（Edge Add-ons）
pub const EDGE_ADDON_URL: &str =
    "https://microsoftedge.microsoft.com/addons/detail/hjimmjkhbblbbbbmhlagchfdohoelbbi";
/// Chrome 应用商店页面（Edge 没装时的替代入口，里面同一个扩展也上架了才用得上）
pub const CHROME_ADDON_URL: &str =
    "https://chrome.google.com/webstore/detail/hjimmjkhbblbbbbmhlagchfdohoelbbi";

/// 优先用 Edge 打开 URL；没装 Edge（或启动失败）则退回默认浏览器。
///
/// 为什么不用 `open::that`：它只会交给系统默认浏览器，用户默认浏览器是
/// Chrome/Firefox 时，商店页面会打开在错误的商店里（扩展是 Edge 装上的却跳到 Chrome）。
#[cfg(target_os = "windows")]
fn open_in_edge(url: &str) -> bool {
    use std::os::windows::process::CommandExt;
    // 探测 Edge 的常见安装位置（HKCU 安装 + 系统安装 + 企业安装）
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        candidates.push(std::path::Path::new(&local).join(r"Microsoft\Edge\Application\msedge.exe"));
    }
    for env in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Ok(pf) = std::env::var(env) {
            candidates.push(std::path::Path::new(&pf).join(r"Microsoft\Edge\Application\msedge.exe"));
        }
    }

    for exe in candidates {
        if !exe.exists() {
            continue;
        }
        let mut cmd = std::process::Command::new(&exe);
        cmd.arg(url);
        // CREATE_NO_WINDOW：不要为浏览器弹一个控制台窗口
        cmd.creation_flags(0x0800_0000);
        match cmd.spawn() {
            Ok(_) => {
                eprintln!("[open_edge] 已用 Edge 打开: {}", url);
                return true;
            }
            Err(e) => eprintln!("[open_edge] 启动 {} 失败: {}，改用默认浏览器", exe.display(), e),
        }
    }

    // 兜底：查注册表里的 App Paths（非标准安装目录也能命中）
    #[cfg(target_os = "windows")]
    if let Some(path) = edge_from_registry() {
        let mut cmd = std::process::Command::new(&path);
        cmd.arg(url);
        cmd.creation_flags(0x0800_0000);
        if cmd.spawn().is_ok() {
            eprintln!("[open_edge] 已用注册表里的 Edge 打开: {}", url);
            return true;
        }
    }

    eprintln!("[open_edge] 没找到 Edge，退回默认浏览器: {}", url);
    open::that(url).is_ok()
}

/// 从注册表 App Paths 找 Edge
#[cfg(target_os = "windows")]
fn edge_from_registry() -> Option<std::path::PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let hk = RegKey::predef(hive);
        if let Ok(key) = hk.open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe")
            && let Ok(v) = key.get_value::<String, _>("")
        {
            let p = std::path::PathBuf::from(v.trim_matches('"'));
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn open_in_edge(_url: &str) -> bool {
    open::that(_url).is_ok()
}

/// 打开浏览器扩展商店：优先 Edge，没有就默认浏览器
#[tauri::command]
fn open_extension_store() -> bool {
    open_in_edge(EDGE_ADDON_URL)
}

/// 直接打开任意 URL，优先 Edge（供"前往安装扩展"以外的场景复用）
#[tauri::command]
fn open_external_in_edge(url: String) -> bool {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return false;
    }
    open_in_edge(&url)
}

#[tauri::command]
fn open_external(url: String) -> bool {
    // 在默认浏览器中打开 URL（支持 http/https/mailto 等协议）
    // 使用 `open` crate，跨平台实现
    if !url.starts_with("http://") && !url.starts_with("https://") && !url.starts_with("mailto:") {
        return false;
    }
    match open::that(&url) {
        Ok(_) => true,
        Err(e) => {
            eprintln!("[open_external] 打开 URL 失败: {} - {}", url, e);
            false
        }
    }
}

// ============== TTS 语音合成命令 ==============

#[tauri::command]
async fn tts_speak(text: String, voice: Option<String>) -> Result<Vec<u8>, String> {
    let voice = voice.unwrap_or_else(|| "zh-CN-XiaoxiaoNeural".to_string());
    tts::synthesize(&text, &voice).await
}

// ============== 崩溃记录器 ==============
// 程序任何地方发生 panic（异常）时，先把原因写入 logs/crash.log 再退出，
// 避免出现"软件直接消失却查不到原因"。release 下 panic=abort，回调在退出前执行。

fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "未知错误".to_string()
        };
        let loc = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_default();
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f").to_string();
        let line = format!("[{}] PANIC: {} @ {}\n", ts, msg, loc);
        eprintln!("{}", line);

        // 追加写入日志（resolve_data_dir 无锁无 unwrap，崩溃回调中可安全调用）
        let dir = storage::resolve_data_dir().join("logs");
        let _ = std::fs::create_dir_all(&dir);
        use std::io::Write;
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("crash.log"))
            .and_then(|mut f| f.write_all(line.as_bytes()));
    }));
}

// ============== 应用入口 ==============

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_panic_hook();

    // 浏览器扩展桥接：
    //   --native-host   浏览器拉起的原生消息宿主（只跑 stdio 帧循环，不建窗口）
    //   --download ...  外部传入下载请求（已运行实例则转发后退出，否则排队继续启动）
    // 必须放在提权分支之前判定：宿主模式不需要任何窗口/运行时资源。
    if crate::bridge::handle_startup() {
        return;
    }

    // 提权子进程模式：由主进程通过 runas 启动，仅作为命名管道执行端，
    // 不启动完整的 Tauri（窗口/异步 runtime），执行完命令后直接退出。
    if crate::promote::try_run_promote_process() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // wewp:// 协议：为 Wallpaper Engine web 壁纸按原相对路径提供本地文件服务
        .register_uri_scheme_protocol("wewp", |_app, request| {
            wallpaper_engine::handle_wewp_request(&request)
        })
        // wpfile:// 协议：壁纸视频/图片按 Range 直接读取本地文件（仅媒体扩展名 + 白名单）
        .register_uri_scheme_protocol("wpfile", |_app, request| {
            wallpaper_engine::handle_wpfile_request(&request)
        })
        .setup(|app| {
            println!("[boot] setup start {}", chrono::Local::now().format("%H:%M:%S%.3f"));
            // 初始化存储：使用便携版数据目录（数据跟 exe 走）
            // 目录创建失败不阻塞启动：resolve_data_dir 已尽量保证可写（不可写会回退用户目录），
            // 若仍失败则继续启动，避免"数据目录异常导致软件打不开"。
            let data_dir = storage::resolve_data_dir();
            if let Err(e) = std::fs::create_dir_all(&data_dir) {
                eprintln!("[boot] 数据目录创建失败（继续启动）: {} -> {}", data_dir.display(), e);
            }
            println!("[boot] after data_dir {}", chrono::Local::now().format("%H:%M:%S%.3f"));

            let store = storage::Store::new();
            println!("[boot] after Store::new {}", chrono::Local::now().format("%H:%M:%S%.3f"));
            println!("[store] 数据目录: {:?}", data_dir);
            println!("[store] 存储文件: {:?}", store.path);
            println!("[store] 加载条目数: {}", store.data.lock().unwrap().len());

            // 首次运行：检测旧版 Electron VersePC 数据目录并迁移个性化设置
            let migrated = storage::migrate_legacy_if_first_run(&store);
            if migrated {
                println!("[store] 已完成旧版 Electron 数据迁移");
            }
            println!("[boot] after migrate {}", chrono::Local::now().format("%H:%M:%S%.3f"));

            // 首次运行/环境检查：WebView2 内核缺失则提示安装
            println!("[boot] before ensure {}", chrono::Local::now().format("%H:%M:%S%.3f"));
            crate::system::ensure_webview2();
            println!("[boot] after ensure {}", chrono::Local::now().format("%H:%M:%S%.3f"));

            app.manage(store);
            println!("[boot] after manage {}\n", chrono::Local::now().format("%H:%M:%S%.3f"));

            // 按设置恢复窗口尺寸/最大化状态，或直接进入全屏（此时窗口仍隐藏，不会出现尺寸跳变）
            if let Some(main_win) = app.get_webview_window("main") {
                apply_saved_window_state(&main_win);
            }

            // 启动单实例命名管道：浏览器扩展/命令行二次启动时把请求转发到这里。
            // 抢不到管道名说明已有实例在跑，accept_loop 会自行安静退出。
            crate::bridge::install(app.handle().clone());

            // 浏览器扩展自检（后台，不阻塞启动）：
            //   · 释放内嵌的扩展文件到 <data>/extension（内容一致时跳过写盘）
            //   · 原生宿主清单里的 exe 路径若因挪动文件夹而失效，自动重写注册
            tauri::async_runtime::spawn_blocking(|| {
                if let Err(e) = crate::bridge::extension::prepare_for_launch() {
                    eprintln!("[boot] 浏览器扩展准备失败（不影响启动）: {}", e);
                }
            });

            // 后台预热 Java 探测缓存：在启动时后台刷新 Java 列表，
            // 避免真正启动游戏时才在启动流程里同步跑每个 Java 的 -version 探测，造成卡顿
            tauri::async_runtime::spawn_blocking(|| {
                let list = crate::java::detect_all();
                println!("[boot] 后台预热 Java 列表完成: {} 个", list.len());
            });

            // 窗口默认隐藏（visible:false），等前端 splash 首屏渲染后调用 window_show 显示，避免启动黑屏闪一下。
            // 兜底：若前端因脚本异常始终未调用 show，延迟强制显示，确保窗口不会一直不出现。
            if let Some(main_win) = app.get_webview_window("main") {
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                    if !main_win.is_visible().unwrap_or(false) {
                        let _ = main_win.show();
                    }
                });
            }

            // 最小化/恢复内存优化
            // - 最小化：延迟 1.5s 后第一次优化，之后每 30s 循环执行
            // - 恢复：立即停止循环，通知前端恢复壁纸
            // 不在窗口正常显示时定时压缩工作集：EmptyWorkingSet 会打断 WebView2
            // 渲染线程，造成约 1 秒的周期性卡顿。
            if let Some(main_win) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                let main_win_for_min = main_win.clone();
                tauri::async_runtime::spawn(async move {
                    let mut last_min = false;
                    let mut _minimize_timer: Option<tokio::task::JoinHandle<()>> = None;

                    loop {
                        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                        let Ok(min) = main_win_for_min.is_minimized() else { continue };

                        if min != last_min {
                            // 状态变化：先通知前端（壁纸挂起/恢复）
                            let ev = if min { "window-minimized" } else { "window-restored" };
                            let _ = main_win_for_min.emit(ev, ());

                            if min {
                                // ===== 最小化了：启动定时优化循环 =====
                                // 取消上一次可能存在的定时器
                                if let Some(t) = _minimize_timer.take() {
                                    t.abort();
                                }
                                let ah = app_handle.clone();
                                _minimize_timer = Some(tokio::task::spawn(async move {
                                    // 第一次：延迟 1.5 秒
                                    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                                    do_full_memory_optimize(&ah);
                                    // 之后每 30 秒循环
                                    let mut interval = tokio::time::interval(std::time::Duration::from_secs(30));
                                    loop {
                                        interval.tick().await;
                                        do_full_memory_optimize(&ah);
                                    }
                                }));
                            } else {
                                // ===== 恢复了：停止循环 =====
                                if let Some(t) = _minimize_timer.take() {
                                    t.abort();
                                }
                                // 恢复时也做一次轻量清理（移除不再需要的临时缓存）
                                tokio::task::spawn(async move {
                                    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                                    trim_working_set();
                                });
                            }

                            last_min = min;
                        }
                    }
                });

            }

            // 初始化 theseus 事件系统：把 Tauri AppHandle 注入 theseus，
            // 这样 theseus 内部的 emit_install_job / emit_loading 才能向前端推送事件
            let app_handle = app.handle().clone();
            modpack::theseus::event::set_app_handle(app_handle);

            // 内置网页面板（社区 / 皮肤站）：启动本地转发代理
            crate::web_panel::init(app.handle().clone());

            println!("[boot] setup done {}", chrono::Local::now().format("%H:%M:%S%.3f"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Rust 版（Horizon 桌面端）
            horizon::horizon_latest,
            horizon::horizon_status,
            horizon::horizon_install_runtime,
            horizon::horizon_step,
            horizon::horizon_stop,
            // 窗口控制
            window_minimize,
            window_maximize,
            window_show,
            window_close,
            window_destroy,
            window_is_maximized,
            window_is_fullscreen,
            window_restore,
            window_is_minimized,
            window_set_size,
            // 应用信息
            get_app_version,
            // 设置存储（KV）
            store_get,
            store_set,
            store_delete,
            // 文件对话框
            dialog::dialog_open,
            dialog::select_folder,
            dialog::select_file,
            filesystem::read_file_buffer,
            transfer::transfer_start_send,
            transfer::transfer_send_status,
            transfer::transfer_receive,
            transfer::transfer_list_versions,
            transfer::transfer_list_mods,
            transfer::transfer_list_saves,
            transfer::transfer_start_send_game,
            transfer::transfer_lookup_meta,
            transfer::transfer_receive_game,
            // 路径获取
            commands_paths::get_default_mod_path,
            commands_paths::get_default_mod_save_folder,
            // API 代理分发
            api::api_proxy,
            // 头像
            avatar::get_avatar,
            avatar::get_skin_texture,
            // 版本图标
            versions::icons::get_version_icon,
            // 网站图标
            favicon::get_favicon,
            // 开发工具
            open_devtools,
            // 启动计时诊断
            write_startup_timing,
            // 系统工具
            open_external,
            open_extension_store,
            open_external_in_edge,
            // TTS 语音合成
            tts_speak,
            // AI 对话代理
            ai::ai_chat,
            // 自动更新（便携版全量替换）
            updater::updater_check_for_updates,
            updater::updater_download_update,
            updater::updater_install_update,
            updater::updater_skip_version,
            updater::updater_open_release_page,
            updater::updater_get_pending_notice,
            // 私人服务器管理
            private_server::private_server_list,
            private_server::private_server_save,
            private_server::private_server_add,
            private_server::private_server_update,
            private_server::private_server_delete,
            private_server::private_server_check,
            private_server::private_server_copy_address,
            private_server::private_server_icon,
            // 本地开服
            server_host::server_host_list,
            server_host::server_host_create,
            server_host::server_host_start,
            server_host::server_host_stop,
            server_host::server_host_command,
            server_host::server_host_status,
            server_host::server_host_delete,
            server_host::server_host_open_dir,
            server_host::server_host_resolve_version,
            server_host::server_host_detect_loader,
            server_host::server_host_sync_mods,
            // 插件框架
            plugins::plugin_list,
            plugins::plugin_uninstall,
            plugins::plugin_market_index,
            plugins::plugin_github_index,
            plugins::plugin_download_install,
            // 插件「安全执行外部进程」（可信插件声明 native:exec 时可用）
            plugin_exec::plugin_process_exec,
            plugin_exec::plugin_process_stop,
            plugin_exec::plugin_process_status,
            // 插件权限策略中心（授权、审计、宿主代理能力）
            plugin_policy::plugin_policy_get,
            plugin_policy::plugin_policy_set,
            plugin_policy::plugin_policy_reset,
            plugin_policy::plugin_audit_list,
            plugin_policy::plugin_audit_clear,
            plugin_policy::plugin_data_list,
            plugin_policy::plugin_data_read,
            plugin_policy::plugin_data_write,
            plugin_policy::plugin_data_delete,
            plugin_policy::plugin_http_request,
            plugin_policy::plugin_open_external,
            // 红石联机内网穿透
            redstone_online::redstone_servers,
            redstone_online::redstone_scan_port,
            redstone_online::redstone_start,
            redstone_online::redstone_stop,
            redstone_online::redstone_status,
            // EnderLink 联机
            enderlink_online::enderlink_rooms,
            enderlink_online::enderlink_nodes,
            enderlink_online::enderlink_download,
            enderlink_online::enderlink_start,
            enderlink_online::enderlink_stop,
            enderlink_online::enderlink_status,
            // Wallpaper Engine 壁纸扫描
            wallpaper_engine::wallpaper_engine_list,
            // Wallpaper Engine 场景壁纸渲染进程
            scene_renderer::scene_renderer_start,
            scene_renderer::scene_renderer_stop,
            scene_renderer::scene_renderer_status,
            // 场景渲染器组件（可选下载，安装到数据目录）
            scene_renderer::scene_renderer_installed,
            scene_renderer::scene_renderer_download,
            // 存档管理
            saves::version_list_saves,
            saves::version_save_update,
            // 浏览器下载接管：原生宿主注册/卸载/状态
            bridge::register::bridge_install_native_host,
            bridge::register::bridge_uninstall_native_host,
            bridge::register::bridge_native_host_status,
            // 浏览器扩展：只需点一下，自动释放文件 + 注册 + 拉起浏览器
            bridge::extension::bridge_install_extension,
            bridge::extension::bridge_prepare_extension,
            bridge::extension::bridge_uninstall_extension,
            bridge::extension::bridge_extension_status,
            bridge::extension::bridge_open_extension_dir,
            // 内置网页面板（社区 / 皮肤站）
            web_panel::web_panel_endpoints,
            web_panel::web_panel_set_cookies,
            web_panel::web_panel_open_external,
            web_panel::web_panel_session_keys,
            web_panel::web_panel_login_in_app,
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    // 拖动缩放会高频触发 Resized：防抖后只写最后一次尺寸
                    tauri::WindowEvent::Resized(_) => {
                        let seq = WINDOW_RESIZE_GEN.fetch_add(1, AtomicOrdering::SeqCst) + 1;
                        let win = window.app_handle().get_webview_window("main");
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                            if WINDOW_RESIZE_GEN.load(AtomicOrdering::SeqCst) == seq
                                && let Some(win) = win {
                                    save_window_state(&win);
                                }
                        });
                    }
                    // 系统关闭（Alt+F4 / 任务栏关闭）前记录最终尺寸
                    tauri::WindowEvent::CloseRequested { .. } => {
                        WINDOW_RESIZE_GEN.fetch_add(1, AtomicOrdering::SeqCst);
                        if let Some(win) = window.app_handle().get_webview_window("main") {
                            save_window_state(&win);
                        }
                    }
                    // 窗口销毁时清理 Wallpaper Engine 场景壁纸渲染进程，防止残留
                    tauri::WindowEvent::Destroyed => {
                        crate::scene_renderer::shutdown_renderer();
                        // 同步清理陶瓦联机内核，避免残留进程占着虚拟网卡与房间会话
                        crate::easytier::process::shutdown_blocking();
                    }
                    _ => {}
                }
            }
            // 自动更新：主窗口被系统关闭（Alt+F4 / 任务栏关闭）时，若已有下载完成的更新包，
            // 阻止默认关闭并进入"替换+重启"流程（安装脚本负责退出进程并重启新版本）。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window.label() == "main"
                    && crate::updater::auto_install_on_close(window.app_handle())
                {
                    api.prevent_close();
                }
        })
        .on_page_load(|_window, _payload| {
            println!("[boot] page_load {}", chrono::Local::now().format("%H:%M:%S%.3f"));
        })
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用时出错");
}