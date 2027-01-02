// ScouterBird desktop shell (Tauri 2).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager, LogicalSize, PhysicalPosition, Size};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use std::{collections::{HashMap, VecDeque}, io::Read, sync::{Condvar, Mutex}, thread, time::{Duration, Instant}};
use tauri::Emitter;
use tiny_http::{Header, Method, Response, Server, StatusCode};
use keyring::Entry;
use sha2::Digest;

const BRIDGE_SERVICE: &str = "app.scouterbird.desktop";
const BRIDGE_USER: &str = "browser-bridge-token";
const NATIVE_HOST_NAME: &str = "app.scouterbird.browser";
const EXTENSION_ID: &str = "pcbccafkdnhndbjmbcpfiolbeieaplll";


struct BrowserBridgeData {
    commands: VecDeque<serde_json::Value>,
    results: HashMap<String, serde_json::Value>,
    seen_events: VecDeque<String>,
    completed_commands: VecDeque<String>,
}
struct BrowserBridgeState {
    data: Mutex<BrowserBridgeData>,
    changed: Condvar,
    path: std::path::PathBuf,
    session_id: String,
}
impl BrowserBridgeState {
    fn new(path: std::path::PathBuf) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Could not create browser bridge data folder: {e}"))?;
        }
        let temporary = path.with_extension("json.tmp");
        if !path.exists() && temporary.exists() {
            std::fs::rename(&temporary, &path).map_err(|e| format!("Could not recover browser bridge journal: {e}"))?;
        }
        let mut data = BrowserBridgeData { commands: VecDeque::new(), results: HashMap::new(), seen_events: VecDeque::new(), completed_commands: VecDeque::new() };
        if path.exists() {
            let raw = std::fs::read(&path).map_err(|e| format!("Could not read browser bridge journal: {e}"))?;
            let value: serde_json::Value = serde_json::from_slice(&raw).map_err(|e| format!("Browser bridge journal is invalid: {e}"))?;
            data.commands = value.get("commands").and_then(|v| v.as_array()).cloned().unwrap_or_default().into();
            if let Some(results) = value.get("results").and_then(|v| v.as_object()) {
                data.results = results.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            }
            data.seen_events = value.get("seenEvents").and_then(|v| v.as_array()).map(|items| {
                items.iter().filter_map(|item| item.as_str().map(str::to_string)).collect()
            }).unwrap_or_default();
            data.completed_commands = value.get("completedCommands").and_then(|v| v.as_array()).map(|items| {
                items.iter().filter_map(|item| item.as_str().map(str::to_string)).collect()
            }).unwrap_or_default();
            let result_expiry = now_millis().saturating_sub(24 * 60 * 60 * 1000);
            data.results.retain(|_, result| result.get("createdAt").and_then(|v| v.as_u64()).unwrap_or(0) >= result_expiry);
        }
        Ok(Self { data: Mutex::new(data), changed: Condvar::new(), path, session_id: uuid::Uuid::new_v4().to_string() })
    }

    fn persist(&self, data: &BrowserBridgeData) -> Result<(), String> {
        let results: serde_json::Map<String, serde_json::Value> = data.results.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
        let value = serde_json::json!({
            "version": 1,
            "commands": data.commands,
            "results": results,
            "seenEvents": data.seen_events,
            "completedCommands": data.completed_commands
        });
        let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
        let temporary = self.path.with_extension("json.tmp");
        {
            use std::io::Write;
            let mut file = std::fs::File::create(&temporary).map_err(|e| format!("Could not write browser bridge journal: {e}"))?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
        }
        if self.path.exists() {
            std::fs::remove_file(&self.path).map_err(|e| format!("Could not replace browser bridge journal: {e}"))?;
        }
        std::fs::rename(&temporary, &self.path).map_err(|e| format!("Could not commit browser bridge journal: {e}"))
    }

    fn session_id(&self) -> &str { &self.session_id }

    fn enqueue(&self, command: serde_json::Value) -> Result<(), String> {
        let mut data = self.data.lock().map_err(|_| "Browser command queue is unavailable")?;
        if data.commands.len() >= 200 { return Err("The browser command queue is full. Wait for the browser companion to reconnect.".into()); }
        data.commands.push_back(command);
        self.persist(&data)?;
        self.changed.notify_all();
        Ok(())
    }

    fn lease_next(&self, client_id: &str, now_ms: u64) -> Result<Option<serde_json::Value>, String> {
        let mut data = self.data.lock().map_err(|_| "Browser command queue is unavailable")?;
        let Some(command) = data.commands.iter_mut().find(|command| {
            let target_matches = command.get("targetClientId").and_then(|v| v.as_str()).map(|target| target == client_id).unwrap_or(true);
            target_matches && command.get("leaseUntil").and_then(|v| v.as_u64()).unwrap_or(0) <= now_ms
        }) else {
            return Ok(None);
        };
        let id = command.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let action = command.get("action").cloned().unwrap_or(serde_json::Value::Null);
        let tab_id = command.get("tabId").cloned().unwrap_or(serde_json::Value::Null);
        let tab_ids = command.get("tabIds").cloned().unwrap_or(serde_json::Value::Null);
        let goal = command.get("goal").cloned().unwrap_or(serde_json::Value::Null);
        let attempts = command.get("attempts").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        if let Some(object) = command.as_object_mut() {
            object.insert("attempts".into(), serde_json::json!(attempts));
            object.insert("leaseUntil".into(), serde_json::json!(now_ms + 45_000));
            object.insert("leaseOwner".into(), serde_json::json!(client_id));
        }
        self.persist(&data)?;
        Ok(Some(serde_json::json!({"id":id,"action":action,"tabId":tab_id,"tabIds":tab_ids,"goal":goal,"attempt":attempts})))
    }

    fn complete(&self, id: &str, result: serde_json::Value) -> Result<bool, String> {
        let mut data = self.data.lock().map_err(|_| "Browser command queue is unavailable")?;
        if !data.commands.iter().any(|command| command.get("id").and_then(|v| v.as_str()) == Some(id)) {
            return Ok(data.completed_commands.iter().any(|completed| completed == id));
        }
        data.commands.retain(|command| command.get("id").and_then(|v| v.as_str()) != Some(id));
        data.completed_commands.push_back(id.to_string());
        while data.completed_commands.len() > 2_000 { data.completed_commands.pop_front(); }
        data.results.insert(id.to_string(), serde_json::json!({"value":result,"createdAt":now_millis()}));
        while data.results.len() > 200 {
            let oldest = data.results.iter().min_by_key(|(_, value)| value.get("createdAt").and_then(|v| v.as_u64()).unwrap_or(0)).map(|(key, _)| key.clone());
            if let Some(key) = oldest { data.results.remove(&key); } else { break; }
        }
        self.persist(&data)?;
        self.changed.notify_all();
        Ok(true)
    }

    fn wait_for_result(&self, id: &str, timeout: Duration) -> Result<serde_json::Value, String> {
        let deadline = Instant::now() + timeout;
        let mut data = self.data.lock().map_err(|_| "Browser command queue is unavailable")?;
        loop {
            if let Some(stored) = data.results.remove(id) {
                let result = stored.get("value").cloned().unwrap_or(serde_json::Value::Null);
                self.persist(&data)?;
                return Ok(result);
            }
            let now = Instant::now();
            if now >= deadline {
                data.commands.retain(|command| command.get("id").and_then(|v| v.as_str()) != Some(id));
                if !data.completed_commands.iter().any(|completed| completed == id) {
                    data.completed_commands.push_back(id.to_string());
                    while data.completed_commands.len() > 2_000 { data.completed_commands.pop_front(); }
                }
                self.persist(&data)?;
                return Err("Timed out waiting for the ScouterBird browser extension to complete the desktop command. The desktop command was queued, but the extension did not return a result through the local HTTP bridge. Check that the extension is enabled and its service worker has no connection error, then restart the browser extension and desktop app.".into());
            }
            let (next, wait) = self.changed.wait_timeout(data, deadline - now)
                .map_err(|_| "Browser command queue is unavailable")?;
            data = next;
            if wait.timed_out() && !data.results.contains_key(id) {
                data.commands.retain(|command| command.get("id").and_then(|v| v.as_str()) != Some(id));
                if !data.completed_commands.iter().any(|completed| completed == id) {
                    data.completed_commands.push_back(id.to_string());
                    while data.completed_commands.len() > 2_000 { data.completed_commands.pop_front(); }
                }
                self.persist(&data)?;
                return Err("Timed out waiting for the ScouterBird browser extension. The desktop queued the request, but no extension client returned a result. Confirm the ScouterBird extension is enabled, then open chrome://extensions (or edge://extensions), inspect the ScouterBird service worker for errors, and reload the extension. The current connection uses the local HTTP bridge, not Native Messaging.".into());
            }
        }
    }

    fn deliver_event<F>(&self, id: &str, deliver: F) -> Result<bool, String>
    where F: FnOnce() -> Result<(), String> {
        let mut data = self.data.lock().map_err(|_| "Browser event queue is unavailable")?;
        if data.seen_events.iter().any(|seen| seen == id) { return Ok(false); }
        deliver()?;
        data.seen_events.push_back(id.to_string());
        while data.seen_events.len() > 2_000 { data.seen_events.pop_front(); }
        self.persist(&data)?;
        Ok(true)
    }
}

fn now_millis() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn respond_json(request: tiny_http::Request, status: u16, value: &serde_json::Value) {
    let body = serde_json::to_string(value).unwrap_or_else(|_| r#"{"ok":false}"#.into());
    respond(request, status, &body);
}

fn bridge_token() -> Result<String, String> {
    let entry = Entry::new(BRIDGE_SERVICE, BRIDGE_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(token) if token.len() >= 64 => Ok(token),
        Ok(_) => Err("Stored browser bridge credential is invalid".into()),
        Err(keyring::Error::NoEntry) => {
            let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
            entry.set_password(&token).map_err(|e| e.to_string())?;
            Ok(token)
        }
        Err(error) => Err(error.to_string()),
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() { return false; }
    left.iter().zip(right.iter()).fold(0u8, |diff, (a, b)| diff | (*a ^ *b)) == 0
}

fn respond(request: tiny_http::Request, status: u16, body: &str) {
    let mut response = Response::from_string(body).with_status_code(StatusCode(status));
    for (name, value) in [
        (b"Content-Type".as_slice(), b"application/json".as_slice()),
        (b"Access-Control-Allow-Origin".as_slice(), b"chrome-extension://pcbccafkdnhndbjmbcpfiolbeieaplll".as_slice()),
        (b"Access-Control-Allow-Methods".as_slice(), b"GET, POST, OPTIONS".as_slice()),
        (b"Access-Control-Allow-Headers".as_slice(), b"Authorization, Content-Type".as_slice()),
        (b"Access-Control-Allow-Private-Network".as_slice(), b"true".as_slice()),
        (b"Vary".as_slice(), b"Origin".as_slice()),
    ] {
        if let Ok(header) = Header::from_bytes(name, value) { response.add_header(header); }
    }
    let _ = request.respond(response);
}

fn start_browser_context_server(app: tauri::AppHandle, token: String) {
    thread::spawn(move || {
        let server = match Server::http("127.0.0.1:17381") {
            Ok(server) => server,
            Err(error) => { eprintln!("ScouterBird browser bridge could not start: {error}"); return; }
        };
        for request in server.incoming_requests() {
            let app = app.clone();
            let expected = token.clone();
            thread::spawn(move || {
                let mut request = request;
                let origin = request.headers().iter()
                    .find(|header| header.field.equiv("Origin"))
                    .map(|header| header.value.as_str()).unwrap_or("");
                const EXTENSION_ORIGIN: &str = "chrome-extension://pcbccafkdnhndbjmbcpfiolbeieaplll";
                if matches!(request.method(), &Method::Options) {
                    if origin != EXTENSION_ORIGIN {
                        respond(request, 403, r#"{"ok":false,"error":"Untrusted browser origin"}"#);
                    } else {
                        respond(request, 204, "");
                    }
                    return;
                }
                if !origin.is_empty() && origin != EXTENSION_ORIGIN {
                    respond(request, 403, r#"{"ok":false,"error":"Untrusted browser origin"}"#);
                    return;
                }
                if matches!(request.method(), &Method::Post) && request.url() == "/browser-pair" {
                    if origin != EXTENSION_ORIGIN {
                        respond(request, 403, r#"{"ok":false,"error":"Browser pairing requires the ScouterBird extension"}"#);
                    } else {
                        respond_json(request, 200, &serde_json::json!({"ok":true,"token":expected}));
                    }
                    return;
                }
                let authorization = request.headers().iter()
                    .find(|header| header.field.equiv("Authorization"))
                    .map(|header| header.value.as_str()).unwrap_or("");
                let expected_header = format!("Bearer {expected}");
                if !constant_time_eq(authorization.as_bytes(), expected_header.as_bytes()) {
                    respond(request, 401, r#"{"ok":false,"error":"Unauthorized browser companion"}"#);
                    return;
                }
                if matches!(request.method(), &Method::Get) && request.url() == "/health" {
                    respond(request, 200, r#"{"ok":true,"service":"scouterbird-browser-bridge"}"#);
                    return;
                }
                if !matches!(request.method(), &Method::Post)
                    || !["/browser-context", "/browser-tabs", "/browser-command-poll", "/browser-command-result"].contains(&request.url()) {
                    respond(request, 404, r#"{"ok":false,"error":"Not found"}"#);
                    return;
                }
                let route = request.url().to_string();
                let mut body = String::new();
                let read_result = request.as_reader().take(4 * 1024 * 1024 + 1).read_to_string(&mut body);
                if read_result.is_err() || body.len() > 4 * 1024 * 1024 {
                    respond(request, 413, r#"{"ok":false,"error":"Context payload too large"}"#);
                    return;
                }
                let payload: serde_json::Value = match serde_json::from_str(&body) {
                    Ok(value) => value,
                    Err(_) => { respond(request, 400, r#"{"ok":false,"error":"Invalid context payload"}"#); return; }
                };
                if route == "/browser-command-poll" {
                    let client_id = payload.get("clientId").and_then(|value| value.as_str()).unwrap_or("");
                    if client_id.is_empty() || client_id.len() > 100 {
                        respond(request, 400, r#"{"ok":false,"error":"Invalid browser client ID"}"#);
                        return;
                    }
                    match app.state::<BrowserBridgeState>().lease_next(client_id, now_millis()) {
                        Ok(command) => respond_json(request, 200, &serde_json::json!({"ok":true,"sessionId":app.state::<BrowserBridgeState>().session_id(),"command":command})),
                        Err(error) => respond(request, 503, &serde_json::json!({"ok":false,"error":error}).to_string()),
                    }
                    return;
                }
                if route == "/browser-command-result" {
                    let command_id = payload.get("commandId").and_then(|value| value.as_str()).unwrap_or("");
                    let result = payload.get("result").cloned().unwrap_or(serde_json::Value::Null);
                    if command_id.is_empty() || command_id.len() > 100 {
                        respond(request, 400, r#"{"ok":false,"error":"Invalid command ID"}"#);
                        return;
                    }
                    match app.state::<BrowserBridgeState>().complete(command_id, result) {
                        Ok(true) => respond(request, 200, r#"{"ok":true,"acknowledged":true}"#),
                        Ok(false) => respond(request, 404, r#"{"ok":false,"error":"Command is no longer pending"}"#),
                        Err(error) => respond(request, 503, &serde_json::json!({"ok":false,"error":error}).to_string()),
                    }
                    return;
                }
                if payload.get("tabs").and_then(|value| value.as_array()).is_none() {
                    respond(request, 400, r#"{"ok":false,"error":"No tab context provided"}"#);
                    return;
                }
                let event_id = payload.get("eventId").and_then(|value| value.as_str()).unwrap_or("").to_string();
                if event_id.is_empty() || event_id.len() > 100 {
                    respond(request, 400, r#"{"ok":false,"error":"Missing browser event ID"}"#);
                    return;
                }
                // Own the deduplication key and clone the JSON payload so the
                // event closure does not move a value while it is borrowed.
                let event_payload = payload.clone();
                let delivery = if route == "/browser-tabs" {
                    app.state::<BrowserBridgeState>().deliver_event(&event_id, || {
                        app.emit("scouterbird://browser-tabs", event_payload).map_err(|e| e.to_string())
                    })
                } else {
                    app.state::<BrowserBridgeState>().deliver_event(&event_id, || {
                        app.emit("scouterbird://browser-context", event_payload).map_err(|e| e.to_string())
                    })
                };
                match delivery {
                    Ok(delivered) => {
                        if delivered && route == "/browser-context" { show_composer(&app); }
                        respond(request, 200, if delivered { r#"{"ok":true,"acknowledged":true}"# } else { r#"{"ok":true,"acknowledged":true,"duplicate":true}"# });
                    }
                    Err(_) => respond(request, 503, r#"{"ok":false,"error":"Desktop could not persist browser event"}"#),
                }
            });
        }
    });
}

fn install_native_messaging_host(app: &tauri::AppHandle) -> Result<(), String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    let host_path = resource_dir.join("resources").join("scouterbird-native-host.exe");
    #[cfg(target_os = "macos")]
    let host_path = resource_dir.join("resources").join("scouterbird-native-host");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    return Ok(());
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        if !host_path.is_file() {
            eprintln!("ScouterBird native messaging host is not bundled; browser pairing will be unavailable until installed.");
            return Ok(());
        }
        let manifest = serde_json::json!({
            "name": NATIVE_HOST_NAME,
            "description": "ScouterBird authenticated browser bridge",
            "path": host_path.to_string_lossy(),
            "type": "stdio",
            "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")]
        });
        #[cfg(target_os = "windows")]
        {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let manifest_dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("NativeMessaging");
            std::fs::create_dir_all(&manifest_dir).map_err(|e| e.to_string())?;
            let manifest_path = manifest_dir.join("scouterbird-browser-host.json");
            std::fs::write(&manifest_path, serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            for browser in ["Google\\Chrome", "Microsoft\\Edge"] {
                let (key, _) = hkcu.create_subkey(format!("Software\\{browser}\\NativeMessagingHosts\\{NATIVE_HOST_NAME}")).map_err(|e| e.to_string())?;
                key.set_value("", &manifest_path.to_string_lossy().to_string()).map_err(|e| e.to_string())?;
            }
        }
        #[cfg(target_os = "macos")]
        {
            let home = std::env::var_os("HOME").ok_or("Could not locate the current user's home folder")?;
            let home = std::path::PathBuf::from(home);
            for browser_dir in ["Google/Chrome", "Microsoft Edge"] {
                let manifest_dir = home.join("Library/Application Support").join(browser_dir).join("NativeMessagingHosts");
                std::fs::create_dir_all(&manifest_dir).map_err(|e| e.to_string())?;
                std::fs::write(manifest_dir.join(format!("{NATIVE_HOST_NAME}.json")), serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

fn place_composer_bottom_center(app: &tauri::AppHandle, win: &tauri::WebviewWindow) {
    if let Ok(cursor) = app.cursor_position() {
        if let Ok(Some(mon)) = app.monitor_from_point(cursor.x, cursor.y) {
            let area = mon.work_area();
            let size = win.outer_size().unwrap_or_default();
            let x = area.position.x + (area.size.width as i32 - size.width as i32) / 2;
            let y = area.position.y + area.size.height as i32 - size.height as i32 - 24;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
}

fn show_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    let _ = win.set_size(Size::Logical(LogicalSize::new(452.0, 144.0)));
    place_composer_bottom_center(app, &win);
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit("scouterbird://composer-visibility", serde_json::json!({"visible": true}));
}
fn hide_composer(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("composer") { let _ = win.hide(); }
    let _ = app.emit("scouterbird://composer-visibility", serde_json::json!({"visible": false}));
}
fn toggle_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if win.is_visible().unwrap_or(false) { hide_composer(app); } else { show_composer(app); }
}

#[tauri::command]
fn resize_composer(app: tauri::AppHandle, width: f64, height: f64) {
    let Some(win) = app.get_webview_window("composer") else { return };
    let width = width.clamp(360.0, 1200.0);
    let height = height.clamp(144.0, 900.0);
    let _ = win.set_size(Size::Logical(LogicalSize::new(width, height)));
    place_composer_bottom_center(&app, &win);
}

#[tauri::command]
fn set_composer_visible(app: tauri::AppHandle, visible: bool) {
    if visible { show_composer(&app); } else { hide_composer(&app); }
}

#[tauri::command]
fn get_gemini_api_key() -> Result<Option<String>, String> {
    let entry = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
    match entry.get_password() { Ok(value) => Ok(Some(value)), Err(keyring::Error::NoEntry) => Ok(None), Err(e) => Err(e.to_string()) }
}
#[tauri::command]
fn set_gemini_api_key(api_key: String) -> Result<(), String> {
    let value = api_key.trim(); if value.is_empty() || value.len() > 512 { return Err("Enter a valid Gemini API key.".into()); }
    Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?.set_password(value).map_err(|e| e.to_string())
}
#[tauri::command]
fn delete_gemini_api_key() -> Result<(), String> {
    let entry = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
    match entry.delete_credential() { Ok(()) | Err(keyring::Error::NoEntry) => Ok(()), Err(e) => Err(e.to_string()) }
}


fn provider_key_entry(provider_id: &str) -> Result<Entry, String> {
    let allowed = ["gemini", "grok", "openai", "anthropic", "deepseek", "groq", "mistral", "openrouter", "together", "openai-compatible"];
    if !allowed.contains(&provider_id) { return Err("Unsupported AI provider.".into()); }
    Entry::new("app.scouterbird.desktop", &format!("provider-{}-api-key", provider_id)).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_provider_api_key(provider_id: String) -> Result<Option<String>, String> {
    let entry = provider_key_entry(&provider_id)?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) if provider_id == "gemini" => {
            let legacy = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
            match legacy.get_password() { Ok(value) => Ok(Some(value)), Err(keyring::Error::NoEntry) => Ok(None), Err(e) => Err(e.to_string()) }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command]
fn set_provider_api_key(provider_id: String, api_key: String) -> Result<(), String> {
    let value = api_key.trim();
    if value.is_empty() || value.len() > 1024 { return Err("Enter a valid API key.".into()); }
    provider_key_entry(&provider_id)?.set_password(value).map_err(|e| e.to_string())
}
#[tauri::command]
fn delete_provider_api_key(provider_id: String) -> Result<(), String> {
    match provider_key_entry(&provider_id)?.delete_credential() { Ok(()) | Err(keyring::Error::NoEntry) => {}, Err(e) => return Err(e.to_string()) }
    if provider_id == "gemini" {
        let legacy = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
        match legacy.delete_credential() { Ok(()) | Err(keyring::Error::NoEntry) => {}, Err(e) => return Err(e.to_string()) }
    }
    Ok(())
}

#[tauri::command]
fn request_browser_action(
    state: tauri::State<'_, BrowserBridgeState>,
    action: String,
    tab_id: Option<i64>,
    tab_ids: Option<Vec<i64>>,
    client_id: Option<String>,
    goal: Option<String>,
    full_page_context: Option<bool>,
) -> Result<serde_json::Value, String> {
    let allowed = ["list_tabs", "scan_tabs", "get_active_tab", "get_selected_tab", "capture_active_tab", "capture_selected_tab", "highlight_active_tab", "highlight_selected_tab"];
    if !allowed.contains(&action.as_str()) { return Err("Unsupported browser action.".into()); }
    let needs_selected = action.ends_with("selected_tab");
    if needs_selected && tab_id.is_none() { return Err("Choose a browser tab first.".into()); }
    if !needs_selected && tab_id.is_some() { return Err("An active-tab request must not include a tab ID.".into()); }
    let client_id = if action == "list_tabs" { client_id.filter(|value| !value.is_empty() && value.len() <= 100) } else { Some(client_id.filter(|value| !value.is_empty() && value.len() <= 100).ok_or("The desktop has not received a browser client ID yet. Check that the ScouterBird extension service worker is running and can reach the local HTTP bridge at 127.0.0.1:17381.")?) };
    let id = uuid::Uuid::new_v4().to_string();
    state.enqueue(serde_json::json!({"id":id,"action":action,"tabId":tab_id,"tabIds":tab_ids,"goal":goal,"fullPageContext":full_page_context.unwrap_or(false),"targetClientId":client_id,"createdAt":now_millis(),"attempts":0,"leaseUntil":0}))?;
    state.wait_for_result(&id, Duration::from_secs(35))
}

#[tauri::command]
fn configure_global_shortcut(app: tauri::AppHandle, shortcut: String, paused: bool) -> Result<(), String> {
    let manager = app.global_shortcut(); manager.unregister_all().map_err(|e| e.to_string())?;
    if !paused { manager.register(shortcut.parse::<Shortcut>().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?; }
    Ok(())
}


#[tauri::command]
fn download_and_install_update(app: tauri::AppHandle, url: String, sha256: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "The update download URL is invalid.".to_string())?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("github.com") {
        return Err("Updates must be downloaded from the official ScouterBird GitHub release.".into());
    }
    let expected = sha256.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("The release does not include a valid SHA-256 checksum.".into());
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|error| format!("Could not prepare the secure download: {error}"))?;
    let mut response = client.get(parsed).header("Accept", "application/octet-stream").send()
        .map_err(|error| format!("Update download failed: {error}"))?
        .error_for_status().map_err(|error| format!("Update download failed: {error}"))?;
    if response.content_length().is_some_and(|length| length > 300 * 1024 * 1024) {
        return Err("The installer is larger than the permitted download size.".into());
    }

    let updates_dir = app.path().app_cache_dir().map_err(|error| error.to_string())?.join("updates");
    std::fs::create_dir_all(&updates_dir).map_err(|error| format!("Could not prepare the update folder: {error}"))?;
    let installer = updates_dir.join("ScouterBird-Setup.exe");
    let temporary = updates_dir.join("ScouterBird-Setup.exe.download");
    let mut file = std::fs::File::create(&temporary).map_err(|error| error.to_string())?;
    let mut hasher = sha2::Sha256::new();
    let mut total = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = response.read(&mut buffer).map_err(|error| format!("Could not read the installer: {error}"))?;
        if count == 0 { break; }
        total += count as u64;
        if total > 300 * 1024 * 1024 {
            let _ = std::fs::remove_file(&temporary);
            return Err("The installer is larger than the permitted download size.".into());
        }
        hasher.update(&buffer[..count]);
        std::io::Write::write_all(&mut file, &buffer[..count]).map_err(|error| error.to_string())?;
    }
    file.sync_all().map_err(|error| error.to_string())?;
    let actual = format!("{:x}", hasher.finalize());
    if actual != expected {
        let _ = std::fs::remove_file(&temporary);
        return Err("The installer checksum did not match. The update was not opened.".into());
    }
    if installer.exists() { std::fs::remove_file(&installer).map_err(|error| error.to_string())?; }
    std::fs::rename(&temporary, &installer).map_err(|error| error.to_string())?;

    #[cfg(target_os = "windows")]
    {
        let path = installer.to_string_lossy().replace("'", "''");
        let script = format!("Start-Sleep -Seconds 2; Start-Process -FilePath '{}'", path);
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
            .spawn()
            .map_err(|error| format!("The installer was downloaded, but could not be opened: {error}"))?;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        let _ = std::fs::remove_file(&installer);
        Err("Automatic installer launch is currently supported on Windows. Download the release manually for this platform.".into())
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_gemini_api_key, set_gemini_api_key, delete_gemini_api_key, get_provider_api_key, set_provider_api_key, delete_provider_api_key, configure_global_shortcut, request_browser_action, set_composer_visible, resize_composer, download_and_install_update])
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, event| if event.state() == ShortcutState::Pressed { toggle_composer(app) }).build())
        .setup(|app| {
            let bridge_state_path = app.path().app_data_dir()?.join("browser-bridge-state.json");
            let bridge_state = match BrowserBridgeState::new(bridge_state_path.clone()) {
                Ok(state) => state,
                Err(error) => {
                    eprintln!("ScouterBird browser journal could not be opened; starting with a recovery journal: {error}");
                    BrowserBridgeState::new(bridge_state_path.with_file_name("browser-bridge-state-recovery.json")).map_err(std::io::Error::other)?
                }
            };
            app.manage(bridge_state);
            match bridge_token() {
                Ok(token) => {
                    start_browser_context_server(app.handle().clone(), token);
                }
                Err(error) => eprintln!("ScouterBird browser bridge is disabled because the OS credential vault is unavailable: {error}"),
            }
            if let Err(error) = app.global_shortcut().register("Ctrl+Space".parse::<Shortcut>()?) {
                // A shortcut conflict must never prevent the desktop workspace from opening.
                eprintln!("ScouterBird could not register Ctrl+Space; the app will still start: {error}");
            }
            let open = MenuItem::with_id(app, "open", "Open composer", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Open settings", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit ScouterBird", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &settings, &quit])?;
            let mut tray = TrayIconBuilder::new().tooltip("ScouterBird").menu(&menu);
            if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
            tray.on_menu_event(|app, event| match event.id.as_ref() {
                "open" => toggle_composer(app),
                "settings" => if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); },
                "quit" => app.exit(0), _ => {}
            }).build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                if window.label() == "composer" {
                    let _ = window.app_handle().emit("scouterbird://composer-visibility", serde_json::json!({"visible": false}));
                }
            }
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            let message = format!("ScouterBird failed to start: {error}");
            eprintln!("{message}");
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(std::env::temp_dir().join("scouterbird-startup.log")) {
                use std::io::Write;
                let _ = writeln!(file, "{} | {message}", now_millis());
            }
            std::process::exit(1)
        });
}

#[cfg(test)]
mod bridge_auth_tests {
    use super::constant_time_eq;

    #[test]
    fn bridge_token_comparison_accepts_exact_match() {
        assert!(constant_time_eq(b"same-token", b"same-token"));
    }

    #[test]
    fn bridge_token_comparison_rejects_wrong_token_and_length() {
        assert!(!constant_time_eq(b"same-token", b"wrong-token"));
        assert!(!constant_time_eq(b"same-token", b"short"));
    }
}

#[cfg(test)]
mod browser_bridge_tests {
    use super::BrowserBridgeState;
    use serde_json::json;
    use std::{cell::Cell, path::PathBuf, time::Duration};

    fn temp_path(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("scouterbird-bridge-{label}-{}.json", uuid::Uuid::new_v4()))
    }

    #[test]
    fn pending_commands_survive_restart_and_expired_leases_are_retried() {
        let path = temp_path("lease");
        let first = BrowserBridgeState::new(path.clone()).unwrap();
        first.enqueue(json!({"id":"cmd-1","action":"scan_tabs","tabId":null,"tabIds":[11,12],"goal":"highlight renewable energy storage","attempts":0,"leaseUntil":0})).unwrap();
        let delivered = first.lease_next("worker-a", 100).unwrap().unwrap();
        assert_eq!(delivered["id"], "cmd-1");
        assert_eq!(delivered["goal"], "highlight renewable energy storage");
        assert_eq!(delivered["tabIds"], json!([11, 12]));
        drop(first);

        let restarted = BrowserBridgeState::new(path.clone()).unwrap();
        assert!(restarted.lease_next("worker-b", 45_099).unwrap().is_none());
        let retried = restarted.lease_next("worker-b", 45_100).unwrap().unwrap();
        assert_eq!(retried["attempt"], 2);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn command_results_survive_restart_and_duplicate_acks_remain_idempotent() {
        let path = temp_path("result");
        let first = BrowserBridgeState::new(path.clone()).unwrap();
        first.enqueue(json!({"id":"cmd-2","action":"get_active_tab","attempts":0,"leaseUntil":0})).unwrap();
        first.complete("cmd-2", json!({"tab":{"id":7}})).unwrap();
        drop(first);

        let restarted = BrowserBridgeState::new(path.clone()).unwrap();
        assert_eq!(restarted.wait_for_result("cmd-2", Duration::from_millis(1)).unwrap()["tab"]["id"], 7);
        assert!(restarted.complete("cmd-2", json!({"tab":{"id":7}})).unwrap());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn browser_event_ids_are_deduplicated_across_restart() {
        let path = temp_path("dedupe");
        let calls = Cell::new(0);
        let first = BrowserBridgeState::new(path.clone()).unwrap();
        assert!(first.deliver_event("event-1", || { calls.set(calls.get() + 1); Ok(()) }).unwrap());
        drop(first);

        let restarted = BrowserBridgeState::new(path.clone()).unwrap();
        assert!(!restarted.deliver_event("event-1", || { calls.set(calls.get() + 1); Ok(()) }).unwrap());
        assert_eq!(calls.get(), 1);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn browser_commands_are_leased_only_to_the_target_browser_instance() {
        let path = temp_path("target");
        let state = BrowserBridgeState::new(path.clone()).unwrap();
        state.enqueue(json!({
            "id":"targeted-command","action":"get_active_tab","attempts":0,
            "leaseUntil":0,"targetClientId":"chrome-profile-a"
        })).unwrap();
        assert!(state.lease_next("edge-profile-b", 100).unwrap().is_none());
        assert_eq!(state.lease_next("chrome-profile-a", 100).unwrap().unwrap()["id"], "targeted-command");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn desktop_restart_generates_a_new_session_for_browser_resynchronization() {
        let path = temp_path("session");
        let first = BrowserBridgeState::new(path.clone()).unwrap();
        let first_session = first.session_id().to_string();
        drop(first);
        let restarted = BrowserBridgeState::new(path.clone()).unwrap();
        assert_ne!(first_session, restarted.session_id());
        let _ = std::fs::remove_file(path);
    }
}

