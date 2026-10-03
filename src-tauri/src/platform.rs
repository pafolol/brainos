//! Everything that differs between operating systems.
//!
//! Each function has one implementation per platform plus a fallback, so the
//! rest of the crate (and all of React) stays platform-agnostic.

use std::process::Command;

pub fn name() -> &'static str {
    match std::env::consts::OS {
        "windows" => "windows",
        "macos" => "macos",
        "linux" => "linux",
        _ => "unknown",
    }
}

/// App names are passed to a shell on Windows, so refuse anything that could
/// be interpreted as more than a name.
fn validate_app_name(app: &str) -> Result<(), String> {
    let forbidden = ['&', '|', '<', '>', '^', '"', '%', '\n', '\r'];
    if app.trim().is_empty() {
        return Err("No application name given".into());
    }
    if app.chars().any(|c| forbidden.contains(&c)) {
        return Err(format!("\"{app}\" is not a valid application name"));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn launch_app(app: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    validate_app_name(app)?;
    Command::new("cmd")
        .args(["/C", "start", "", app])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch {app}: {e}"))
}

#[cfg(target_os = "macos")]
pub fn launch_app(app: &str) -> Result<(), String> {
    validate_app_name(app)?;
    Command::new("open")
        .args(["-a", app])
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch {app}: {e}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn launch_app(app: &str) -> Result<(), String> {
    validate_app_name(app)?;
    Command::new(app)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch {app}: {e}"))
}

// ---- services -----------------------------------------------------------------

use std::process::{Child, Stdio};

fn home_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)
}

fn validate_args(args: &[String]) -> Result<(), String> {
    for arg in args {
        validate_app_name(arg).map_err(|_| format!("\"{arg}\" is not a valid argument"))?;
    }
    Ok(())
}

/// Starts a helper program in the background, with no console window.
#[cfg(target_os = "windows")]
pub fn spawn_service(program: &str, args: &[String]) -> Result<Child, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    validate_args(args)?;
    // npm-installed tools are `.cmd` shims on Windows, which only a shell can run.
    let mut command = Command::new("cmd");
    command.arg("/C").arg(program).args(args).creation_flags(CREATE_NO_WINDOW);
    if let Some(home) = home_dir() {
        command.current_dir(home);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start {program}: {e}"))
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_service(program: &str, args: &[String]) -> Result<Child, String> {
    validate_args(args)?;
    let mut command = Command::new(program);
    command.args(args);
    if let Some(home) = home_dir() {
        command.current_dir(home);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start {program}: {e}"))
}

/// Stops a helper program and everything it started.
#[cfg(target_os = "windows")]
pub fn kill_service(child: &mut Child) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // The child is a shell; `/T` takes the real program down with it.
    let _ = Command::new("taskkill")
        .args(["/PID", &child.id().to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = child.wait();
}

#[cfg(not(target_os = "windows"))]
pub fn kill_service(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}
