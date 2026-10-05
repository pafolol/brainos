//! The SSVEP decoder, run by BrainOS itself.
//!
//! The decoder is the Python program in `tools/eeg`: it reads the headset's
//! stream from the relay server and tells BrainOS, over its socket, which
//! flickering target the EEG follows. It is built into the binary, written
//! out next to the app's data and started with the Python on the PATH, so
//! there is nothing to find or launch by hand.
//!
//! Everything about the launch is decided here. The webview only says
//! "start" and how long a window to judge, so a compromised webview cannot
//! use this to run anything else.

use std::fs::{self, File};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::platform;

const DECODER: &str = include_str!("../../tools/eeg/ssvep_decoder.py");
const SIGNAL: &str = include_str!("../../tools/eeg/ssvep.py");

#[cfg(target_os = "windows")]
const PYTHON: &str = "python";
#[cfg(not(target_os = "windows"))]
const PYTHON: &str = "python3";

/// Seconds of signal the decoder may be asked to judge.
const WINDOW_RANGE: (f64, f64) = (1.0, 8.0);

#[derive(Default)]
pub struct Decoder(Mutex<Option<Child>>);

impl Decoder {
    /// Stops the decoder if BrainOS started one. Also called when the app exits.
    pub fn stop(&self) {
        if let Ok(mut running) = self.0.lock() {
            if let Some(mut child) = running.take() {
                platform::kill_service(&mut child);
            }
        }
    }
}

/// Where the decoder is written out. Its calibration lives here too, so it
/// outlasts updates of the app.
fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("decoder"))
}

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(folder(app)?.join("decoder.log"))
}

/// Starts the decoder, replacing one that is already running.
#[tauri::command]
pub fn decoder_start(app: AppHandle, decoder: State<'_, Decoder>, window_seconds: f64) -> Result<(), String> {
    if !window_seconds.is_finite() {
        return Err("The window is not a number".into());
    }
    let window = window_seconds.clamp(WINDOW_RANGE.0, WINDOW_RANGE.1);
    decoder.stop();

    let folder = folder(&app)?;
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    fs::write(folder.join("ssvep_decoder.py"), DECODER).map_err(|e| e.to_string())?;
    fs::write(folder.join("ssvep.py"), SIGNAL).map_err(|e| e.to_string())?;
    // What the decoder prints, and above all why it stopped if it does.
    let log = File::create(log_path(&app)?).map_err(|e| e.to_string())?;
    let errors = log.try_clone().map_err(|e| e.to_string())?;

    let mut command = Command::new(PYTHON);
    command
        // Unbuffered, so the log has the reason even when it dies at once.
        .arg("-u")
        .arg(folder.join("ssvep_decoder.py"))
        .args(["--window", &window.to_string()])
        .args(["--url", &format!("ws://127.0.0.1:{}", crate::socket_port())])
        .current_dir(&folder)
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(errors);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command
        .spawn()
        .map_err(|e| format!("Could not start Python ({PYTHON}): {e}"))?;
    *decoder.0.lock().map_err(|e| e.to_string())? = Some(child);
    Ok(())
}

#[tauri::command]
pub fn decoder_stop(decoder: State<'_, Decoder>) {
    decoder.stop();
}

/// `None` while the decoder runs; otherwise why it does not: the last thing
/// it printed before stopping, which for a missing package is Python's own
/// "No module named ...".
#[tauri::command]
pub fn decoder_status(app: AppHandle, decoder: State<'_, Decoder>) -> Option<String> {
    let mut running = decoder.0.lock().ok()?;
    match running.as_mut() {
        None => Some("The decoder is not running".into()),
        Some(child) => match child.try_wait() {
            Ok(None) => None,
            _ => {
                *running = None;
                let last = log_path(&app)
                    .ok()
                    .and_then(|path| fs::read_to_string(path).ok())
                    .and_then(|text| text.lines().rev().find(|line| !line.trim().is_empty()).map(str::to_owned));
                Some(last.unwrap_or_else(|| "The decoder stopped without saying why".into()))
            }
        },
    }
}
