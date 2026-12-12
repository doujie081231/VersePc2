//! plugin_policy.rs - 插件权限策略中心
//!
//! 集中保存每个插件的授权（network / native_exec / storage / open_external /
//! notifications）、操作审计，以及两个需要宿主代理的能力：
//!   - 插件专属数据目录（storage）
//!   - 带域名白名单的 HTTP 请求（network）
//!
//! 说明：插件脚本仍运行在启动器同一个 WebView 里，JS 层无法真正沙箱化；
//! 这里能做的是把「宿主命令」变成必须授权的硬边界。提权（granted=true）
//! 一律弹系统原生确认框，撤销则立即生效，避免插件静默给自己加权限。

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use crate::plugins;

const POLICY_FILE: &str = ".policy.json";
const DATA_DIR: &str = ".data";
const AUDIT_LIMIT: usize = 300;
const DATA_MAX_BYTES: usize = 1024 * 1024;
const HTTP_MAX_BODY: usize = 1024 * 1024;
const HTTP_MAX_RESPONSE: usize = 5 * 1024 * 1024;

const GRANT_KEYS: [&str; 5] = [
    "network",
    "native_exec",
    "storage",
    "open_external",
    "notifications",
];

static POLICY_LOCK: Mutex<()> = Mutex::new(());
static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn lock() -> std::sync::MutexGuard<'static, ()> {
    POLICY_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn now() -> u64 {
    crate::utils::now_millis()
}

fn policy_path() -> PathBuf {
    plugins::plugins_root().join(POLICY_FILE)
}

fn empty_policy() -> Value {
    json!({ "version": 1, "plugins": {}, "audit": [] })
}

fn normalize(policy: &mut Value) {
    if !policy.is_object() {
        *policy = empty_policy();
    }
    let Some(obj) = policy.as_object_mut() else { return };
    obj.entry("version").or_insert(json!(1));
    if !obj.get("plugins").map(Value::is_object).unwrap_or(false) {
        obj.insert("plugins".to_string(), json!({}));
    }
    if !obj.get("audit").map(Value::is_array).unwrap_or(false) {
        obj.insert("audit".to_string(), json!([]));
    }
}

fn load_policy() -> Value {
    match std::fs::read_to_string(policy_path()) {
        Ok(text) => {
            let mut value: Value = serde_json::from_str(text.trim_start_matches('\u{FEFF}'))
                .unwrap_or_else(|_| empty_policy());
            normalize(&mut value);
            value
        }
        Err(_) => empty_policy(),
    }
}

fn save_policy(policy: &Value) {
    let path = policy_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, serde_json::to_string_pretty(policy).unwrap_or_default()).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

fn ptr(id: &str, rest: &str) -> String {
    format!(
        "/plugins/{}/{}",
        id.replace('~', "~0").replace('/', "~1"),
        rest
    )
}

fn manifest_permissions(id: &str) -> Value {
    std::fs::read_to_string(plugins::plugin_dir(id).join("plugin.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(text.trim_start_matches('\u{FEFF}')).ok())
        .and_then(|m| m.get("permissions").cloned())
        .unwrap_or_else(|| json!({}))
}

fn default_grants(id: &str, perms: &Value) -> Value {
    json!({
        "network": perms.get("network").and_then(Value::as_bool).unwrap_or(false),
        "native_exec": plugins::has_native_exec_grant(id),
        "storage": false,
        "open_external": true,
        "notifications": true,
    })
}

/// 确保策略文件里有该插件条目；返回是否是本次新建的。
fn ensure_entry(policy: &mut Value, id: &str) -> bool {
    normalize(policy);
    let Some(obj) = policy.get_mut("plugins").and_then(Value::as_object_mut) else {
        return false;
    };
    if obj.contains_key(id) {
        return false;
    }
    let perms = manifest_permissions(id);
    obj.insert(
        id.to_string(),
        json!({ "grants": default_grants(id, &perms), "updatedAt": now() }),
    );
    true
}

fn grants_of(policy: &Value, id: &str) -> Value {
    policy
        .pointer(&ptr(id, "grants"))
        .cloned()
        .unwrap_or_else(|| json!({}))
}

fn grant_value(policy: &Value, id: &str, key: &str) -> bool {
    policy
        .pointer(&ptr(id, &format!("grants/{key}")))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn push_audit(
    policy: &mut Value,
    id: &str,
    action: &str,
    target: &str,
    allowed: bool,
    detail: &str,
) {
    let Some(arr) = policy.get_mut("audit").and_then(Value::as_array_mut) else {
        return;
    };
    arr.push(json!({
        "at": now(),
        "pluginId": id,
        "action": action,
        "target": target,
        "allowed": allowed,
        "detail": detail,
    }));
    if arr.len() > AUDIT_LIMIT {
        let cut = arr.len() - AUDIT_LIMIT;
        arr.drain(0..cut);
    }
}

/// 供其它模块（如 plugin_exec）写审计。
pub fn record_audit(id: &str, action: &str, target: &str, allowed: bool, detail: &str) {
    let _guard = lock();
    let mut policy = load_policy();
    push_audit(&mut policy, id, action, target, allowed, detail);
    save_policy(&policy);
}

/// 插件是否被允许使用某项能力。native_exec 仍以 .grants.json 为准。
pub fn policy_allows(id: &str, key: &str) -> bool {
    if !plugins::valid_plugin_id(id) || !GRANT_KEYS.contains(&key) {
        return false;
    }
    if key == "native_exec" {
        return plugins::can_native_exec(id);
    }
    let _guard = lock();
    let mut policy = load_policy();
    let created = ensure_entry(&mut policy, id);
    let allowed = grant_value(&policy, id, key);
    if created {
        save_policy(&policy);
    }
    allowed
}

fn grant_label(key: &str) -> String {
    match key {
        "network" => "网络访问（宿主代理 HTTP）".to_string(),
        "native_exec" => "执行外部程序".to_string(),
        "storage" => "插件数据存储".to_string(),
        "open_external" => "打开外部链接".to_string(),
        "notifications" => "发送通知".to_string(),
        _ => key.to_string(),
    }
}

async fn confirm_grant(app: &tauri::AppHandle, id: &str, key: &str) -> bool {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

    let name = plugins::plugin_list()
        .get("plugins")
        .and_then(Value::as_array)
        .and_then(|list| {
            list.iter()
                .find(|p| p.get("id").and_then(Value::as_str) == Some(id))
                .and_then(|p| p.get("name").and_then(Value::as_str))
                .map(str::to_string)
        })
        .unwrap_or_else(|| id.to_string());
    let message = format!(
        "插件「{}」（{}）请求授予「{}」权限。\n\n\
         插件脚本运行在启动器进程内，JS 无法提供真正的沙箱隔离，请只在你信任该插件时允许。",
        name,
        id,
        grant_label(key)
    );
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title("插件权限确认")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "允许".to_string(),
            "拒绝".to_string(),
        ))
        .show(move |yes| {
            let _ = tx.send(yes);
        });
    rx.await.unwrap_or(false)
}

/// 读取权限策略。plugin_id 为空时返回全部已安装插件。
#[tauri::command]
pub fn plugin_policy_get(plugin_id: Option<String>) -> Value {
    let _guard = lock();
    let mut policy = load_policy();
    let id = plugin_id.unwrap_or_default();
    if !id.trim().is_empty() {
        if !plugins::valid_plugin_id(&id) {
            return json!({ "ok": false, "error": "非法插件 id" });
        }
        let created = ensure_entry(&mut policy, &id);
        let grants = grants_of(&policy, &id);
        if created {
            save_policy(&policy);
        }
        let manifest = plugins::plugin_list()
            .get("plugins")
            .and_then(Value::as_array)
            .and_then(|list| {
                list.iter()
                    .find(|p| p.get("id").and_then(Value::as_str) == Some(&id))
                    .cloned()
            })
            .unwrap_or_else(|| json!({}));
        return json!({
            "ok": true,
            "plugin": {
                "id": id,
                "name": manifest.get("name").cloned().unwrap_or_else(|| json!(id)),
                "version": manifest.get("version").cloned().unwrap_or_else(|| json!("")),
                "permissions": manifest.get("permissions").cloned().unwrap_or_else(|| json!({})),
                "grants": grants,
            }
        });
    }

    let installed = plugins::plugin_list();
    let mut out = Vec::new();
    let mut changed = false;
    for item in installed
        .get("plugins")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if !plugins::valid_plugin_id(&id) {
            continue;
        }
        changed |= ensure_entry(&mut policy, &id);
        out.push(json!({
            "id": id,
            "name": item.get("name").cloned().unwrap_or_else(|| json!("")),
            "version": item.get("version").cloned().unwrap_or_else(|| json!("")),
            "permissions": item.get("permissions").cloned().unwrap_or_else(|| json!({})),
            "grants": grants_of(&policy, item.get("id").and_then(Value::as_str).unwrap_or("")),
        }));
    }
    if changed {
        save_policy(&policy);
    }
    json!({ "ok": true, "plugins": out })
}

/// 授予/撤销一项权限。授予会弹系统原生确认框，撤销立即生效。
#[tauri::command]
pub async fn plugin_policy_set(
    app: tauri::AppHandle,
    plugin_id: String,
    grant: String,
    granted: bool,
) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) {
        return json!({ "ok": false, "error": "非法插件 id" });
    }
    if !GRANT_KEYS.contains(&grant.as_str()) {
        return json!({ "ok": false, "error": "未知权限" });
    }
    if grant == "native_exec"
        && granted
        && !plugins::plugin_declares_native_exec(&plugin_id)
    {
        return json!({ "ok": false, "error": "插件清单未声明 native:exec" });
    }

    if granted {
        let allowed = confirm_grant(&app, &plugin_id, &grant).await;
        if !allowed {
            record_audit(&plugin_id, &format!("grant:{grant}"), "denied", false, "");
            return json!({ "ok": false, "denied": true, "error": "用户拒绝授权" });
        }
    }

    let _guard = lock();
    let mut policy = load_policy();
    ensure_entry(&mut policy, &plugin_id);
    if let Some(entry) = policy
        .get_mut("plugins")
        .and_then(Value::as_object_mut)
        .and_then(|obj| obj.get_mut(&plugin_id))
    {
        entry["grants"][grant.as_str()] = json!(granted);
        entry["updatedAt"] = json!(now());
    }
    if grant == "native_exec" {
        plugins::set_native_exec_grant(&plugin_id, granted);
    }
    push_audit(
        &mut policy,
        &plugin_id,
        &format!("grant:{grant}"),
        if granted { "允许" } else { "撤销" },
        granted,
        "",
    );
    let grants = grants_of(&policy, &plugin_id);
    save_policy(&policy);
    json!({ "ok": true, "grants": grants })
}

/// 撤销一个插件的全部权限。
#[tauri::command]
pub fn plugin_policy_reset(plugin_id: String) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) {
        return json!({ "ok": false, "error": "非法插件 id" });
    }
    let _guard = lock();
    let mut policy = load_policy();
    ensure_entry(&mut policy, &plugin_id);
    let mut grants = serde_json::Map::new();
    for key in GRANT_KEYS {
        grants.insert(key.to_string(), json!(false));
    }
    if let Some(entry) = policy
        .get_mut("plugins")
        .and_then(Value::as_object_mut)
        .and_then(|obj| obj.get_mut(&plugin_id))
    {
        entry["grants"] = Value::Object(grants);
        entry["updatedAt"] = json!(now());
    }
    plugins::set_native_exec_grant(&plugin_id, false);
    push_audit(&mut policy, &plugin_id, "reset", "全部权限", false, "");
    let out = grants_of(&policy, &plugin_id);
    save_policy(&policy);
    json!({ "ok": true, "grants": out })
}

/// 审计日志，按时间倒序。
#[tauri::command]
pub fn plugin_audit_list(limit: Option<usize>) -> Value {
    let _guard = lock();
    let policy = load_policy();
    let take = limit.unwrap_or(100).clamp(1, AUDIT_LIMIT);
    let mut rows = policy
        .get("audit")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    rows.reverse();
    rows.truncate(take);
    json!({ "ok": true, "rows": rows })
}

#[tauri::command]
pub fn plugin_audit_clear() -> Value {
    let _guard = lock();
    let mut policy = load_policy();
    policy["audit"] = json!([]);
    save_policy(&policy);
    json!({ "ok": true })
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key != "."
        && key != ".."
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn data_dir(id: &str) -> PathBuf {
    plugins::plugins_root().join(DATA_DIR).join(id)
}

fn require_storage(id: &str, action: &str) -> Option<Value> {
    if policy_allows(id, "storage") {
        return None;
    }
    record_audit(id, "storage", action, false, "未授权");
    Some(json!({ "ok": false, "error": "插件未获得 storage 授权" }))
}

#[tauri::command]
pub fn plugin_data_list(plugin_id: String) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) {
        return json!({ "ok": false, "error": "非法插件 id" });
    }
    if let Some(err) = require_storage(&plugin_id, "list") {
        return err;
    }
    let dir = data_dir(&plugin_id);
    let mut keys = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(stem) = name.strip_suffix(".json") {
                keys.push(stem.to_string());
            }
        }
    }
    keys.sort();
    json!({ "ok": true, "keys": keys })
}

#[tauri::command]
pub fn plugin_data_read(plugin_id: String, key: String) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) || !valid_key(&key) {
        return json!({ "ok": false, "error": "非法参数" });
    }
    if let Some(err) = require_storage(&plugin_id, "read") {
        return err;
    }
    let path = data_dir(&plugin_id).join(format!("{key}.json"));
    let data = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
    json!({ "ok": true, "key": key, "data": data })
}

#[tauri::command]
pub fn plugin_data_write(plugin_id: String, key: String, data: Value) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) || !valid_key(&key) {
        return json!({ "ok": false, "error": "非法参数" });
    }
    if let Some(err) = require_storage(&plugin_id, "write") {
        return err;
    }
    let bytes = match serde_json::to_vec(&data) {
        Ok(b) => b,
        Err(e) => return json!({ "ok": false, "error": format!("序列化失败: {e}") }),
    };
    if bytes.len() > DATA_MAX_BYTES {
        return json!({ "ok": false, "error": "数据超过 1 MB 限制" });
    }
    let dir = data_dir(&plugin_id);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json!({ "ok": false, "error": format!("创建目录失败: {e}") });
    }
    let path = dir.join(format!("{key}.json"));
    let tmp = dir.join(format!(".{key}.json.tmp"));
    if let Err(e) = std::fs::write(&tmp, &bytes) {
        return json!({ "ok": false, "error": format!("写入失败: {e}") });
    }
    if let Err(e) = std::fs::rename(&tmp, &path) {
        let _ = std::fs::remove_file(&tmp);
        return json!({ "ok": false, "error": format!("写入失败: {e}") });
    }
    json!({ "ok": true, "key": key, "size": bytes.len() })
}

#[tauri::command]
pub fn plugin_data_delete(plugin_id: String, key: String) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) || !valid_key(&key) {
        return json!({ "ok": false, "error": "非法参数" });
    }
    if let Some(err) = require_storage(&plugin_id, "delete") {
        return err;
    }
    let path = data_dir(&plugin_id).join(format!("{key}.json"));
    match std::fs::remove_file(&path) {
        Ok(()) => json!({ "ok": true }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": format!("删除失败: {e}") }),
    }
}

fn http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("VersePC2-plugin/1.0")
            .build()
            .expect("failed to build plugin http client")
    })
}

fn allowed_hosts(id: &str) -> Vec<String> {
    manifest_permissions(id)
        .get("networkHosts")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn host_allowed(host: &str, allow: &[String]) -> bool {
    if allow.is_empty() {
        return true;
    }
    let host = host.to_lowercase();
    allow.iter().any(|pattern| {
        if let Some(suffix) = pattern.strip_prefix("*.") {
            host == suffix || host.ends_with(&format!(".{suffix}"))
        } else {
            host == *pattern
        }
    })
}

fn is_local_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "::1" | "[::1]")
}

/// 宿主代理 HTTP：要求 network 授权，https；http 只允许本机。
#[tauri::command]
pub async fn plugin_http_request(
    plugin_id: String,
    method: String,
    url: String,
    headers: Option<Value>,
    body: Option<String>,
) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) {
        return json!({ "ok": false, "error": "非法插件 id" });
    }
    if !policy_allows(&plugin_id, "network") {
        record_audit(&plugin_id, "http", &url, false, "未授权");
        return json!({ "ok": false, "error": "插件未获得 network 授权" });
    }
    let method = method.trim().to_uppercase();
    if !matches!(
        method.as_str(),
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"
    ) {
        return json!({ "ok": false, "error": "不支持的 HTTP 方法" });
    }
    let parsed = match reqwest::Url::parse(&url) {
        Ok(u) => u,
        Err(_) => return json!({ "ok": false, "error": "URL 格式不正确" }),
    };
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return json!({ "ok": false, "error": "只允许 http/https" });
    }
    let host = parsed.host_str().unwrap_or("").to_string();
    if scheme == "http" && !is_local_host(&host) {
        return json!({ "ok": false, "error": "非本机地址必须使用 https" });
    }
    let allow = allowed_hosts(&plugin_id);
    if !host_allowed(&host, &allow) {
        record_audit(&plugin_id, "http", &url, false, "域名不在白名单");
        return json!({ "ok": false, "error": format!("域名 {host} 不在插件声明的白名单内") });
    }
    let body_text = body.unwrap_or_default();
    if body_text.len() > HTTP_MAX_BODY {
        return json!({ "ok": false, "error": "请求体超过 1 MB 限制" });
    }

    let mut request = http_client().request(
        reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET),
        parsed.clone(),
    );
    if let Some(Value::Object(map)) = headers {
        for (name, value) in map.iter().take(50) {
            if let (Ok(hname), Some(hval)) = (
                reqwest::header::HeaderName::from_bytes(name.as_bytes()),
                value.as_str(),
            ) && let Ok(hvalue) = reqwest::header::HeaderValue::from_str(hval)
            {
                request = request.header(hname, hvalue);
            }
        }
    }
    if !body_text.is_empty() {
        request = request.body(body_text);
    }

    let resp = match request.send().await {
        Ok(r) => r,
        Err(e) => {
            record_audit(&plugin_id, "http", &format!("{method} {host}"), false, &e.to_string());
            return json!({ "ok": false, "error": format!("请求失败: {e}") });
        }
    };
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    if resp.content_length().unwrap_or(0) as usize > HTTP_MAX_RESPONSE {
        record_audit(&plugin_id, "http", &format!("{method} {host}"), false, "响应过大");
        return json!({ "ok": false, "error": "响应超过 5 MB 限制" });
    }
    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => return json!({ "ok": false, "error": format!("读取响应失败: {e}") }),
    };
    let truncated = bytes.len() > HTTP_MAX_RESPONSE;
    let slice = if truncated {
        &bytes[..HTTP_MAX_RESPONSE]
    } else {
        &bytes[..]
    };
    let text = String::from_utf8_lossy(slice).to_string();
    record_audit(&plugin_id, "http", &format!("{method} {host}"), true, &status.to_string());
    json!({
        "ok": true,
        "status": status,
        "contentType": content_type,
        "body": text,
        "truncated": truncated,
    })
}

/// 宿主代理打开外链：要求 open_external 授权，只允许 http/https/mailto。
#[tauri::command]
pub fn plugin_open_external(plugin_id: String, url: String) -> Value {
    if !plugins::valid_plugin_id(&plugin_id) {
        return json!({ "ok": false, "error": "非法插件 id" });
    }
    if !policy_allows(&plugin_id, "open_external") {
        record_audit(&plugin_id, "open_external", &url, false, "未授权");
        return json!({ "ok": false, "error": "插件未获得 open_external 授权" });
    }
    if !url.starts_with("http://") && !url.starts_with("https://") && !url.starts_with("mailto:") {
        return json!({ "ok": false, "error": "只允许 http/https/mailto 链接" });
    }
    match open::that(&url) {
        Ok(()) => {
            record_audit(&plugin_id, "open_external", &url, true, "");
            json!({ "ok": true })
        }
        Err(e) => {
            record_audit(&plugin_id, "open_external", &url, false, &e.to_string());
            json!({ "ok": false, "error": format!("打开失败: {e}") })
        }
    }
}
