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

/// Where a known application lives when it is not on the PATH.
#[cfg(target_os = "windows")]
fn known_app(app: &str) -> Option<std::path::PathBuf> {
    if !app.eq_ignore_ascii_case("blender") {
        return None;
    }
    // Blender installs side by side, one folder per version; take the newest.
    let roots = [std::env::var_os("ProgramFiles"), std::env::var_os("ProgramFiles(x86)")];
    let mut found: Vec<std::path::PathBuf> = roots
        .into_iter()
        .flatten()
        .filter_map(|root| std::fs::read_dir(std::path::Path::new(&root).join("Blender Foundation")).ok())
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("blender.exe"))
        .filter(|exe| exe.is_file())
        .collect();
    found.sort();
    found.pop()
}

/// Opens an application, detached: it keeps running after BrainOS exits.
#[cfg(target_os = "windows")]
pub fn launch_app(app: &str, args: &[String]) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    validate_app_name(app)?;
    for arg in args {
        validate_app_name(arg).map_err(|_| format!("\"{arg}\" is not a valid argument"))?;
    }
    // A known executable is started directly so its arguments arrive intact;
    // anything else goes through the shell's `start`, which finds registered apps.
    let mut command = match known_app(app) {
        Some(exe) => {
            let mut command = Command::new(exe);
            command.args(args);
            command
        }
        None => {
            let mut command = Command::new("cmd");
            command.args(["/C", "start", "", app]).args(args).creation_flags(CREATE_NO_WINDOW);
            command
        }
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch {app}: {e}"))
}

#[cfg(target_os = "macos")]
pub fn launch_app(app: &str, args: &[String]) -> Result<(), String> {
    validate_app_name(app)?;
    let mut command = Command::new("open");
    command.args(["-a", app]);
    if !args.is_empty() {
        command.arg("--args").args(args);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch {app}: {e}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn launch_app(app: &str, args: &[String]) -> Result<(), String> {
    validate_app_name(app)?;
    Command::new(app)
        .args(args)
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
