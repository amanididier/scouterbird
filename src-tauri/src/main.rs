#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use futures_util::StreamExt;
use enigo::{Direction::{Click, Press, Release}, Enigo, Key, Keyboard, Settings};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::{io::{Read, Write}, net::TcpStream, path::PathBuf, thread, time::Duration};
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Emitter, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_clipboard_manager::ClipboardExt;

const SERVICE: &str = "app.scouterbird.desktop";
const LOVABLE_ENDPOINT: &str = "https://id-preview--4726f3a5-fdb6-40f4-9301-32b839fc7fe4.lovable.app/api/chat";

#[derive(Clone, Serialize, Deserialize)]
struct ChatMessage { role: String, content: String }
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamEvent { request_id: String, chunk: Option<String>, done: bool, error: Option<String> }
#[derive(Deserialize)]
struct BridgeRequest { token: String, payload: serde_json::Value }

fn key_entry() -> Result<Entry, String> {
    Entry::new(SERVICE, "gemini_api_key").map_err(|e| format!("Could not access system credential storage: {e}"))
}
#[tauri::command]
fn set_gemini_api_key(api_key: String) -> Result<(), String> {
    if api_key.trim().is_empty() { return Err("API key cannot be empty".into()); }
    key_entry()?.set_password(api_key.trim()).map_err(|e| format!("Could not save Gemini key securely: {e}"))
}
#[tauri::command]
fn get_gemini_api_key() -> Result<Option<String>, String> {
    match key_entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Could not read Gemini key: {e}")),
    }
}
#[tauri::command]
fn delete_gemini_api_key() -> Result<(), String> {
    match key_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not delete Gemini key: {e}")),
    }
}
#[tauri::command]
async fn lovable_chat(app: tauri::AppHandle, request_id: String, messages: Vec<ChatMessage>, context: Option<String>) -> Result<(), String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(180)).build().map_err(|e| e.to_string())?;
    let endpoint = std::env::var("SCOUTERBIRD_LOVABLE_CHAT_URL").unwrap_or_else(|_| LOVABLE_ENDPOINT.to_string());
    let response = client.post(endpoint).json(&serde_json::json!({
        "messages": messages,
        "context": context.unwrap_or_default()
    })).send().await.map_err(|e| format!("Lovable AI connection failed: {e}"))?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(if body.is_empty() { format!("Lovable AI returned {status}") } else { body });
    }
    let mut stream = response.bytes_stream();
    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| format!("Lovable AI stream interrupted: {e}"))?;
        let chunk = String::from_utf8_lossy(&bytes).to_string();
        if !chunk.is_empty() {
            app.emit("scouterbird://ai-stream", StreamEvent { request_id: request_id.clone(), chunk: Some(chunk), done: false, error: None }).map_err(|e| e.to_string())?;
        }
    }
    app.emit("scouterbird://ai-stream", StreamEvent { request_id, chunk: None, done: true, error: None }).map_err(|e| e.to_string())?;
    Ok(())
}

fn token_path() -> PathBuf {
    dirs::config_dir().unwrap_or_else(|| PathBuf::from(".")).join("ScouterBird").join("bridge.token")
}
fn ensure_bridge_token() -> Result<String, String> {
    let path = token_path();
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    if let Ok(token) = std::fs::read_to_string(&path) { if !token.trim().is_empty() { return Ok(token.trim().to_string()); } }
    let token = uuid::Uuid::new_v4().to_string();
    std::fs::write(&path, &token).map_err(|e| e.to_string())?;
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(token)
}
fn serve_bridge(mut stream: TcpStream, app: &tauri::AppHandle, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut bytes = Vec::new();
    if stream.read_to_end(&mut bytes).is_err() { return; }
    let raw = String::from_utf8_lossy(&bytes);
    let Some(split) = raw.find("\r\n\r\n") else { return; };
    let body = &raw[split + 4..];
    let parsed: Result<BridgeRequest, _> = serde_json::from_str(body);
    let status = match parsed {
        Ok(request) if request.token == token => { let _ = app.emit("scouterbird://browser-context", request.payload); "200 OK" },
        _ => "403 Forbidden",
    };
    let response = if status == "200 OK" { "{\"ok\":true}" } else { "{\"ok\":false}" };
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len());
}
fn start_browser_bridge(app: tauri::AppHandle, token: String) {
    thread::spawn(move || {
        let Ok(listener) = std::net::TcpListener::bind("127.0.0.1:47821") else { eprintln!("ScouterBird browser bridge port unavailable"); return; };
        for stream in listener.incoming().flatten() { serve_bridge(stream, &app, &token); }
    });
}
#[tauri::command]
fn set_composer_visible(app: tauri::AppHandle, visible: bool) -> Result<(), String> {
    let win = app.get_webview_window("composer").ok_or("Composer window not found")?;
    if visible { win.show().map_err(|e| e.to_string())?; win.set_focus().map_err(|e| e.to_string())?; }
    else { win.hide().map_err(|e| e.to_string())?; }
    app.emit("scouterbird://composer-state", visible).map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
fn insert_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    if text.is_empty() { return Err("There is no response text to insert.".into()); }
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| format!("Keyboard insertion permission is unavailable: {e}"))?;
    app.clipboard().write_text(text).map_err(|e| format!("Could not prepare text for insertion: {e}"))?;
    let win = app.get_webview_window("composer").ok_or("Composer window not found")?;
    win.hide().map_err(|e| e.to_string())?;
    let _ = app.emit("scouterbird://composer-state", false);
    thread::sleep(Duration::from_millis(180));
    #[cfg(target_os = "macos")]
    let paste_result = enigo.key(Key::Meta, Press).and_then(|_| enigo.key(Key::Unicode('v'), Click)).and_then(|_| enigo.key(Key::Meta, Release));
    #[cfg(target_os = "windows")]
    let paste_result = enigo.key(Key::Control, Press).and_then(|_| enigo.key(Key::Unicode('v'), Click)).and_then(|_| enigo.key(Key::Control, Release));
    if let Err(error) = paste_result {
        let _ = win.show(); let _ = win.set_focus(); let _ = app.emit("scouterbird://composer-state", true);
        return Err(format!("Automatic insertion failed. The response remains on your clipboard: {error}"));
    }
    Ok(())
}
#[tauri::command]
fn resize_composer(app: tauri::AppHandle, width: u32, height: u32) -> Result<(), String> {
    let win = app.get_webview_window("composer").ok_or("Composer window not found")?;
    let w = width.clamp(420, 900);
    let h = height.clamp(96, 720);
    let monitor = if let (Ok(position), Ok(size)) = (win.outer_position(), win.outer_size()) {
        app.monitor_from_point(
            (position.x + size.width as i32 / 2) as f64,
            (position.y + size.height as i32 / 2) as f64,
        ).ok().flatten()
    } else { None };
    win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w as f64, h as f64))).map_err(|e| e.to_string())?;
    if let Some(mon) = monitor {
        let area = mon.work_area();
        let scale = mon.scale_factor();
        let physical_w = (w as f64 * scale) as i32;
        let physical_h = (h as f64 * scale) as i32;
        let x = area.position.x + (area.size.width as i32 - physical_w) / 2;
        let y = area.position.y + area.size.height as i32 - physical_h;
        win.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    if enabled { manager.enable().map_err(|e| e.to_string())?; }
    else { manager.disable().map_err(|e| e.to_string())?; }
    Ok(())
}
#[tauri::command]
fn configure_global_shortcut(app: tauri::AppHandle, shortcut: String, paused: bool) -> Result<(), String> {
    let parsed = shortcut.parse::<Shortcut>().map_err(|e| format!("Invalid shortcut: {e}"))?;
    let manager = app.global_shortcut();
    manager.unregister_all().map_err(|e| format!("Could not reset global shortcuts: {e}"))?;
    if !paused {
        manager.register(parsed).map_err(|e| format!("Shortcut is unavailable: {e}"))?;
    }
    Ok(())
}
fn toggle_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        let _ = app.emit("scouterbird://composer-state", false);
        return;
    }
    if let Ok(cursor) = app.cursor_position() {
        if let Ok(Some(mon)) = app.monitor_from_point(cursor.x, cursor.y) {
            let area = mon.work_area();
            let size = win.outer_size().unwrap_or_default();
            let x = area.position.x + (area.size.width as i32 - size.width as i32) / 2;
            let y = area.position.y + area.size.height as i32 - size.height as i32 - 24;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit("scouterbird://composer-state", true);
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _s, ev| if ev.state() == ShortcutState::Pressed { toggle_composer(app) })
            .build())
        .invoke_handler(tauri::generate_handler![set_gemini_api_key, get_gemini_api_key, delete_gemini_api_key, lovable_chat, set_composer_visible, configure_global_shortcut, resize_composer, set_autostart, insert_text])
        .setup(|app| {
            app.global_shortcut().register("Ctrl+Space".parse::<Shortcut>()?)?;
            if let Some(main_window) = app.get_webview_window("main") {
                main_window.show()?;
                main_window.set_focus()?;
            }
            if let Ok(token) = ensure_bridge_token() { start_browser_bridge(app.handle().clone(), token); }
            let open = MenuItem::with_id(app, "open", "Open composer", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Open settings", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause / resume shortcut", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit ScouterBird", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &settings, &pause, &quit])?;
            TrayIconBuilder::new().tooltip("ScouterBird").menu(&menu)
                .icon(app.default_window_icon().cloned().expect("default app icon"))
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => toggle_composer(app),
                    "settings" => if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); },
                    "pause" => {
                        let gs = app.global_shortcut();
                        if gs.is_registered("Ctrl+Space".parse::<Shortcut>().unwrap()) { let _ = gs.unregister_all(); }
                        else { let _ = gs.register("Ctrl+Space".parse::<Shortcut>().unwrap()); }
                    },
                    "quit" => app.exit(0),
                    _ => {}
                }).build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ScouterBird");
}
