//! Long-running helper programs that live as long as BrainOS does, such as a
//! coding-agent server.
//!
//! This is a native capability only: the frontend decides what to start and
//! why. Only programs on the allowlist can be started, so a compromised
//! webview cannot use this to run arbitrary executables.

use std::collections::HashMap;
use std::process::Child;
use std::sync::Mutex;

use tauri::State;

use crate::platform;

const ALLOWED_PROGRAMS: &[&str] = &["opencode"];

#[derive(Default)]
pub struct Services(Mutex<HashMap<String, Child>>);

impl Services {
    /// Stops everything BrainOS started. Called when the app exits.
    pub fn stop_all(&self) {
        if let Ok(mut running) = self.0.lock() {
            for (_, mut child) in running.drain() {
                platform::kill_service(&mut child);
            }
        }
    }
}

#[tauri::command]
pub fn service_start(
    services: State<'_, Services>,
    id: String,
    program: String,
    args: Vec<String>,
) -> Result<(), String> {
    if !ALLOWED_PROGRAMS.contains(&program.as_str()) {
        return Err(format!("\"{program}\" is not a program BrainOS may start"));
    }
    let mut running = services.0.lock().map_err(|e| e.to_string())?;
    if let Some(child) = running.get_mut(&id) {
        // Still alive from an earlier start: nothing to do.
        if matches!(child.try_wait(), Ok(None)) {
            return Ok(());
        }
    }
    let child = platform::spawn_service(&program, &args)?;
    running.insert(id, child);
    Ok(())
}

#[tauri::command]
pub fn service_stop(services: State<'_, Services>, id: String) -> Result<(), String> {
    let mut running = services.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut child) = running.remove(&id) {
        platform::kill_service(&mut child);
    }
    Ok(())
}
