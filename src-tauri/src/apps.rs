//! Installed apps on disk: `<app data>/apps/<id>/app.json` and `module.js`.
//!
//! The webview fetches and checks an app; this only keeps it between runs.
//! Every path is built from an id checked here, so no command can write or
//! delete outside the apps folder.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{AppHandle, Manager};

const MAX_BUNDLE_BYTES: usize = 5 * 1024 * 1024;

fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    id.len() <= 64
        && matches!(chars.next(), Some(c) if c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn apps_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("apps"))
}

fn app_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not a valid app id"));
    }
    Ok(apps_dir(app)?.join(id))
}

#[tauri::command]
pub fn apps_save(app: AppHandle, entry: Value, bundle: String) -> Result<(), String> {
    if bundle.len() > MAX_BUNDLE_BYTES {
        return Err("The app is larger than 5 MB".into());
    }
    let id = entry["manifest"]["id"].as_str().ok_or("The app has no id")?;
    let dir = app_dir(&app, id)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("module.js"), bundle).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("app.json"), entry.to_string()).map_err(|e| e.to_string())
}

/// Every app that can be read. A folder that cannot is left out, not an error.
#[tauri::command]
pub fn apps_list(app: AppHandle) -> Result<Vec<Value>, String> {
    let Ok(entries) = std::fs::read_dir(apps_dir(&app)?) else {
        return Ok(Vec::new()); // nothing installed yet
    };
    Ok(entries
        .filter_map(Result::ok)
        .filter_map(|entry| std::fs::read_to_string(entry.path().join("app.json")).ok())
        .filter_map(|text| serde_json::from_str(&text).ok())
        .collect())
}

#[tauri::command]
pub fn apps_read(app: AppHandle, id: String) -> Result<String, String> {
    std::fs::read_to_string(app_dir(&app, &id)?.join("module.js")).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apps_remove(app: AppHandle, id: String) -> Result<(), String> {
    match std::fs::remove_dir_all(app_dir(&app, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::valid_id;

    #[test]
    fn only_plain_ids_reach_the_disk() {
        for id in ["pomodoro", "a", "my-app-2"] {
            assert!(valid_id(id), "{id}");
        }
        for id in ["", "..", "../x", "a/b", "a\\b", "Upper", "2fast", "a.b", &"a".repeat(65)] {
            assert!(!valid_id(id), "{id}");
        }
    }
}
