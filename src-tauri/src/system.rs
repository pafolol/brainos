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
pub fn launch_app(app: String, args: Option<Vec<String>>) -> Result<(), String> {
    platform::launch_app(&app, &args.unwrap_or_default())
}

/// Largest reply accepted from a local program.
const MAX_LOCAL_REPLY: usize = 16 * 1024 * 1024;

/// Sends one JSON message to a program listening on this machine and returns
/// its JSON reply.
///
/// This is transport for local companions that speak JSON over a plain TCP
/// socket, which a webview cannot open itself (e.g. an add-on inside a
/// creative tool). Only `127.0.0.1` can be reached, and what the messages
/// mean is entirely the frontend's business.
#[tauri::command]
pub async fn local_request(port: u16, payload: String, timeout_ms: Option<u64>) -> Result<String, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let exchange = async {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .map_err(|e| format!("Nothing is listening on port {port}: {e}"))?;
        stream.write_all(payload.as_bytes()).await.map_err(|e| e.to_string())?;

        // The peer sends one JSON value with no framing; read until it parses.
        let mut reply = Vec::new();
        let mut chunk = [0u8; 16 * 1024];
        loop {
            let read = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
            if read == 0 {
                return Err("The connection closed before a full reply arrived".to_string());
            }
            reply.extend_from_slice(&chunk[..read]);
            if reply.len() > MAX_LOCAL_REPLY {
                return Err("The reply is too large".to_string());
            }
            if serde_json::from_slice::<serde_json::Value>(&reply).is_ok() {
                return String::from_utf8(reply).map_err(|e| e.to_string());
            }
        }
    };

    tokio::time::timeout(std::time::Duration::from_millis(timeout_ms.unwrap_or(15_000)), exchange)
        .await
        .map_err(|_| format!("No reply from port {port} in time"))?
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

const NOTE_SUFFIX: &str = ".board.json";

/// A note is addressed by its file name alone, so a name can never reach
/// outside the notes folder.
fn note_name_ok(name: &str) -> bool {
    name.len() > NOTE_SUFFIX.len()
        && name.ends_with(NOTE_SUFFIX)
        && !name.starts_with('.')
        && !name.contains("..")
        && !name.contains(['/', '\\', ':'])
}

/// `~/BrainOS/notes`, created on first use.
fn notes_folder(app: &AppHandle) -> Result<PathBuf, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|e| format!("No home directory: {e}"))?;
    let dir = home.join("BrainOS").join("notes");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn note_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !note_name_ok(name) {
        return Err(format!("\"{name}\" is not a note"));
    }
    Ok(notes_folder(app)?.join(name))
}

#[tauri::command]
pub fn notes_dir(app: AppHandle) -> Result<String, String> {
    notes_folder(&app).map(|dir| display_path(&dir))
}

/// The note's text, or `None` when there is no such note.
#[tauri::command]
pub fn notes_read(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = note_path(&app, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Cannot read {name}: {e}")),
    }
}

/// Writes beside the note and renames over it, so a reader (the agent, or
/// BrainOS after a crash) never sees half a file.
#[tauri::command]
pub fn notes_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    let path = note_path(&app, &name)?;
    let partial = path.with_extension("json.part");
    std::fs::write(&partial, content).map_err(|e| format!("Cannot write {name}: {e}"))?;
    std::fs::rename(&partial, &path).map_err(|e| format!("Cannot write {name}: {e}"))
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, name: String) -> Result<(), String> {
    std::fs::remove_file(note_path(&app, &name)?).map_err(|e| format!("Cannot delete {name}: {e}"))
}

/// Creates `root/name` for the Code module: one page to preview, in a git
/// repository, because the agent's diff and undo rely on git. Returns its path.
#[tauri::command]
pub fn create_project(app: AppHandle, root: String, name: String) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Project names use letters, digits and dashes".into());
    }
    let home = app
        .path()
        .home_dir()
        .map_err(|e| format!("No home directory: {e}"))?;
    let root = PathBuf::from(root);
    if !root.starts_with(&home) || root.components().any(|c| c == std::path::Component::ParentDir) {
        return Err("Projects must live in your home folder".into());
    }
    std::fs::create_dir_all(&root).map_err(|e| format!("Cannot create {}: {e}", root.display()))?;
    let dir = root.join(&name);
    // Fails if it already exists, so nothing is ever overwritten.
    std::fs::create_dir(&dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    let page = format!(
        "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>{name}</title>\n    <style>\n      body {{ margin: 0; padding: 72px 48px; font-family: system-ui, sans-serif; }}\n    </style>\n  </head>\n  <body>\n    <h1>{name}</h1>\n    <p>A new page. Say what it should become.</p>\n  </body>\n</html>\n"
    );
    std::fs::write(dir.join("index.html"), page).map_err(|e| e.to_string())?;

    // Without git the project still opens; only diff and undo are lost.
    let git = |args: &[&str]| std::process::Command::new("git").args(args).current_dir(&dir).output();
    let _ = git(&["init", "-q"]);
    let _ = git(&["add", "-A"]);
    let _ = git(&["-c", "user.name=BrainOS", "-c", "user.email=brainos@localhost", "commit", "-q", "-m", "Initial page"]);

    Ok(display_path(&dir))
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

/// Holds the window above every other, for as long as another program is
/// opening its own (so that one is never seen coming up), or lets go again
/// and takes the keyboard back from whatever opened.
#[tauri::command]
pub fn keep_on_top(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_always_on_top(on).map_err(|e| e.to_string())?;
    if !on {
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_is_named_by_file_name_only() {
        assert!(note_name_ok("note-1.board.json"));
        assert!(note_name_ok("My plan.board.json"));
        for bad in [
            "",
            ".board.json",
            "note.json",
            "../note.board.json",
            "a/b.board.json",
            "a\\b.board.json",
            "C:evil.board.json",
            ".hidden.board.json",
            "a..b.board.json",
        ] {
            assert!(!note_name_ok(bad), "{bad} should be refused");
        }
    }
}
