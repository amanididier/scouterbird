// ScouterBird desktop shell (Tauri 2).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use std::{io::Read, thread};
use tauri::Emitter;
use tiny_http::{Header, Method, Response, Server, StatusCode};
use keyring::Entry;

const BRIDGE_SERVICE: &str = "app.scouterbird.desktop";
const BRIDGE_USER: &str = "browser-bridge-token";
const NATIVE_HOST_NAME: &str = "app.scouterbird.browser";
const EXTENSION_ID: &str = "pcbccafkdnhndbjmbcpfiolbeieaplll";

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
    if let Ok(header) = Header::from_bytes(b"Content-Type", b"application/json") { response.add_header(header); }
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
                if !matches!(request.method(), &Method::Post) || (request.url() != "/browser-context" && request.url() != "/browser-tabs") {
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
                if payload.get("tabs").and_then(|value| value.as_array()).is_none() {
                    respond(request, 400, r#"{"ok":false,"error":"No tab context provided"}"#);
                    return;
                }
                if route == "/browser-tabs" {
                    match app.emit("scouterbird://browser-tabs", payload) {
                        Ok(()) => respond(request, 200, r#"{"ok":true,"acknowledged":true}"#),
                        Err(_) => respond(request, 503, r#"{"ok":false,"error":"Desktop could not receive tab index"}"#),
                    }
                } else {
                    match app.emit("scouterbird://browser-context", payload) {
                        Ok(()) => { show_composer(&app); respond(request, 200, r#"{"ok":true,"acknowledged":true}"#); }
                        Err(_) => respond(request, 503, r#"{"ok":false,"error":"Desktop could not receive browser context"}"#),
                    }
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

fn show_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if let Ok(cursor) = app.cursor_position() {
        if let Ok(Some(mon)) = app.monitor_from_point(cursor.x, cursor.y) {
            let area = mon.work_area();
            let size = win.outer_size().unwrap_or_default();
            let x = area.position.x + (area.size.width as i32 - size.width as i32) / 2;
            let y = area.position.y + area.size.height as i32 - size.height as i32 - 24;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    let _ = win.show(); let _ = win.set_focus();
}
fn toggle_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if win.is_visible().unwrap_or(false) { let _ = win.hide(); } else { show_composer(app); }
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
#[tauri::command]
fn configure_global_shortcut(app: tauri::AppHandle, shortcut: String, paused: bool) -> Result<(), String> {
    let manager = app.global_shortcut(); manager.unregister_all().map_err(|e| e.to_string())?;
    if !paused { manager.register(shortcut.parse::<Shortcut>().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?; }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_gemini_api_key, set_gemini_api_key, delete_gemini_api_key, configure_global_shortcut])
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, event| if event.state() == ShortcutState::Pressed { toggle_composer(app) }).build())
        .setup(|app| {
            match bridge_token() {
                Ok(token) => {
                    if let Err(error) = install_native_messaging_host(app.handle()) {
                        eprintln!("ScouterBird browser native host registration failed: {error}");
                    }
                    start_browser_context_server(app.handle().clone(), token);
                }
                Err(error) => eprintln!("ScouterBird browser bridge is disabled because the OS credential vault is unavailable: {error}"),
            }
            app.global_shortcut().register("Ctrl+Space".parse::<Shortcut>()?)?;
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
            if let tauri::WindowEvent::CloseRequested { api, .. } = event { api.prevent_close(); let _ = window.hide(); }
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| { eprintln!("ScouterBird failed to start: {error}"); std::process::exit(1) });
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
