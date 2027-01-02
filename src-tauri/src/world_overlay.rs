//! World map mesh overlay: a transparent, click-through window that stays on top of the game's window.
//! What is drawn in it is decided by the page (src/main-world-overlay.ts); this only owns the window.

use ff7_lib::utils::process;
use ff7_lib::utils::window::OverlayTracker;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "worldoverlay";

// Creating a window from a synchronous command deadlocks on Windows, so this has to be async
#[tauri::command]
pub async fn set_world_overlay(app: AppHandle, enabled: bool) -> Result<(), String> {
    let existing = app.get_webview_window(LABEL);
    if !enabled {
        return existing.map_or(Ok(()), |window| window.destroy().map_err(|e| e.to_string()));
    }
    if existing.is_some() {
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("world-overlay.html".into()))
        .title("Ultima - World Map Overlay")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .position(-32000.0, -32000.0)
        .inner_size(100.0, 100.0)
        .build()
        .map_err(|e| e.to_string())?;
    window.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;

    let mut tracker = OverlayTracker::new(window.hwnd().map_err(|e| e.to_string())?.0 as isize);
    std::thread::spawn(move || {
        while tracker.overlay_exists() {
            tracker.update(process::get_current_pid());
            std::thread::sleep(Duration::from_millis(15));
        }
    });
    Ok(())
}

#[tauri::command]
pub fn is_world_overlay_open(app: AppHandle) -> bool {
    app.get_webview_window(LABEL).is_some()
}
