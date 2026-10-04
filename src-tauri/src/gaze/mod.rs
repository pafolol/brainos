//! Native eye tracking: turns a camera into gaze samples for the webview.
//!
//!   GazeSource (webcam | replay | …) -> Pipeline -> `brainos://gaze` events
//!
//! One worker thread owns the source, so capture and inference never block
//! Tauri or tokio. The webview is only ever told *where* the user is looking;
//! what that means is the Intent Engine's business, and gaze never selects.

mod calibration;
// Landmarks only come from the camera backend.
#[cfg_attr(not(feature = "webcam"), allow(dead_code))]
mod features;
mod filter;
mod mapping;
mod pipeline;
// Pixels only come from the camera backend.
#[cfg_attr(not(feature = "webcam"), allow(dead_code))]
mod pupil;
mod replay;
#[cfg(feature = "tobii")]
mod tobii;
#[cfg(feature = "webcam")]
mod webcam;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

use calibration::{CalibrationResult, Collector, Point, PointQuality, Saved};
use mapping::Viewport;
use pipeline::{Pipeline, Reading, Tracking};

const GAZE_EVENT: &str = "brainos://gaze";
const STATUS_EVENT: &str = "brainos://gaze-status";
/// The raw per-frame features (or `null` with no face), for the live view in
/// Settings. Unlike `brainos://gaze` this flows before calibration too.
const FEATURES_EVENT: &str = "brainos://gaze-features";
const CALIBRATION_FILE: &str = "gaze-calibration.json";
const SESSION_FILE: &str = "gaze-calibration-session.json";
/// How long a calibration dot collects for unless the caller says otherwise.
const DEFAULT_DWELL_MS: u64 = 1200;

/// A backend that can say, frame by frame, what the eyes are doing.
/// `next` blocks until the next frame; it is only ever called on the worker.
pub trait GazeSource {
    fn next(&mut self) -> Result<Reading, String>;
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraInfo {
    pub id: String,
    pub name: String,
}

/// Payload of `brainos://gaze-status`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct GazeStatus {
    /// off | starting | tracking | no-face | uncalibrated | error
    state: &'static str,
    camera: Option<String>,
    fps: f32,
    error: Option<String>,
    /// The current calibration's measured error, physical px; `None` without one.
    accuracy: Option<f64>,
    /// How far the gaze point has been moved since calibration by the slow
    /// corrections (confirmed looks, the pull back into the window), in
    /// whole physical px. Zero right after a calibration.
    drift: [i32; 2],
}

struct Shared {
    status: GazeStatus,
    camera: String,
    viewport: Viewport,
    /// Size of the monitor BrainOS is on; a calibration is only valid for it.
    screen: [u32; 2],
    pipeline: Pipeline,
    /// The error the current calibration was measured at, px.
    accuracy: Option<f64>,
    collector: Option<Collector>,
    points: Vec<Point>,
}

struct Worker {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

pub struct GazeState {
    shared: Arc<Mutex<Shared>>,
    worker: Mutex<Option<Worker>>,
}

impl Default for GazeState {
    fn default() -> Self {
        let shared = Shared {
            status: GazeStatus { state: "off", camera: None, fps: 0.0, error: None, accuracy: None, drift: [0, 0] },
            camera: String::new(),
            viewport: Viewport { x: 0.0, y: 0.0, width: 1.0, height: 1.0 },
            screen: [0, 0],
            pipeline: Pipeline::new(None),
            accuracy: None,
            collector: None,
            points: Vec::new(),
        };
        Self { shared: Arc::new(Mutex::new(shared)), worker: Mutex::new(None) }
    }
}

/// A panic on the worker must not make every later command fail too.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl GazeState {
    /// Stops the camera and waits for the worker. Called on exit as well, so
    /// the camera light never outlives BrainOS.
    pub fn stop(&self) {
        if let Some(worker) = lock(&self.worker).take() {
            worker.stop.store(true, Ordering::Relaxed);
            let _ = worker.thread.join();
        }
    }
}

fn unix_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn calibration_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join(CALIBRATION_FILE)).map_err(|e| e.to_string())
}

fn replay_path() -> Option<PathBuf> {
    std::env::var_os(replay::REPLAY_ENV).map(PathBuf::from)
}

fn open_source(app: &AppHandle, camera: &str) -> Result<Box<dyn GazeSource>, String> {
    if let Some(path) = replay_path() {
        return Ok(Box::new(replay::ReplaySource::open(&path)?));
    }
    #[cfg(feature = "webcam")]
    {
        Ok(Box::new(webcam::WebcamSource::open(app, camera)?))
    }
    #[cfg(not(feature = "webcam"))]
    {
        let _ = (app, camera);
        Err("This build of BrainOS has no webcam support".into())
    }
}

/// Records the new status and tells the webview, if anything changed.
fn publish(app: &AppHandle, shared: &Mutex<Shared>, state: &'static str, fps: f32, error: Option<String>) {
    let status = {
        let mut shared = lock(shared);
        let camera = (state != "off").then(|| shared.camera.clone());
        let drift = shared.pipeline.drift().map(|v| v.round() as i32);
        let status = GazeStatus { state, camera, fps, error, accuracy: shared.accuracy, drift };
        if shared.status == status {
            return;
        }
        shared.status = status.clone();
        status
    };
    let _ = app.emit(STATUS_EVENT, status);
}

fn run(app: AppHandle, shared: Arc<Mutex<Shared>>, stop: Arc<AtomicBool>, camera: String) {
    let mut source = match open_source(&app, &camera) {
        Ok(source) => source,
        Err(error) => return publish(&app, &shared, "error", 0.0, Some(error)),
    };
    let mut recorder = replay::Recorder::from_env();
    let (mut frames, mut second, mut fps) = (0u32, Instant::now(), 0.0f32);

    while !stop.load(Ordering::Relaxed) {
        let reading = match source.next() {
            Ok(reading) => reading,
            Err(error) => return publish(&app, &shared, "error", 0.0, Some(error)),
        };
        if let Some(recorder) = recorder.as_mut() {
            recorder.write(&reading);
        }

        let _ = app.emit(
            FEATURES_EVENT,
            match &reading {
                Reading::Features(features) => Some(*features),
                _ => None,
            },
        );

        let now = unix_ms();
        let output = {
            let mut shared = lock(&shared);
            let viewport = shared.viewport;
            let output = shared.pipeline.step(reading, &viewport, now);
            if let (Some(collector), Some(input)) = (shared.collector.as_mut(), output.calibration_input) {
                collector.push(now, input);
            }
            output
        };
        if let Some(sample) = output.sample {
            let _ = app.emit(GAZE_EVENT, sample);
        }

        frames += 1;
        if second.elapsed() >= Duration::from_secs(1) {
            fps = (frames as f32 / second.elapsed().as_secs_f32()).round();
            (frames, second) = (0, Instant::now());
        }
        let state = match output.state {
            Tracking::Active => "tracking",
            Tracking::NoFace => "no-face",
            Tracking::Uncalibrated => "uncalibrated",
        };
        publish(&app, &shared, state, fps, None);
    }
    publish(&app, &shared, "off", 0.0, None);
}

/// Re-reads where the webview is on the desktop. Called when tracking starts
/// and whenever the window moves or resizes, so no frame pays for it.
pub fn refresh_viewport(window: &WebviewWindow) {
    let (Ok(position), Ok(size)) = (window.inner_position(), window.inner_size()) else {
        return;
    };
    let screen = window.current_monitor().ok().flatten().map(|m| [m.size().width, m.size().height]);
    let state = window.state::<GazeState>();
    let mut shared = lock(&state.shared);
    shared.viewport = Viewport {
        x: f64::from(position.x),
        y: f64::from(position.y),
        width: f64::from(size.width),
        height: f64::from(size.height),
    };
    if let Some(screen) = screen.filter(|s| *s != shared.screen) {
        // Another screen puts the pixels somewhere else relative to the eyes.
        shared.screen = screen;
        let saved = calibration_path(window.app_handle()).ok();
        let saved = saved.and_then(|path| Saved::load(&path, &shared.camera, screen));
        shared.accuracy = saved.as_ref().map(|s| s.error);
        shared.pipeline.set_model(saved.map(|s| s.model));
        let accuracy = shared.accuracy;
        shared.pipeline.set_accuracy(accuracy);
    }
}

#[tauri::command(async)]
pub fn gaze_list_cameras() -> Result<Vec<CameraInfo>, String> {
    if replay_path().is_some() {
        return Ok(vec![CameraInfo { id: "replay".into(), name: "Recorded session".into() }]);
    }
    #[cfg(feature = "webcam")]
    {
        webcam::list_cameras()
    }
    #[cfg(not(feature = "webcam"))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command(async)]
pub fn gaze_start(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, GazeState>,
    camera: Option<String>,
) -> Result<(), String> {
    state.stop();
    let camera = camera.unwrap_or_default();
    {
        let mut shared = lock(&state.shared);
        shared.camera = camera.clone();
        // Forces `refresh_viewport` to load the calibration for this camera.
        shared.screen = [0, 0];
        shared.pipeline = Pipeline::new(None);
        shared.accuracy = None;
        shared.collector = None;
        shared.points.clear();
    }
    refresh_viewport(&window);
    publish(&app, &state.shared, "starting", 0.0, None);

    let stop = Arc::new(AtomicBool::new(false));
    let thread = std::thread::Builder::new()
        .name("brainos-gaze".into())
        .spawn({
            let (shared, stop) = (state.shared.clone(), stop.clone());
            move || run(app, shared, stop, camera)
        })
        .map_err(|e| format!("Could not start the gaze thread: {e}"))?;
    *lock(&state.worker) = Some(Worker { stop, thread });
    Ok(())
}

#[tauri::command(async)]
pub fn gaze_stop(state: State<'_, GazeState>) {
    state.stop();
}

#[tauri::command]
pub fn gaze_status(state: State<'_, GazeState>) -> GazeStatus {
    lock(&state.shared).status.clone()
}

/// Starts a calibration run and says where the webview is, so the caller can
/// turn its dot positions into the screen pixels `gaze_calibration_point` wants.
#[tauri::command(async)]
pub fn gaze_calibration_begin(window: WebviewWindow, state: State<'_, GazeState>) -> Result<Viewport, String> {
    refresh_viewport(&window);
    let mut shared = lock(&state.shared);
    if !matches!(shared.status.state, "tracking" | "no-face" | "uncalibrated") {
        return Err("Eye tracking is not running".into());
    }
    shared.collector = None;
    shared.points.clear();
    Ok(shared.viewport)
}

/// Collects frames while the user looks at screen pixel (`x`, `y`), and
/// resolves when the dwell is over. The first 300 ms are discarded.
#[tauri::command]
pub async fn gaze_calibration_point(
    state: State<'_, GazeState>,
    x: f64,
    y: f64,
    validation: Option<bool>,
    duration_ms: Option<u64>,
    head: Option<bool>,
) -> Result<PointQuality, String> {
    let collector = Collector::new([x, y], validation.unwrap_or(false), head.unwrap_or(false));
    lock(&state.shared).collector = Some(collector);
    tokio::time::sleep(Duration::from_millis(duration_ms.unwrap_or(DEFAULT_DWELL_MS).clamp(400, 15_000))).await;

    let mut shared = lock(&state.shared);
    let collector = shared.collector.take().ok_or("The calibration was restarted")?;
    let (quality, point) = collector.finish();
    shared.points.extend(point);
    Ok(quality)
}

/// Fits the collected dots, starts using the result, and saves it.
#[tauri::command(async)]
pub fn gaze_calibration_finish(app: AppHandle, state: State<'_, GazeState>) -> Result<CalibrationResult, String> {
    let mut shared = lock(&state.shared);
    let (model, result) = calibration::fit_points(&shared.points)?;
    let path = calibration_path(&app)?;
    // The raw session (features only, no images) is kept beside the
    // calibration: it is what any tuning of the model has to be judged on.
    if let Ok(session) = serde_json::to_string(&shared.points) {
        let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path))
            .and_then(|()| std::fs::write(path.with_file_name(SESSION_FILE), session));
    }
    shared.points.clear();
    let error = result.validation_error.unwrap_or(result.fit_error);
    shared.accuracy = Some(error);
    shared.pipeline.set_model(Some(model.clone()));
    shared.pipeline.set_accuracy(Some(error));
    Saved::new(shared.camera.clone(), shared.screen, model, error).save(&path)?;
    Ok(result)
}

/// The user just chose the target centred at (`x`, `y`), in viewport
/// fractions, with some other input. Used as a free calibration point to
/// correct drift; resolves to whether it was believed. Gaze still never
/// selects anything: this runs after the fact, on a selection already made.
#[tauri::command]
pub fn gaze_confirm_look(state: State<'_, GazeState>, x: f64, y: f64) -> bool {
    let mut shared = lock(&state.shared);
    let viewport = shared.viewport;
    let target = mapping::viewport_to_screen([x, y], &viewport);
    // Further off than a quarter of the window and they were not looking at it.
    let reach = viewport.width.hypot(viewport.height) / 4.0;
    shared.pipeline.confirm_look(target, unix_ms(), reach)
}

/// The user just stared at the target covering this rectangle (viewport
/// fractions) for long enough to choose it, as with an SSVEP marker. Used
/// as a calibration point that says "somewhere on this"; resolves to
/// whether it was believed.
#[tauri::command]
pub fn gaze_confirm_stare(state: State<'_, GazeState>, x: f64, y: f64, width: f64, height: f64) -> bool {
    let mut shared = lock(&state.shared);
    let viewport = shared.viewport;
    let min = mapping::viewport_to_screen([x, y], &viewport);
    let max = mapping::viewport_to_screen([x + width, y + height], &viewport);
    let reach = viewport.width.hypot(viewport.height) / 4.0;
    shared.pipeline.confirm_stare(min, max, unix_ms(), reach)
}

/// The user is being shown a dot at (`x`, `y`), in viewport fractions, and
/// asked to look at it. Resolves to true once their eyes rested on one spot
/// and the calibration was shifted to put that spot on the dot; false while
/// they are still moving, or looking somewhere else entirely.
#[tauri::command]
pub fn gaze_recentre(state: State<'_, GazeState>, x: f64, y: f64) -> bool {
    let mut shared = lock(&state.shared);
    let viewport = shared.viewport;
    let target = mapping::viewport_to_screen([x, y], &viewport);
    // A new seat can put the point a long way off, but not across the window.
    let reach = viewport.width.hypot(viewport.height) / 3.0;
    shared.pipeline.recentre(target, unix_ms(), reach)
}

#[tauri::command(async)]
pub fn gaze_calibration_clear(app: AppHandle, state: State<'_, GazeState>) -> Result<(), String> {
    let mut shared = lock(&state.shared);
    shared.points.clear();
    shared.accuracy = None;
    shared.pipeline.set_model(None);
    shared.pipeline.set_accuracy(None);
    match std::fs::remove_file(calibration_path(&app)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}
