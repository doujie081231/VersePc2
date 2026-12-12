//! Rust 版（Horizon）——在启动器内安装、准备并启动。
//!
//! 桌面端不装 Horizon 自己的启动器窗口，而是把官方发行包里的 `horizon-launcher.exe`
//! 当作**运行时**收下，用它的 CLI 子命令完成「安装版本 → 准备资源 → 启动游戏」：
//!
//! ```text
//! horizon-launcher.exe install latest      # 下载并安装一个 Horizon 版本
//! horizon-launcher.exe prepare --download  # 用已登录账号从 Mojang 拉 26.3 资源
//! horizon-launcher.exe play                # 启动客户端
//! ```
//!
//! 和手机端一致：所有步骤的进度与输出都回到本启动器界面，用户不需要再去开另一个应用。
//! 运行时的数据目录由 Horizon 自己决定（Windows 是 `%APPDATA%\horizon-launcher`），
//! 我们只负责放 exe、驱动命令、读状态。

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use tauri::{AppHandle, Emitter, Manager};

const REPO: &str = "horizon-rust/horizon";
/// 便携包（单文件 exe，约 26MB），比 setup.exe 更适合被当作运行时收编
const ZIP_ASSET: &str = "horizon-launcher-windows-x64.zip";
const EXE_NAME: &str = "horizon-launcher.exe";
/// 运行时元数据（官网静态 JSON）。GitHub API 在国内常年超时，先用这个；
/// 服务器上的这只是「最近一次发布」的快照，拿不到时再回落到 GitHub API。
const META_URL: &str = "https://verselauncher.cn/download/horizon-launcher-latest.json";
/// GitHub 资产的加速前缀：只在官网直链失败时用（内容仍是 GitHub 原始资产）
const MIRRORS: &[&str] = &[
    "https://ghfast.top/",
    "https://gh-proxy.com/",
    "https://ghproxy.net/",
];

/// 上游 GitHub 仓库已下线（`horizon-rust/horizon` 返回 404），CLI 的发行列表因此为空。
/// 官方把最后一次稳定游戏版放在自己的下载站；这里直接按它的目录结构落盘，
/// 让 `prepare` / `play` 仍由 CLI 接管。
const MIRROR_GAME_TAG: &str = "v0.2.97";
const MIRROR_GAME_ASSET: &str = "horizon-windows-x64.zip";
const MIRROR_GAME_URL: &str = "https://dl.playhorizon.dev/v0.2.97/horizon-windows-x64.zip";
const MIRROR_GAME_SIZE: u64 = 31_775_574;
const MIRROR_GAME_SHA256: &str = "29d3cef224aecdafea314cf6a3acb5caf8228edef9a3c5d73a0b4fe3b2696fca";

#[derive(Serialize, Clone, Default)]
pub struct HorizonStatus {
    /// 运行时（horizon-launcher.exe）是否已就位
    pub runtime: bool,
    pub exe: String,
    /// 已安装的版本 tag（来自 `versions --installed --json`）
    pub installed: Vec<String>,
    /// 当前选中的版本
    pub selected: Option<String>,
    /// 资源是否已准备（存在 resources/horizon-resources.json）
    pub prepared: bool,
    /// 已登录账号（`account list --json` 里被选中的那个）
    pub account: Option<String>,
    pub data_dir: String,
}

#[derive(Serialize, Clone, Deserialize)]
pub struct HorizonRelease {
    pub tag: String,
    pub version: String,
    pub asset: String,
    /// 首选下载地址（官网静态直链）
    pub url: String,
    /// GitHub 原始资产地址：直链失效时用镜像兜底
    #[serde(default)]
    pub upstream: String,
    pub size: u64,
    pub published: String,
    pub notes: String,
}

/// 随包内置的运行时（官方便携 zip，26.9MB）。用户不用等 27MB 下载，
/// 也不需要站点出带宽；首次进入 Rust 版时解出 exe 即可（1~3 秒）。
static BUNDLED_ZIP: &[u8] = include_bytes!("../assets/horizon-launcher-windows-x64.zip");

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = base.join("horizon");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn exe_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join(EXE_NAME))
}

/// 从随包的 zip 里解出 `horizon-launcher.exe`。
///
/// 先写 `.part` 再改名：解到一半被中断也不会留下一个「看起来存在」的半截 exe。
fn extract_bundled(dir: &Path) -> Result<(), String> {
    if BUNDLED_ZIP.len() < 1024 {
        return Err("内置运行时包为空".into());
    }
    let reader = std::io::Cursor::new(BUNDLED_ZIP);
    let mut archive = zip::ZipArchive::new(reader).map_err(|e| format!("内置运行时包损坏: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if !entry.name().to_ascii_lowercase().ends_with(EXE_NAME) {
            continue;
        }
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let tmp = dir.join(format!("{EXE_NAME}.part"));
        {
            let mut out = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            out.sync_all().map_err(|e| e.to_string())?;
        }
        std::fs::rename(&tmp, dir.join(EXE_NAME)).map_err(|e| e.to_string())?;
        return Ok(());
    }
    Err("内置包里没有 horizon-launcher.exe".into())
}

/// 运行时已就位就直接用；不在则从内置包解出。返回是否可用。
fn ensure_runtime(dir: &Path) -> bool {
    if dir.join(EXE_NAME).is_file() {
        return true;
    }
    match extract_bundled(dir) {
        Ok(()) => true,
        Err(e) => {
            eprintln!("[horizon] 解出内置运行时失败: {e}");
            false
        }
    }
}

/// 资源和「是否准备完成」的标记位置随 Horizon 版本变过：
/// 旧版在版本目录的 `resources/`，0.2.x 起放在 `.local/horizon-client/<Minecraft 版本>/`。
fn resources_ready(dir: &Path) -> bool {
    if dir.join("resources").join("horizon-resources.json").is_file()
        || dir.join("horizon-resources.json").is_file()
    {
        return true;
    }
    std::fs::read_dir(dir.join(".local").join("horizon-client"))
        .map(|entries| {
            entries
                .flatten()
                .any(|entry| entry.path().join("horizon-resources.json").is_file())
        })
        .unwrap_or(false)
}

/// 运行时的数据目录（Horizon 自己定的，用于判断资源是否就绪）
fn launcher_data_dir() -> Option<PathBuf> {
    // CLI 支持用这个环境变量把数据目录挪走；跟着它走，镜像兜底才不会装错地方。
    if let Some(home) = std::env::var_os("HORIZON_LAUNCHER_HOME").filter(|h| !h.is_empty()) {
        return Some(PathBuf::from(home));
    }
    let roaming = std::env::var_os("APPDATA")?;
    Some(PathBuf::from(roaming).join("horizon-launcher"))
}

/// 把 Horizon 每一步的输出追加到 logs/horizon.log，便于用户反馈时直接附带。
fn write_horizon_log(step: &str, kind: &str, line: &str) {
    use std::io::Write;
    let dir = crate::storage::resolve_data_dir().join("logs");
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("horizon.log");
    let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{}] [{}][{}] {}", ts, step, kind, line);
    }
}

/// 同步跑一条 CLI 命令并拿 stdout（短命令：versions / settings / account list）
fn run_capture(exe: &Path, args: &[&str]) -> Result<String, String> {
    let out = std::process::Command::new(exe)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("执行失败: {e}"))?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    if !out.status.success() {
        text.push_str(&String::from_utf8_lossy(&out.stderr));
    }
    Ok(text)
}

fn http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("VersePC2")
        .connect_timeout(std::time::Duration::from_secs(6))
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| e.to_string())
}

/// 官网快照（小 JSON，0.1 秒级）。GitHub API 在国内经常直接超时，所以先问这里。
async fn latest_from_site() -> Result<HorizonRelease, String> {
    let client = http_client(8)?;
    let rel: HorizonRelease = client
        .get(META_URL)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?
        .error_for_status()
        .map_err(|e| format!("HTTP {e}"))?
        .json()
        .await
        .map_err(|e| format!("解析失败: {e}"))?;
    if rel.url.trim().is_empty() {
        return Err("元数据缺少下载地址".into());
    }
    Ok(rel)
}

/// 兜底：GitHub API 现查（API 可用但官网快照过旧/缺文件时）
async fn latest_from_github() -> Result<HorizonRelease, String> {
    let client = http_client(12)?;

    let releases: serde_json::Value = client
        .get(format!("https://api.github.com/repos/{REPO}/releases?per_page=10"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?
        .json()
        .await
        .map_err(|e| format!("解析失败: {e}"))?;

    let list = releases.as_array().ok_or("返回不是数组")?;
    for rel in list {
        if rel["prerelease"].as_bool().unwrap_or(false) {
            continue;
        }
        let assets = rel["assets"].as_array().cloned().unwrap_or_default();
        let picked = assets.iter().find(|a| {
            a["name"]
                .as_str()
                .unwrap_or("")
                .eq_ignore_ascii_case(ZIP_ASSET)
        });
        if let Some(asset) = picked {
            let tag = rel["tag_name"].as_str().unwrap_or("").to_string();
            let url = asset["browser_download_url"]
                .as_str()
                .unwrap_or("")
                .to_string();
            return Ok(HorizonRelease {
                version: tag.trim_start_matches("launcher@").to_string(),
                tag,
                asset: asset["name"].as_str().unwrap_or("").to_string(),
                upstream: url.clone(),
                url,
                size: asset["size"].as_u64().unwrap_or(0),
                published: rel["published_at"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(10)
                    .collect(),
                notes: rel["html_url"].as_str().unwrap_or("").to_string(),
            });
        }
    }
    Err("没有找到可用的 Windows 运行包".into())
}

/// 查 Horizon 最新桌面版：官网快照优先，GitHub API 兜底
#[tauri::command]
pub async fn horizon_latest() -> Result<HorizonRelease, String> {
    match latest_from_site().await {
        Ok(rel) => Ok(rel),
        Err(site_err) => latest_from_github()
            .await
            .map_err(|gh_err| format!("官网快照不可用（{site_err}）；GitHub 也不可用（{gh_err}）")),
    }
}

/// 当前状态：运行时 / 已装版本 / 资源 / 账号
#[tauri::command]
pub async fn horizon_status(app: AppHandle) -> Result<HorizonStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        // 首次进入 Rust 版：从随包 zip 解出运行时（不联网、不等下载）
        let runtime = ensure_runtime(&dir);
        let exe = dir.join(EXE_NAME);
        let mut st = HorizonStatus {
            runtime,
            exe: exe.to_string_lossy().to_string(),
            data_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        };
        if !st.runtime {
            return Ok(st);
        }

        // 已安装版本（离线查询，不触网）：{"installed": [...], "selected": "..."}
        if let Ok(text) = run_capture(&exe, &["versions", "--installed", "--json"]) {
            let (list, selected) = parse_versions(&text);
            st.installed = list;
            st.selected = selected;
        }
        // settings 里的 selected_version 作为兜底（versions 已给就用 versions 的）
        if st.selected.is_none()
            && let Ok(text) = run_capture(&exe, &["settings", "--json"])
        {
            st.selected = parse_selected(&text);
        }
        if let Ok(text) = run_capture(&exe, &["account", "list", "--json"]) {
            st.account = parse_account(&text);
        }
        // 资源就绪：任一已装版本下存在 horizon-resources.json
        if let Some(base) = launcher_data_dir() {
            let version_dirs: Vec<PathBuf> = if st.installed.is_empty() {
                st.selected
                    .clone()
                    .map(|v| vec![base.join("versions").join(v)])
                    .unwrap_or_default()
            } else {
                st.installed
                    .iter()
                    .map(|v| base.join("versions").join(v))
                    .collect()
            };
            st.prepared = version_dirs.iter().any(|d| resources_ready(d));
        }
        Ok(st)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 下载并解出运行时（28MB 便携 zip），然后把它自己的语言设成中文
#[tauri::command]
pub async fn horizon_install_runtime(app: AppHandle) -> Result<HorizonStatus, String> {
    use futures_util::StreamExt;

    let dir = data_dir(&app)?;
    // 常见路径：包里自带，解出来就能用（不联网、不给站点出带宽）
    if dir.join(EXE_NAME).is_file() || extract_bundled(&dir).is_ok() {
        let exe = exe_path(&app)?;
        let _ = app.emit(
            "horizon-log",
            serde_json::json!({ "line": "已解出内置运行时（无需下载）", "kind": "ok" }),
        );
        let _ = run_capture(&exe, &["settings", "language", "zh"]);
        return horizon_status(app.clone()).await;
    }

    // 兜底：内置包损坏时再走网络
    let _ = app.emit(
        "horizon-log",
        serde_json::json!({ "line": "内置运行时不可用，改为在线下载", "kind": "info" }),
    );
    let rel = horizon_latest().await?;

    let client = reqwest::Client::builder()
        .user_agent("VersePC2")
        .connect_timeout(std::time::Duration::from_secs(8))
        // 26MB 的包，给足整体时间；卡死由 connect/read 超时兜住
        .timeout(std::time::Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())?;

    let mut last_err = String::new();
    let mut downloaded: Option<PathBuf> = None;
    // 官网直链 → GitHub 原始资产 → GitHub + 镜像（镜像只能套在 GitHub 地址上）
    let mut urls = vec![rel.url.clone()];
    if !rel.upstream.trim().is_empty() && rel.upstream != rel.url {
        urls.push(rel.upstream.clone());
        for m in MIRRORS {
            urls.push(format!("{m}{}", rel.upstream));
        }
    }
    urls.dedup();
    let tmp = dir.join(format!("{ZIP_ASSET}.part"));
    for (idx, url) in urls.iter().enumerate() {
        let _ = app.emit(
            "horizon-log",
            serde_json::json!({ "line": format!("下载运行时 {}. {}", idx + 1, url), "kind": "info" }),
        );
        match client.get(url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let total = resp.content_length().unwrap_or(rel.size);
                let mut stream = resp.bytes_stream();
                let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
                let mut done: u64 = 0;
                let mut failed = false;
                while let Some(chunk) = stream.next().await {
                    match chunk {
                        Ok(bytes) => {
                            use std::io::Write;
                            if let Err(e) = file.write_all(&bytes) {
                                last_err = e.to_string();
                                failed = true;
                                break;
                            }
                            done += bytes.len() as u64;
                            let _ = app.emit(
                                "horizon-progress",
                                serde_json::json!({ "phase": "runtime", "done": done, "total": total }),
                            );
                        }
                        Err(e) => {
                            last_err = format!("读取失败: {e}");
                            failed = true;
                            break;
                        }
                    }
                }
                if !failed && (total == 0 || done == total) {
                    downloaded = Some(tmp.clone());
                    break;
                }
                let _ = std::fs::remove_file(&tmp);
            }
            Ok(resp) => last_err = format!("HTTP {}", resp.status()),
            Err(e) => last_err = format!("请求失败: {e}"),
        }
    }
    let Some(zip_file) = downloaded else {
        return Err(format!("下载运行时失败：{last_err}"));
    };

    // 解出 exe
    let file = std::fs::File::open(&zip_file).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("不是有效的 zip: {e}"))?;
    let mut extracted = false;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        if !name.to_ascii_lowercase().ends_with(EXE_NAME) {
            continue;
        }
        let target = dir.join(EXE_NAME);
        let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        extracted = true;
        break;
    }
    let _ = std::fs::remove_file(&zip_file);
    if !extracted {
        return Err("发行包里没有 horizon-launcher.exe".into());
    }

    // 界面语言跟启动器统一成中文（失败不影响主流程）
    let exe = exe_path(&app)?;
    let _ = run_capture(&exe, &["settings", "language", "zh"]);
    let _ = app.emit(
        "horizon-log",
        serde_json::json!({ "line": format!("运行时已就位：{}", exe.display()), "kind": "ok" }),
    );

    horizon_status(app.clone()).await
}

/// CLI 的发行列表来自 GitHub Releases；仓库 404 时它返回空数组而不是报错。
/// 先问一次，空就直接走镜像兜底，别让用户再吃一条「No release has a build…」。
fn cli_has_remote_releases(exe: &Path) -> bool {
    run_capture(exe, &["versions", "--json"])
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(text.trim()).ok())
        .is_some_and(|list| !list.is_empty())
}

/// 解 zip 到 `to`；带 `enclosed_name` 检查，避免压缩包里的 `..` 写到目录外。
fn extract_zip(zip_path: &Path, to: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("不是有效的 zip: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let out = to.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut target = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 官方包只有一个顶层目录（`horizon-windows-x64/`）时取它的内容；否则用解压根目录。
fn single_top_dir(dir: &Path) -> PathBuf {
    let entries: Vec<_> = std::fs::read_dir(dir)
        .map(|rd| rd.flatten().collect())
        .unwrap_or_default();
    match entries.as_slice() {
        [only] if only.path().is_dir() => only.path(),
        _ => dir.to_path_buf(),
    }
}

/// 从官方下载站直接装最后一次稳定游戏版，然后让 CLI 把它设为当前版本。
///
/// 目录结构与 CLI 自己安装的一致：`versions/<tag>/` 放解压内容，最后写一个空的
/// `.installed` 作为「装完了」的标记；缺这个标记，`versions --installed` 不会认。
async fn install_from_mirror(app: &AppHandle, exe: &Path) -> Result<(), String> {
    use futures_util::StreamExt;
    use sha2::{Digest, Sha256};
    use std::io::Write;

    let base = launcher_data_dir().ok_or("找不到 Horizon 的数据目录（%APPDATA%）")?;
    let versions = base.join("versions");
    std::fs::create_dir_all(&versions).map_err(|e| format!("{}: {e}", versions.display()))?;
    let target = versions.join(MIRROR_GAME_TAG);

    if !target.join(".installed").is_file() {
        let client = http_client(900)?;
        let resp = client
            .get(MIRROR_GAME_URL)
            .send()
            .await
            .map_err(|e| format!("请求失败: {e}"))?
            .error_for_status()
            .map_err(|e| format!("HTTP {e}"))?;
        let total = resp.content_length().unwrap_or(MIRROR_GAME_SIZE);

        // 暂存在 versions 下（同一磁盘），装完再改名；失败的半成品不会冒充已安装版本
        let staging = versions.join(format!(".mirror-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&staging);
        std::fs::create_dir_all(&staging).map_err(|e| format!("{}: {e}", staging.display()))?;
        let archive = staging.join(MIRROR_GAME_ASSET);

        let mut file = std::fs::File::create(&archive).map_err(|e| e.to_string())?;
        let mut stream = resp.bytes_stream();
        let mut hash = Sha256::new();
        let mut done: u64 = 0;
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| format!("读取失败: {e}"))?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            hash.update(&bytes);
            done += bytes.len() as u64;
            let _ = app.emit(
                "horizon-progress",
                serde_json::json!({ "phase": "game", "done": done, "total": total }),
            );
        }
        drop(file);

        let digest = format!("{:x}", hash.finalize());
        if done != MIRROR_GAME_SIZE || !digest.eq_ignore_ascii_case(MIRROR_GAME_SHA256) {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(format!(
                "镜像包校验失败（{done} 字节，SHA-256 {digest}），请稍后重试"
            ));
        }

        let unpacked = staging.join("unpacked");
        extract_zip(&archive, &unpacked)?;
        let top = single_top_dir(&unpacked);
        if !top.join("horizon-client.exe").is_file() {
            let _ = std::fs::remove_dir_all(&staging);
            return Err("镜像包里没有 horizon-client.exe".into());
        }
        if target.exists() {
            std::fs::remove_dir_all(&target).map_err(|e| format!("{}: {e}", target.display()))?;
        }
        std::fs::rename(&top, &target).map_err(|e| format!("{}: {e}", target.display()))?;
        std::fs::write(target.join(".installed"), "").map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&staging);
    }

    // 选中刚装好的版本；CLI 不认的话 prepare 会去用别的版本
    let _ = run_capture(exe, &["settings", "selected-version", MIRROR_GAME_TAG]);
    let selected = run_capture(exe, &["settings", "--json"])
        .ok()
        .and_then(|text| parse_selected(&text));
    if selected.as_deref() != Some(MIRROR_GAME_TAG) {
        return Err(format!("{MIRROR_GAME_TAG} 已装好，但没能把它设为当前版本"));
    }
    let _ = app.emit(
        "horizon-log",
        serde_json::json!({ "line": format!("已从官方镜像安装 {MIRROR_GAME_TAG}"), "kind": "ok" }),
    );
    Ok(())
}

/// 跑一个步骤：install / prepare / signin / play，输出按行回到界面
#[tauri::command]
pub async fn horizon_step(app: AppHandle, step: String) -> Result<i32, String> {
    let exe = exe_path(&app)?;
    if !exe.is_file() {
        return Err("运行时尚未下载".into());
    }
    let args: Vec<&str> = match step.as_str() {
        "install" => {
            // 上游 GitHub 仓库下线后，CLI 的发行列表是空的（它只会返回 `[]`）。
            // 探测放到阻塞线程里，避免在异步线程上跑 std::process。
            let probe = exe.clone();
            let has_releases =
                tauri::async_runtime::spawn_blocking(move || cli_has_remote_releases(&probe))
                    .await
                    .unwrap_or(false);
            if !has_releases {
                let _ = app.emit(
                    "horizon-log",
                    serde_json::json!({
                        "line": "上游版本索引为空（GitHub 仓库已下线），改用官方镜像直接安装 v0.2.97",
                        "kind": "info",
                    }),
                );
                install_from_mirror(&app, &exe).await?;
                let _ = app.emit(
                    "horizon-step-done",
                    serde_json::json!({ "step": step, "code": 0 }),
                );
                return Ok(0);
            }
            vec!["install", "latest"]
        }
        "prepare" => vec!["prepare", "--download"],
        "signin" => vec!["account", "sign-in"],
        "play" => vec!["play"],
        other => return Err(format!("未知步骤: {other}")),
    };

    let mut cmd = tokio::process::Command::new(&exe);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        // 不要弹出控制台窗口
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| format!("启动失败: {e}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let step_out = step.clone();
    tauri::async_runtime::spawn(async move {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let Some(stream) = stdout else { return };
        let mut lines = BufReader::new(stream).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            write_horizon_log(&step_out, "out", &line);
            let _ = app_out.emit("horizon-log", serde_json::json!({ "line": line, "kind": "out" }));
        }
    });
    let app_err = app.clone();
    let step_err = step.clone();
    tauri::async_runtime::spawn(async move {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let Some(stream) = stderr else { return };
        let mut lines = BufReader::new(stream).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            write_horizon_log(&step_err, "err", &line);
            let _ = app_err.emit("horizon-log", serde_json::json!({ "line": line, "kind": "err" }));
        }
    });

    let status = child.wait().await.map_err(|e| e.to_string())?;
    let code = status.code().unwrap_or(-1);
    let _ = app.emit(
        "horizon-step-done",
        serde_json::json!({ "step": step, "code": code }),
    );
    Ok(code)
}

/// 停止正在运行的游戏
#[tauri::command]
pub async fn horizon_stop(app: AppHandle) -> Result<(), String> {
    let exe = exe_path(&app)?;
    #[cfg(target_os = "windows")]
    {
        let name = exe
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(EXE_NAME)
            .to_string();
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/IM", &name, "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.status();
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = exe;
        Err("当前平台暂不支持".into())
    }
}

// ===================== JSON 解析（对版本差异做宽松处理） =====================

/// `versions --installed --json` → `{"installed": [...], "selected": "..."}`
/// 元素可能是字符串，也可能是带 tag/version 的对象，两种都认
fn parse_versions(text: &str) -> (Vec<String>, Option<String>) {
    #[derive(Deserialize)]
    struct Wrap {
        #[serde(default)]
        installed: Vec<serde_json::Value>,
        #[serde(default)]
        selected: Option<String>,
    }
    if let Ok(w) = serde_json::from_str::<Wrap>(text.trim()) {
        let list = w
            .installed
            .into_iter()
            .filter_map(|v| {
                v.as_str().map(|s| s.to_string()).or_else(|| {
                    v.get("tag")
                        .or_else(|| v.get("version"))
                        .or_else(|| v.get("name"))
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string())
                })
            })
            .collect();
        return (list, w.selected);
    }
    // 文本形式：每行第一列是 tag
    let list = text
        .lines()
        .filter_map(|l| l.split_whitespace().next())
        .filter(|s| !s.is_empty() && !s.starts_with('{'))
        .map(|s| s.to_string())
        .collect();
    (list, None)
}

fn parse_selected(text: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(text.trim()).ok()?;
    v.get("selected_version")
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .or_else(|| {
            v.get("selectedVersion")
                .and_then(|x| x.as_str())
                .map(|s| s.to_string())
        })
}

/// `account list --json` → `{"accounts": [...], "owner": bool}`
fn parse_account(text: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Wrap {
        #[serde(default)]
        accounts: Vec<serde_json::Value>,
        #[serde(default)]
        owner: bool,
    }
    let name_of = |row: &serde_json::Value| -> Option<String> {
        row.get("name")
            .or_else(|| row.get("username"))
            .or_else(|| row.get("profile_name"))
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
    };

    if let Ok(w) = serde_json::from_str::<Wrap>(text.trim()) {
        for row in &w.accounts {
            let selected = row
                .get("selected")
                .and_then(|x| x.as_bool())
                .unwrap_or(false)
                || row.get("current").and_then(|x| x.as_bool()).unwrap_or(false);
            if selected
                && let Some(n) = name_of(row)
            {
                return Some(n);
            }
        }
        // owner=true 表示这台机器上就一个账号、归它用
        if w.owner
            && let Some(n) = w.accounts.first().and_then(name_of)
        {
            return Some(n);
        }
        return w.accounts.first().and_then(name_of);
    }

    // 文本形式：带 * 的那行
    text.lines()
        .find(|l| l.trim_start().starts_with('*'))
        .map(|l| {
            l.trim_start_matches(['*', ' '])
                .split_whitespace()
                .next()
                .unwrap_or("")
                .to_string()
        })
        .filter(|s| !s.is_empty())
}

#[cfg(test)]
mod bundled_runtime_tests {
    use super::*;

    /// 0.2.x 把资源清单放在 `.local/horizon-client/<版本>/`，不能只看旧版的 `resources/`。
    #[test]
    fn prepared_resources_are_found_under_dot_local() {
        let dir = std::env::temp_dir().join(format!("verse-horizon-res-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let version = dir.join("v0.2.97");
        std::fs::create_dir_all(version.join(".local/horizon-client/26.3")).unwrap();
        assert!(!resources_ready(&version));
        std::fs::write(
            version.join(".local/horizon-client/26.3/horizon-resources.json"),
            b"{}",
        )
        .unwrap();
        assert!(resources_ready(&version));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 镜像包只有一层 `horizon-windows-x64/`：解包后要能取到里面的 exe，
    /// 目录层级不对就没法按 CLI 的 `versions/<tag>/` 布局落盘。
    #[test]
    fn mirror_zip_unpacks_one_top_folder() {
        use std::io::Write;

        let dir = std::env::temp_dir().join(format!("verse-horizon-zip-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let zip_path = dir.join("pack.zip");
        {
            let file = std::fs::File::create(&zip_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("horizon-windows-x64/horizon-client.exe", opts)
                .unwrap();
            zip.write_all(b"MZ").unwrap();
            zip.start_file("horizon-windows-x64/mods/readme.txt", opts)
                .unwrap();
            zip.write_all(b"mods").unwrap();
            zip.finish().unwrap();
        }

        let out = dir.join("unpacked");
        extract_zip(&zip_path, &out).unwrap();
        let top = single_top_dir(&out);
        assert_eq!(top.file_name().unwrap(), "horizon-windows-x64");
        assert!(top.join("horizon-client.exe").is_file());
        assert!(top.join("mods/readme.txt").is_file());

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 内置包必须真能解出可执行文件——这是「用户不用下载 27MB」的唯一依据，
    /// 包坏了（截断、上游换了布局）必须在构建时就暴露，而不是等用户点开才发现。
    #[test]
    fn bundled_pack_extracts_launcher() {
        let dir = std::env::temp_dir().join(format!("verse-horizon-bundled-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        extract_bundled(&dir).expect("解出内置运行时失败");
        let exe = dir.join(EXE_NAME);
        let size = std::fs::metadata(&exe).expect("解出后没有 exe").len();
        assert!(size > 50 * 1024 * 1024, "解出的 exe 只有 {size} 字节，明显不对");

        // 第二次：已存在就直接可用，不重复解包
        assert!(ensure_runtime(&dir));
        assert_eq!(std::fs::metadata(&exe).unwrap().len(), size);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
