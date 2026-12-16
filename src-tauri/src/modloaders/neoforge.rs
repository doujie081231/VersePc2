// modloaders/neoforge.rs — NeoForge 加载器版本查询
// 职责：从 BMCLAPI 或 Maven 拉 NeoForge 版本列表
//
// 路由：
//   GET /api/neoforge/versions?game=1.21.1
//
// 版本号规则：
//   - MC 1.20.1 及以前：使用旧版 Forge，版本号 47.x（含 "1.20.1-" 前缀）
//   - MC 1.20.5+（NeoForge）：版本号格式 <MC次版本>.<MC patch>.<补丁>（如 21.1.x）
//
// 安装逻辑暂未迁移，下次迁移。

use serde_json::{json, Value};

use super::shared;

/// BMCLAPI NeoForge 版本目录（details 接口；maven-metadata.xml 会 302 到失效域名）
const BMCLAPI_NEOFORGE_DETAILS: &str =
    "https://bmclapi2.bangbang93.com/neoforge/meta/api/maven/details/releases/net/neoforged/neoforge";
const BMCLAPI_FORGE_DETAILS: &str =
    "https://bmclapi2.bangbang93.com/neoforge/meta/api/maven/details/releases/net/neoforged/forge";

/// NeoForge 官方 Maven 版本列表 API
const NEOFORGE_MAVEN_API: &str =
    "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
const FORGE_MAVEN_API: &str =
    "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge";

/// 获取指定 MC 版本的 NeoForge 版本列表
///
/// # 参数
/// - `game_version`: Minecraft 版本号，如 "1.21.1"
///
/// # 返回
/// Vec<{version: String, gameVersion: String, type: String}>（第一条 type 为 "推荐"）
pub async fn get_neoforge_versions_for_game(game_version: &str) -> Vec<Value> {
    let wanted = game_version.trim();
    if wanted.is_empty() {
        return Vec::new();
    }

    // BMCLAPI 优先（PCL 使用的 details 接口），失败再回退官方 Maven API
    let (bmcl_neo, bmcl_forge) = tokio::join!(
        fetch_details_names(BMCLAPI_NEOFORGE_DETAILS),
        fetch_details_names(BMCLAPI_FORGE_DETAILS),
    );
    let mut all_names = bmcl_neo;
    all_names.extend(bmcl_forge);
    if all_names.is_empty() {
        let (official_neo, official_forge) = tokio::join!(
            fetch_maven_api_names(NEOFORGE_MAVEN_API),
            fetch_maven_api_names(FORGE_MAVEN_API),
        );
        all_names.extend(official_neo);
        all_names.extend(official_forge);
    }
    if all_names.is_empty() {
        eprintln!("[NeoForge] 所有源均不可达，无法获取版本列表");
        return Vec::new();
    }

    // 按每个版本号推导其目标 MC 版本后精确匹配：
    // 26.x 的 NeoForge 版本形如 26.3.0.115（目标 26.3），1.x 形如 21.1.200（目标 1.21.1）
    let mut matched: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for name in all_names {
        if neoforge_target_game(&name).as_deref() == Some(wanted) && seen.insert(name.clone()) {
            matched.push(name);
        }
    }
    if matched.is_empty() {
        return Vec::new();
    }

    matched.sort_by(|a, b| {
        neoforge_sort_key(b)
            .cmp(&neoforge_sort_key(a))
            .then_with(|| b.cmp(a))
    });

    // 找一个稳定版本（不含 -beta/-alpha）放到第一位作为"推荐"
    let stable_idx = matched
        .iter()
        .position(|v| !v.contains("beta") && !v.contains("alpha"));
    if let Some(idx) = stable_idx
        && idx > 0
    {
        let stable = matched.remove(idx);
        matched.insert(0, stable);
    }

    // 最多 10 条
    matched.truncate(10);

    matched
        .iter()
        .enumerate()
        .map(|(i, ver)| {
            json!({
                "version": ver,
                "gameVersion": wanted,
                "type": if i == 0 { "推荐" } else { "" },
            })
        })
        .collect()
}

/// 从 NeoForge 版本号推导其目标 Minecraft 版本（规则与 PCL 一致）
///
/// - `1.20.1-47.1.99` → `1.20.1`（Legacy）
/// - `0.25w14craftmine.3-beta` → `25w14craftmine`
/// - `21.1.200` → `1.21.1`
/// - `26.3.0.115` → `26.3`；`26.1.0.0-alpha.1+snapshot-1` → `26.1-snapshot-1`
fn neoforge_target_game(api_name: &str) -> Option<String> {
    if api_name.contains("1.20.1") {
        return Some("1.20.1".to_string());
    }
    let base = api_name.split('-').next().unwrap_or(api_name);
    if base.starts_with("0.") {
        return base.split('.').nth(1).map(|s| s.to_string());
    }
    let nums: Vec<u64> = base
        .split('.')
        .filter_map(|p| p.parse::<u64>().ok())
        .collect();
    let major = *nums.first()?;
    let mut inherit = if major >= 24 {
        format!(
            "{}.{}.{}",
            major,
            nums.get(1).copied().unwrap_or(0),
            nums.get(2).copied().unwrap_or(0)
        )
    } else {
        format!("1.{}.{}", major, nums.get(1).copied().unwrap_or(0))
    };
    if inherit.ends_with(".0") {
        inherit.truncate(inherit.len() - 2);
    }
    if let Some((_, suffix)) = api_name.split_once('+') {
        inherit.push('-');
        inherit.push_str(suffix);
    }
    Some(inherit)
}

/// 比较用的数字键（忽略 beta/alpha 等后缀）
fn neoforge_sort_key(name: &str) -> Vec<u64> {
    name.split(['-', '+'])
        .next()
        .unwrap_or(name)
        .split('.')
        .map(|p| p.parse::<u64>().unwrap_or(0))
        .collect()
}

/// 从 BMCLAPI details 接口读取版本目录名
async fn fetch_details_names(url: &str) -> Vec<String> {
    let Ok(v) = shared::fetch_json(url).await else {
        return Vec::new();
    };
    v.get("files")
        .and_then(|f| f.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| {
                    f.get("name")
                        .and_then(|n| n.as_str())
                        .map(|s| s.to_string())
                })
                .collect()
        })
        .unwrap_or_default()
}

/// 从官方 Maven API 读取版本号
async fn fetch_maven_api_names(url: &str) -> Vec<String> {
    let Ok(v) = shared::fetch_json(url).await else {
        return Vec::new();
    };
    v.get("versions")
        .and_then(|f| f.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| f.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

// ============== NeoForge 安装 ==============
//
// 实现策略：使用 NeoForge 官方 installer 的命令行模式
//   java -jar neoforge-installer.jar --installClient <data_dir>
//
// 与 Forge 安装逻辑几乎完全相同，仅 installer URL 不同
// NeoForge 1.20.1 兼容版本使用 "forge" 包名，其他版本用 "neoforge"

/// NeoForge Maven 镜像源
const NEOFORGE_MAVEN_BMCLAPI: &str = "https://bmclapi2.bangbang93.com/maven/net/neoforged";
const NEOFORGE_MAVEN_OFFICIAL: &str = "https://maven.neoforged.net/releases/net/neoforged";

/// 安装 NeoForge 模组加载器
///
/// # 参数
/// - `game_version`: Minecraft 版本号，如 "1.21.1"
/// - `neo_version`: NeoForge 版本号，如 "21.1.1" 或 "1.20.1-47.1.0"
/// - `target_version_id`: 可选的目标版本目录名
///
/// # 返回
/// JSON 对象：{ success, versionId?, error? }
pub async fn install_neoforge(
    game_version: &str,
    neo_version: &str,
    target_version_id: Option<&str>,
    progress: Option<&shared::LoaderProgress>,
) -> Value {
    eprintln!(
        "[NeoForge] 安装 game={} neo={} target={:?}",
        game_version, neo_version, target_version_id
    );

    // 1. 检查原版已安装（缺失时自动下载）
    if let Err(e) = shared::ensure_base_version_installed(game_version, None).await {
        return json!({ "success": false, "error": e });
    }

    // 2. 确定 package 名（旧版 1.20.1 用 forge，新版用 neoforge）
    let is_legacy = neo_version.starts_with("1.20.1-");
    let package_name = if is_legacy { "forge" } else { "neoforge" };

    let default_version_id = format!("{}-NeoForge-{}", game_version, neo_version);
    let target_id = target_version_id
        .map(|s| s.to_string())
        .unwrap_or_else(|| default_version_id.clone());

    eprintln!(
        "[NeoForge] package={}, versionId={}, targetId={}",
        package_name, default_version_id, target_id
    );

    // 3. 下载 installer JAR
    let installer_dir = shared::data_dir().join("temp");
    let installer_path = installer_dir.join(format!("neoforge-installer-{}.jar", neo_version));
    if let Err(e) = std::fs::create_dir_all(&installer_dir) {
        return json!({ "success": false, "error": format!("无法创建临时目录: {}", e) });
    }

    let official_installer_url = format!(
        "{}/{}/{}/{}-{}-installer.jar",
        NEOFORGE_MAVEN_OFFICIAL, package_name, neo_version, package_name, neo_version
    );
    let installer_urls = vec![
        format!(
            "{}/{}/{}/{}-{}-installer.jar",
            NEOFORGE_MAVEN_BMCLAPI, package_name, neo_version, package_name, neo_version
        ),
        official_installer_url.clone(),
    ];
    // 官方源取 sha1（严格 TLS），镜像下载后校验，锚定安装器真实性（审计 P0-4）
    let installer_sha1 = shared::fetch_maven_sha1(&official_installer_url, 5).await;
    if installer_sha1.is_none() {
        eprintln!("[NeoForge] 官方源 sha1 不可用，本次仅校验 ZIP 魔数");
    }

    let mut installer_ok = false;
    shared::report_progress(progress, 2, "正在下载 NeoForge 安装器...");
    for url in &installer_urls {
        eprintln!("[NeoForge] 下载 installer: {}", url);
        let mut downloaded_ok = false;

        // 1) 程序内部方式下载（reqwest）
        match crate::download::single::download_with_mirror(
            url,
            &installer_path,
            installer_sha1.as_deref(),
            None,
            "libraries",
            180,
            None,
        )
        .await
        {
            Ok(()) => {
                downloaded_ok = true;
            }
            Err(e) => {
                eprintln!("[NeoForge] reqwest 下载失败 {}: {}", url, e);
                let _ = std::fs::remove_file(&installer_path);
            }
        }

        // 2) 程序内部方式失败时，改用系统 curl 兜底（能连上 reqwest 连不上的源）
        if !downloaded_ok {
            eprintln!("[NeoForge] 改用 curl 下载 installer: {}", url);
            match shared::download_with_curl(url, &installer_path, 300).await {
                Ok(()) => {
                    // curl 不走内部哈希校验，这里按官方 sha1 再验一次
                    let hash_ok = match installer_sha1.as_deref() {
                        Some(expected) => crate::mods::jar::compute_sha1_file(&installer_path)
                            .map(|h| h.eq_ignore_ascii_case(expected))
                            .unwrap_or(false),
                        None => true,
                    };
                    if hash_ok {
                        downloaded_ok = true;
                    } else {
                        eprintln!("[NeoForge] curl 下载 installer 哈希校验失败: {}", url);
                        let _ = std::fs::remove_file(&installer_path);
                    }
                }
                Err(e) => {
                    eprintln!("[NeoForge] curl 下载失败 {}: {}", url, e);
                    let _ = std::fs::remove_file(&installer_path);
                }
            }
        }

        if downloaded_ok
            && let Ok(meta) = std::fs::metadata(&installer_path) {
                if meta.len() < 64 * 1024 {
                    eprintln!("[NeoForge] installer 文件过小 ({} bytes)", meta.len());
                    let _ = std::fs::remove_file(&installer_path);
                    continue;
                }
                if shared::verify_zip_magic(&installer_path) {
                    eprintln!("[NeoForge] installer 下载成功 ({} bytes)", meta.len());
                    installer_ok = true;
                    break;
                } else {
                    eprintln!("[NeoForge] installer ZIP 魔数无效");
                    let _ = std::fs::remove_file(&installer_path);
                    continue;
                }
            }
    }

    if !installer_ok {
        return json!({
            "success": false,
            "error": "NeoForge installer 下载失败（所有镜像源均失败）"
        });
    }

    // 4. 收集可用 Java 候选（按游戏版本匹配；安装器失败时自动换下一个重试）
    let java_candidates = crate::java::select_java_candidates_for_version(game_version);
    if java_candidates.is_empty() {
        let (min_v, _) = crate::launch::get_java_version_range(game_version);
        let _ = std::fs::remove_file(&installer_path);
        return json!({
            "success": false,
            "error": format!("未找到合适的 Java（需要 Java {}）来运行 NeoForge installer", min_v)
        });
    }

    eprintln!(
        "[NeoForge] 可用 Java 候选: {}",
        java_candidates
            .iter()
            .map(|p| p.to_string())
            .collect::<Vec<_>>()
            .join(" → ")
    );

    // 5. 调用 Java installer，失败时自动换下一个候选 Java 重试
    let data_dir = shared::data_dir();

    // 官方安装器需要检测到启动器配置，否则报 "There is no Minecraft launcher profile" 中止
    shared::ensure_launcher_profile(game_version);

    // 安装器内部按 install_profile.json 里的官方 Maven 地址下载依赖，
    // 国内直连常见超时；先按库清单预下载到 libraries，安装器校验通过后会跳过联网下载。
    shared::report_progress(progress, 18, "正在准备 NeoForge 支持库...");
    match shared::prefetch_installer_libraries(&installer_path, "NeoForge", progress).await {
        Ok(count) => eprintln!("[NeoForge] 支持库预下载完成: {} 个", count),
        Err(e) => {
            let _ = std::fs::remove_file(&installer_path);
            return json!({ "success": false, "error": e });
        }
    }

    // 安装器内部按 install_profile.json 里的官方 Maven 地址下载依赖，
    // 国内直连常见超时；改写为 BMCLAPI 镜像后再执行（先跑镜像版，失败回退原版）
    let orig_path = installer_path.with_extension("orig.jar");
    let mut use_mirror = true;
    if std::fs::copy(&installer_path, &orig_path).is_err() {
        use_mirror = false;
    } else if patch_installer_mirrors(&installer_path).is_err() {
        use_mirror = false;
        let _ = std::fs::copy(&orig_path, &installer_path);
    }

    eprintln!(
        "[NeoForge] 执行: java -jar ... --installClient {}",
        data_dir.display()
    );
    shared::report_progress(
        progress,
        82,
        "正在运行 NeoForge 安装器（下载/处理支持库，可能需要几分钟）...",
    );

    let mut last_error: Option<String> = None;
    let mut installed = false;

    let mut rounds: Vec<bool> = Vec::new();
    if use_mirror {
        rounds.push(true);
        rounds.push(false);
    } else {
        rounds.push(false);
    }

    for &mirror_round in &rounds {
        if !mirror_round
            && use_mirror {
                if std::fs::copy(&orig_path, &installer_path).is_err() {
                    continue;
                }
                eprintln!("[NeoForge] 镜像下载失败，回退官方源重试");
            }

        for (idx, java_path) in java_candidates.iter().enumerate() {
            eprintln!(
                "[NeoForge] 尝试第 {} 个 Java: {}（{}）",
                idx + 1,
                java_path,
                if mirror_round { "镜像源" } else { "官方源" }
            );

            let args: Vec<String> = vec![
                "-jar".to_string(),
                installer_path.to_string_lossy().to_string(),
                "--installClient".to_string(),
                data_dir.to_string_lossy().to_string(),
            ];

            let install_result = shared::run_subprocess_with_timeout(
                std::path::Path::new(java_path),
                &args,
                None,
                600, // 10 分钟超时
            )
            .await;

            let (exit_code, stdout, stderr) = match install_result {
                Ok(r) => r,
                Err(e) => {
                    last_error = Some(e.clone());
                    eprintln!("[NeoForge] Java {} 执行失败: {}", java_path, e);
                    continue;
                }
            };

            eprintln!("[NeoForge] installer 退出码: {}", exit_code);
            if !stdout.is_empty() {
                eprintln!(
                    "[NeoForge] installer stdout (最后 500 字): {}",
                    &stdout[stdout.len().saturating_sub(500)..]
                );
            }
            if !stderr.is_empty() {
                eprintln!(
                    "[NeoForge] installer stderr (最后 500 字): {}",
                    &stderr[stderr.len().saturating_sub(500)..]
                );
            }

            if exit_code == 0 {
                eprintln!("[NeoForge] 安装成功，使用的 Java: {}", java_path);
                installed = true;
                break;
            }

            last_error = Some(if !stderr.is_empty() {
                stderr[stderr.len().saturating_sub(300)..].to_string()
            } else if !stdout.is_empty() {
                stdout[stdout.len().saturating_sub(300)..].to_string()
            } else {
                "(无输出)".to_string()
            });
            eprintln!(
                "[NeoForge] Java {} 安装失败，尝试下一个候选...",
                java_path
            );
        }

        if installed {
            break;
        }
    }

    let _ = std::fs::remove_file(&orig_path);

    if !installed {
        let _ = std::fs::remove_file(&installer_path);
        let err_tail = last_error.unwrap_or_else(|| "未知错误".to_string());
        return json!({
            "success": false,
            "error": format!("NeoForge installer 失败（所有 Java 候选均失败）: {}", err_tail)
        });
    }
    shared::report_progress(progress, 92, "NeoForge 安装器执行完成，正在整理版本文件...");

    // 6. 定位 installer 生成的版本目录
    // NeoForge installer 创建的版本目录名可能因 installer 版本不同而变化
    let generated_dir = shared::versions_dir().join(&default_version_id);
    let generated_json = generated_dir.join(format!("{}.json", default_version_id));

    let final_version_id = if generated_json.exists() {
        // 默认路径存在
        if target_id != default_version_id {
            rename_version_dir(&default_version_id, &target_id);
        }
        target_id.clone()
    } else {
        // 在 versions 目录下查找 neoforge-* 或包含 neo_version 的目录
        let mut found_id: Option<String> = None;
        if let Ok(entries) = std::fs::read_dir(shared::versions_dir()) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    let json_path = shared::versions_dir().join(name).join(format!("{}.json", name));
                    if !json_path.exists() {
                        continue;
                    }
                    // 匹配规则：
                    // - 名字包含 neo_version（如 "1.21.1-NeoForge-21.1.1" 或 "neoforge-21.1.1"）
                    // - 名字包含 "neoforge"
                    if name.contains(neo_version) || name.to_lowercase().contains("neoforge") {
                        found_id = Some(name.to_string());
                        break;
                    }
                }
            }
        }

        match found_id {
            Some(found_id) => {
                eprintln!("[NeoForge] 找到生成的版本: {}", found_id);
                if found_id != target_id {
                    rename_version_dir(&found_id, &target_id);
                }
                target_id.clone()
            }
            None => {
                // 安装器 --installClient 模式只写 launcher profile，不生成独立版本目录。
                // 此时从安装器 JAR 内嵌的 version.json 里解出版本 JSON 手动落盘。
                eprintln!("[NeoForge] 未找到生成版本目录，尝试从 installer 提取 version.json");
                if shared::extract_installer_version_json(&installer_path, &target_id).is_none() {
                    let _ = std::fs::remove_file(&installer_path);
                    return json!({
                        "success": false,
                        "error": format!(
                            "NeoForge installer 完成但未找到版本 JSON（{}）",
                            generated_json.display()
                        )
                    });
                }
                eprintln!("[NeoForge] 已从 installer 提取版本 JSON: {}", target_id);
                target_id.clone()
            }
        }
    };

    // 7. 清理 installer
    let _ = std::fs::remove_file(&installer_path);

    // 8. 读取最终版本 JSON；若其仍带 inheritsFrom（依赖独立原版），则合并原版为独立版本
    let final_json = shared::versions_dir()
        .join(&final_version_id)
        .join(format!("{}.json", final_version_id));
    if !final_json.exists() {
        return json!({
            "success": false,
            "error": "NeoForge 安装完成但版本 JSON 不存在"
        });
    }

    let loader_json = match shared::read_version_json(&final_version_id) {
        Some(v) => v,
        None => {
            return json!({ "success": false, "error": "NeoForge 版本 JSON 读取失败" });
        }
    };

    // 若 installer 生成的版本中带继承字段，则合并原版内容，产出自含独立版本
    if loader_json.get("inheritsFrom").is_some() {
        eprintln!(
            "[NeoForge] 检测到继承式 JSON，合并原版 {} 产出独立版本",
            game_version
        );
        let merged_progress: Option<shared::BaseVersionProgress> = progress.map(|p| {
            let p: shared::LoaderProgress = p.clone();
            Box::new(move |pct: u32, msg: String| {
                // 安装器阶段已经到 92%，合并阶段的 0~100 映射到 92~99，避免进度回跳
                let mapped = 92 + (pct.min(100) as u64 * 7 / 100) as u32;
                p(mapped, &msg)
            }) as shared::BaseVersionProgress
        });
        match shared::install_merged_loader(game_version, &final_version_id, &loader_json, merged_progress).await {
            Ok(_) => {
                eprintln!("[NeoForge] 合并式安装完成: {}", final_version_id);
            }
            Err(e) => {
                eprintln!("[NeoForge] 合并失败: {}", e);
                return json!({ "success": false, "error": e });
            }
        }
    } else {
        eprintln!("[NeoForge] JSON 已是独立版本，无需合并: {}", final_version_id);
    }

    // 9. 清理不再被引用的原版目录（安装器只把原版作为 patch 输入，安装后目标版本自含）
    if !game_version.is_empty() && game_version != final_version_id {
        shared::cleanup_orphan_vanilla(game_version);
    }

    eprintln!("[NeoForge] 安装完成: {}", final_version_id);
    json!({
        "success": true,
        "versionId": final_version_id
    })
}

/// 重命名版本目录（包括目录名和 JSON 文件名，并更新 JSON 中的 id 字段）
/// 委托给 shared::normalize_version_dir，处理 Windows 大小写视为同一目录的问题
fn rename_version_dir(old_id: &str, new_id: &str) {
    let old_dir = shared::versions_dir().join(old_id);
    let new_dir = shared::versions_dir().join(new_id);
    shared::normalize_version_dir(&old_dir, old_id, &new_dir, new_id);
}

/// 把安装器内 install_profile.json / version.json 的官方 Maven 地址改写为 BMCLAPI 镜像
fn patch_installer_mirrors(installer_path: &std::path::Path) -> Result<(), String> {
    use std::io::{Read, Write};

    let entries: Vec<(String, Vec<u8>)> = {
        let file = std::fs::File::open(installer_path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        let mut out = Vec::with_capacity(archive.len());
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name().to_string();
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
            out.push((name, buf));
        }
        out
    };

    let tmp_path = installer_path.with_extension("mirror.tmp");
    {
        let out_file = std::fs::File::create(&tmp_path).map_err(|e| e.to_string())?;
        let mut writer = zip::ZipWriter::new(out_file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, buf) in entries {
            let data = if name == "install_profile.json" || name == "version.json" {
                let text = String::from_utf8_lossy(&buf)
                    .replace(
                        "https://maven.neoforged.net/releases/",
                        "https://bmclapi2.bangbang93.com/maven/",
                    )
                    .replace(
                        "https://maven.minecraftforge.net/",
                        "https://bmclapi2.bangbang93.com/maven/",
                    )
                    .replace(
                        "https://libraries.minecraft.net/",
                        "https://bmclapi2.bangbang93.com/maven/",
                    );
                text.into_bytes()
            } else {
                buf
            };
            // 目录条目对 JAR 有效性无影响，跳过以避免不同 zip 版本对目录命名的差异
            if name.ends_with('/') {
                continue;
            }
            writer
                .start_file(name, options)
                .map_err(|e| e.to_string())?;
            writer.write_all(&data).map_err(|e| e.to_string())?;
        }
        writer.finish().map_err(|e| e.to_string())?;
    }

    std::fs::remove_file(installer_path).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp_path, installer_path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neoforge_version_maps_to_target_game() {
        assert_eq!(neoforge_target_game("21.1.200").as_deref(), Some("1.21.1"));
        assert_eq!(neoforge_target_game("26.3.0.115").as_deref(), Some("26.3"));
        assert_eq!(
            neoforge_target_game("1.20.1-47.1.99").as_deref(),
            Some("1.20.1")
        );
        assert_eq!(
            neoforge_target_game("0.25w14craftmine.3-beta").as_deref(),
            Some("25w14craftmine")
        );
        assert_eq!(
            neoforge_target_game("26.1.0.0-alpha.1+snapshot-1").as_deref(),
            Some("26.1-snapshot-1")
        );
    }

    #[test]
    fn neoforge_versions_sort_newest_first() {
        assert!(neoforge_sort_key("26.3.0.115") > neoforge_sort_key("26.3.0.99"));
        assert!(neoforge_sort_key("21.1.267") > neoforge_sort_key("21.1.99"));
    }
}
