//! Tauri commands behind the frontend's `system` abstraction.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::platform;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    platform: &'static str,
    arch: &'static str,
    os_version: String,
    hostname: String,
    username: String,
    display_name: String,
    app_version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryInfo {
    /// 0.0 - 1.0
    level: f32,
    charging: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    /// Milliseconds since the Unix epoch, if the filesystem reports it.
    modified: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    path: String,
    parent: Option<String>,
    entries: Vec<DirEntry>,
}

#[tauri::command]
pub fn get_platform() -> &'static str {
    platform::name()
}

#[tauri::command]
pub fn get_system_info(app: AppHandle) -> SystemInfo {
    SystemInfo {
        platform: platform::name(),
        arch: std::env::consts::ARCH,
        os_version: whoami::distro(),
        hostname: whoami::fallible::hostname().unwrap_or_else(|_| "localhost".into()),
        username: whoami::username(),
        display_name: whoami::realname(),
        app_version: app.package_info().version.to_string(),
    }
}

/// `None` when the machine has no battery or it cannot be read.
#[tauri::command]
pub fn get_battery() -> Option<BatteryInfo> {
    let manager = starship_battery::Manager::new().ok()?;
    let battery = manager.batteries().ok()?.next()?.ok()?;
    Some(BatteryInfo {
        level: battery.state_of_charge().value.clamp(0.0, 1.0),
        charging: matches!(
            battery.state(),
            starship_battery::State::Charging | starship_battery::State::Full
        ),
    })
}

#[tauri::command]
pub fn launch_app(app: String) -> Result<(), String> {
    platform::launch_app(&app)
}

#[tauri::command]
pub fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    let resolved = resolve_inside_home(&app, Some(path))?;
    app.opener()
        .open_path(resolved.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only http(s) links can be opened".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Resolves `path` (or the home directory) and refuses anything outside the
/// user's home directory. The Files module is read-only and home-scoped.
fn resolve_inside_home(app: &AppHandle, path: Option<String>) -> Result<PathBuf, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|e| format!("No home directory: {e}"))?;
    let home = home.canonicalize().unwrap_or(home);
    let target = match path {
        Some(p) if !p.is_empty() => PathBuf::from(p),
        _ => home.clone(),
    };
    let target = target
        .canonicalize()
        .map_err(|e| format!("Cannot open {}: {e}", target.display()))?;
    if !target.starts_with(&home) {
        return Err("BrainOS can only browse your home folder".into());
    }
    Ok(target)
}

/// Windows canonical paths carry a `\\?\` prefix that is noise in the UI.
fn display_path(path: &std::path::Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

#[tauri::command]
pub fn list_dir(app: AppHandle, path: Option<String>) -> Result<DirListing, String> {
    let dir = resolve_inside_home(&app, path)?;
    let home = resolve_inside_home(&app, None)?;

    let mut entries: Vec<DirEntry> = std::fs::read_dir(&dir)
        .map_err(|e| format!("Cannot read {}: {e}", dir.display()))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                return None;
            }
            let meta = entry.metadata().ok()?;
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);
            Some(DirEntry {
                name,
                path: display_path(&entry.path()),
                is_dir: meta.is_dir(),
                size: meta.len(),
                modified,
            })
        })
        .collect();

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(200);

    let parent = if dir == home {
        None
    } else {
        dir.parent().map(display_path)
    };

    Ok(DirListing {
        path: display_path(&dir),
        parent,
        entries,
    })
}

/// Borderless fullscreen on, normal decorated window off.
pub fn apply_fullscreen(window: &WebviewWindow, fullscreen: bool) -> tauri::Result<()> {
    if fullscreen {
        window.set_decorations(false)?;
        window.set_fullscreen(true)
    } else {
        window.set_fullscreen(false)?;
        window.set_decorations(true)
    }
}

#[tauri::command]
pub fn set_fullscreen(window: WebviewWindow, fullscreen: bool) -> Result<(), String> {
    apply_fullscreen(&window, fullscreen).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}
