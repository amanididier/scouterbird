// ScouterBird desktop shell (Tauri 2). Unverified scaffold: build locally with `cargo tauri dev`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

fn toggle_composer(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("composer") else { return };
    if win.is_visible().unwrap_or(false) { let _ = win.hide(); return; }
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _s, ev| if ev.state() == ShortcutState::Pressed { toggle_composer(app) })
            .build())
        .setup(|app| {
            app.global_shortcut().register("Ctrl+Space".parse::<Shortcut>()?)?;
            let open = MenuItem::with_id(app, "open", "Open composer", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Open settings", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause / resume shortcut", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit ScouterBird", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &settings, &pause, &quit])?;
            TrayIconBuilder::new().tooltip("ScouterBird").menu(&menu)
                .icon(app.default_window_icon().cloned().expect("icon"))
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => toggle_composer(app),
                    "settings" => if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); },
                    "pause" => { let gs = app.global_shortcut(); if gs.is_registered("Ctrl+Space".parse::<Shortcut>().unwrap()) { let _ = gs.unregister_all(); } else { let _ = gs.register("Ctrl+Space".parse::<Shortcut>().unwrap()); } }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ScouterBird");
}
