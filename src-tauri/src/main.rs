// ScouterBird desktop shell (Tauri 2). Unverified scaffold: build locally with `cargo tauri dev`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use std::{io::Read, thread};
use tauri::Emitter;
use tiny_http::{Header, Method, Response, Server, StatusCode};
use keyring::Entry;

fn respond(request: tiny_http::Request, status: u16, body: &str, origin: &str) {
    let mut response = Response::from_string(body).with_status_code(StatusCode(status));
    for (name, value) in [
        ("Access-Control-Allow-Origin", origin),
        ("Vary", "Origin"),
        ("Access-Control-Allow-Methods", "GET, POST, OPTIONS"),
        ("Access-Control-Allow-Headers", "content-type"),
        ("Access-Control-Allow-Private-Network", "true"),
        ("Content-Type", "application/json"),
    ] {
        if let Ok(header) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            response.add_header(header);
        }
    }
    let _ = request.respond(response);
}

fn start_browser_context_server(app: tauri::AppHandle) {
    thread::spawn(move || {
        let server = match Server::http("127.0.0.1:17381") {
            Ok(server) => server,
            Err(error) => { eprintln!("ScouterBird browser bridge could not start: {error}"); return; }
        };
        for mut request in server.incoming_requests() {
            let origin = request.headers().iter()
                .find(|header| header.field.equiv("Origin"))
                .map(|header| header.value.as_str()).unwrap_or("").to_string();
            if !origin.starts_with("chrome-extension://") || origin.len() > 200 {
                let _ = request.respond(Response::from_string("Forbidden").with_status_code(StatusCode(403)));
                continue;
            }
            if matches!(request.method(), &Method::Options) { respond(request, 204, "", &origin); continue; }
            if matches!(request.method(), &Method::Get) && request.url() == "/health" {
                respond(request, 200, r#"{"ok":true,"service":"scouterbird-browser-bridge"}"#, &origin);
                continue;
            }
            if !matches!(request.method(), &Method::Post) || (request.url() != "/browser-context" && request.url() != "/browser-tabs") {
                respond(request, 404, "{\"ok\":false,\"error\":\"Not found\"}", &origin); continue;
            }
            let mut body = String::new();
            let read_result = request.as_reader().take(4 * 1024 * 1024 + 1).read_to_string(&mut body);
            if read_result.is_err() || body.len() > 4 * 1024 * 1024 {
                respond(request, 413, "{\"ok\":false,\"error\":\"Context payload too large\"}", &origin); continue;
            }
            let payload: serde_json::Value = match serde_json::from_str(&body) {
                Ok(value) => value,
                Err(_) => { respond(request, 400, "{\"ok\":false,\"error\":\"Invalid context payload\"}", &origin); continue; }
            };
            if payload.get("tabs").and_then(|tabs| tabs.as_array()).is_none() {
                respond(request, 400, "{\"ok\":false,\"error\":\"No tab context provided\"}", &origin); continue;
            }
            if request.url() == "/browser-tabs" {
                match app.emit("scouterbird://browser-tabs", payload) {
                    Ok(()) => respond(request, 200, "{\"ok\":true}", &origin),
                    Err(_) => respond(request, 503, "{\"ok\":false,\"error\":\"ScouterBird could not receive the tab index\"}", &origin),
                }
            } else {
                match app.emit("scouterbird://browser-context", payload) {
                    Ok(()) => { show_composer(&app); respond(request, 200, "{\"ok\":true}", &origin); },
                    Err(_) => respond(request, 503, "{\"ok\":false,\"error\":\"ScouterBird could not receive the browser context\"}", &origin),
                }
            }
        }
    });
}


fn show_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    // Bottom-centre of the monitor under the cursor, above the taskbar / Dock (work area).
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
}

fn toggle_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if win.is_visible().unwrap_or(false) { let _ = win.hide(); } else { show_composer(app); }
}

#[tauri::command]
fn get_gemini_api_key() -> Result<Option<String>, String> {
    let entry = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn set_gemini_api_key(api_key: String) -> Result<(), String> {
    let value = api_key.trim();
    if value.is_empty() || value.len() > 512 {
        return Err("Enter a valid Gemini API key.".to_string());
    }
    let entry = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
    entry.set_password(value).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_gemini_api_key() -> Result<(), String> {
    let entry = Entry::new("app.scouterbird.desktop", "gemini-api-key").map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn configure_global_shortcut(app: tauri::AppHandle, shortcut: String, paused: bool) -> Result<(), String> {
    let manager = app.global_shortcut();
    manager.unregister_all().map_err(|e| e.to_string())?;
    if !paused {
        let parsed = shortcut.parse::<Shortcut>().map_err(|e| e.to_string())?;
        manager.register(parsed).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_gemini_api_key, set_gemini_api_key, delete_gemini_api_key, configure_global_shortcut])
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _s, ev| if ev.state() == ShortcutState::Pressed { toggle_composer(app) })
            .build())
        .setup(|app| {
            start_browser_context_server(app.handle().clone());
            app.global_shortcut().register("Ctrl+Space".parse::<Shortcut>()?)?;
            let open = MenuItem::with_id(app, "open", "Open composer", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Open settings", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause / resume shortcut", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit ScouterBird", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &settings, &pause, &quit])?;
            let mut tray = TrayIconBuilder::new().tooltip("ScouterBird").menu(&menu);
            if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
            tray.on_menu_event(|app, e| match e.id.as_ref() {
                "open" => toggle_composer(app),
                "settings" => if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); },
                "pause" => { let gs = app.global_shortcut(); if gs.is_registered("Ctrl+Space".parse::<Shortcut>().unwrap()) { let _ = gs.unregister_all(); } else { let _ = gs.register("Ctrl+Space".parse::<Shortcut>().unwrap()); } }
                "quit" => app.exit(0),
                _ => {}
            }).build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ScouterBird");
}
