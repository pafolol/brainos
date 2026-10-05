//! BrainOS native layer.
//!
//! React never talks to the operating system directly. It calls the commands
//! registered here, and anything that differs between Windows and macOS lives
//! behind `platform`.

mod apps;
mod browser;
mod decoder;
mod gaze;
mod platform;
mod services;
mod socket;
mod suggest;
mod system;

use std::sync::Arc;

use tauri::Manager;

const DEFAULT_SOCKET_PORT: u16 = 8765;

/// Dev builds start windowed so fullscreen can never trap the developer.
/// `BRAINOS_FULLSCREEN=1` / `BRAINOS_WINDOWED=1` override either way.
fn should_start_fullscreen() -> bool {
    let flag = |name: &str| std::env::var(name).map(|v| v == "1" || v == "true").unwrap_or(false);
    if flag("BRAINOS_WINDOWED") {
        return false;
    }
    if flag("BRAINOS_FULLSCREEN") {
        return true;
    }
    !cfg!(debug_assertions)
}

pub(crate) fn socket_port() -> u16 {
    std::env::var("BRAINOS_WS_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_SOCKET_PORT)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let hub = Arc::new(socket::SocketHub::new());
            app.manage(hub.clone());
            app.manage(services::Services::default());
            app.manage(gaze::GazeState::default());
            app.manage(decoder::Decoder::default());
            socket::spawn_server(app.handle().clone(), hub, socket_port());

            if let Some(window) = app.get_webview_window("main") {
                if should_start_fullscreen() {
                    let _ = system::apply_fullscreen(&window, true);
                }
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            use tauri::WindowEvent::{Moved, Resized, ScaleFactorChanged};
            // Gaze is predicted in screen pixels; keep track of where the webview is.
            if matches!(event, Moved(_) | Resized(_) | ScaleFactorChanged { .. }) {
                if let Some(webview) = window.get_webview_window(window.label()) {
                    gaze::refresh_viewport(&webview);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            system::get_platform,
            system::get_system_info,
            system::get_battery,
            system::launch_app,
            system::local_request,
            system::open_path,
            system::open_url,
            system::list_dir,
            system::create_project,
            system::notes_dir,
            system::notes_read,
            system::notes_write,
            system::notes_delete,
            system::set_fullscreen,
            system::is_fullscreen,
            system::quit,
            apps::apps_save,
            apps::apps_list,
            apps::apps_read,
            apps::apps_remove,
            socket::socket_status,
            socket::socket_broadcast,
            services::service_start,
            services::service_stop,
            decoder::decoder_start,
            decoder::decoder_stop,
            decoder::decoder_status,
            browser::browser_show,
            browser::browser_place,
            browser::browser_hide,
            browser::browser_run,
            browser::browser_links,
            browser::browser_link,
            browser::browser_youtube,
            suggest::suggest_key_set,
            suggest::suggest_key_clear,
            suggest::suggest_key_present,
            suggest::suggest,
            gaze::gaze_list_cameras,
            gaze::gaze_start,
            gaze::gaze_stop,
            gaze::gaze_status,
            gaze::gaze_calibration_begin,
            gaze::gaze_calibration_point,
            gaze::gaze_calibration_finish,
            gaze::gaze_calibration_clear,
            gaze::gaze_confirm_look,
            gaze::gaze_confirm_stare,
            gaze::gaze_recentre,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BrainOS")
        .run(|app, event| {
            // Helper programs BrainOS started must not outlive it, nor the camera.
            if let tauri::RunEvent::Exit = event {
                app.state::<services::Services>().stop_all();
                app.state::<gaze::GazeState>().stop();
                app.state::<decoder::Decoder>().stop();
            }
        });
}
