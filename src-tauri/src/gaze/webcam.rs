//! The webcam backend: frames in, eye features out.
//!
//!   camera frame -> face detector (only while no face is being followed)
//!                -> face mesh with iris landmarks, on a crop around the face
//!                -> `features::from_landmarks`
//!
//! Once a face is found, the next frame's crop is placed from this frame's
//! eyes, so the detector only runs to (re)acquire. That is what keeps the
//! loop at camera rate on a CPU. Where the platform has an accelerator
//! (DirectML, Core ML) each network is timed on it and on the CPU at load,
//! and runs on whichever is faster on this machine. Everything here runs on
//! the gaze worker thread.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use nokhwa::pixel_format::RgbFormat;
use nokhwa::utils::{ApiBackend, CameraFormat, CameraIndex, FrameFormat, RequestedFormat, RequestedFormatType, Resolution};
use nokhwa::Camera;
use ort::session::{Session, SessionInputs, SessionOutputs};
use ort::value::Tensor;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

use super::features::{eye_centre, eye_width, from_landmarks, Landmark, EYE_OUTLINES, LANDMARK_COUNT};
#[cfg(test)]
use super::features::Features;
use super::pipeline::Reading;
use super::pupil::{self, Frame};
use super::{CameraInfo, GazeSource};

/// Points at a folder holding the models, instead of the bundled resources.
const MODELS_ENV: &str = "BRAINOS_GAZE_MODELS";
/// Set to keep the models on the CPU, for comparing or when a GPU driver misbehaves.
const CPU_ENV: &str = "BRAINOS_GAZE_CPU";
const DETECTOR_FILE: &str = "face_detector.onnx";
const LANDMARKS_FILE: &str = "face_landmarks.onnx";
const GAZE_FILE: &str = "gaze_estimation_adas_0002.onnx";
const FACE_GAZE_FILE: &str = "mobileone_s0_gaze.onnx";

/// The mesh sees a 256 px crop of the face, so beyond the point where the
/// face fills that crop extra resolution buys nothing. 720p keeps the crop
/// sharp when sitting further back, where 480p would be upscaled.
const WIDTH: u32 = 1280;
const HEIGHT: u32 = 720;
const FPS: u32 = 30;

const DETECTOR_SIZE: usize = 256;
const LANDMARKS_SIZE: usize = 256;
const GAZE_EYE_SIZE: usize = 60;
/// The gaze network was trained on eye crops this many corner-to-corner
/// distances wide, centred between the corners.
const GAZE_EYE_SCALE: f32 = 1.8;
/// The full-face gaze network looks at the whole face at this size.
const FACE_GAZE_SIZE: usize = 448;
/// It answers with a score for each of 90 directions, 4 degrees apart, from -180.
const FACE_GAZE_BINS: usize = 90;
const FACE_GAZE_BIN_DEGREES: f32 = 4.0;
/// What its training images were normalised with (ImageNet's mean and spread).
const FACE_GAZE_MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const FACE_GAZE_STD: [f32; 3] = [0.229, 0.224, 0.225];
/// BlazeFace (back model): a 16x16 grid with 2 anchors per cell, then 8x8 with 6.
const ANCHOR_LAYERS: [(usize, usize); 2] = [(16, 2), (8, 6)];
const MIN_DETECTION_SCORE: f32 = 0.5;
/// Below this the mesh is no longer on a face; go back to detecting.
const MIN_PRESENCE: f32 = 0.5;
/// The mesh wants the whole head with some margin, not a tight face box.
const ROI_SCALE: f32 = 1.5;
/// The crop the mesh sees is placed from the eyes, the same way every frame:
/// this many eye distances wide, its centre this many eye distances below
/// the point between them. The mesh's landmarks carry an error that depends
/// on where the face sits in its crop (measured on one photo: moving the
/// crop by 3.5% moved the iris reading by a tenth of the screen's width and
/// half its height). A crop that stayed put until the head moved, then
/// re-centred, turned that into a different constant after every movement,
/// which the calibration could not know about. Tied to the eyes, the error
/// is the same constant wherever the head is.
const ROI_EYE_DISTANCES: f32 = 3.9;
const ROI_BELOW_EYES: f32 = 0.5;
/// The mesh is run on a few copies of the crop, each nudged by this fraction
/// of its size, and the results averaged. Its landmarks carry an error that
/// depends on how the face sits on the pixel grid; nudging the grid averages
/// it out (measured: three crops cut iris noise by about 1.6x).
const NUDGES: [[f32; 2]; 3] = [[0.0, 0.0], [0.011, -0.007], [-0.008, 0.012]];

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// A square region of the frame, in frame pixels. May reach past the edges.
#[derive(Clone, Copy, Debug)]
struct Roi {
    cx: f32,
    cy: f32,
    size: f32,
}

/// Resamples `roi` to `out`x`out` floats in 0-1, bilinear, black outside the
/// frame. `planar` gives CHW (the detector), otherwise HWC (the mesh).
// ponytail: the crop is axis-aligned, so a strongly tilted head reaches the
// mesh tilted. Rotate the crop by the eye line if roll turns out to matter.
fn crop(frame: &Frame, roi: Roi, out: usize, planar: bool) -> Vec<f32> {
    let mut pixels = vec![0.0f32; out * out * 3];
    let step = roi.size / out as f32;
    let (max_x, max_y) = (frame.width as f32 - 1.0, frame.height as f32 - 1.0);
    for row in 0..out {
        let sy = roi.cy - roi.size / 2.0 + (row as f32 + 0.5) * step - 0.5;
        if sy < 0.0 || sy > max_y {
            continue;
        }
        let (y0, fy) = (sy.floor() as usize, sy.fract());
        let y1 = (y0 + 1).min(frame.height - 1);
        for col in 0..out {
            let sx = roi.cx - roi.size / 2.0 + (col as f32 + 0.5) * step - 0.5;
            if sx < 0.0 || sx > max_x {
                continue;
            }
            let (x0, fx) = (sx.floor() as usize, sx.fract());
            let x1 = (x0 + 1).min(frame.width - 1);
            for channel in 0..3 {
                let at = |x: usize, y: usize| f32::from(frame.rgb[(y * frame.width + x) * 3 + channel]);
                let top = at(x0, y0) * (1.0 - fx) + at(x1, y0) * fx;
                let bottom = at(x0, y1) * (1.0 - fx) + at(x1, y1) * fx;
                let value = (top * (1.0 - fy) + bottom * fy) / 255.0;
                let index = if planar { channel * out * out + row * out + col } else { (row * out + col) * 3 + channel };
                pixels[index] = value;
            }
        }
    }
    pixels
}

/// Turns one angle's scores into the angle, in radians: the average of the
/// directions, each weighted by how likely the network thinks it is. Finer
/// than the 4 degree steps, because neighbouring directions share the weight.
fn expected_angle(scores: &[f32]) -> f32 {
    let top = scores.iter().copied().fold(f32::MIN, f32::max);
    let (mut sum, mut total) = (0.0, 0.0);
    for (bin, score) in scores.iter().enumerate() {
        let weight = (score - top).exp();
        sum += weight * bin as f32;
        total += weight;
    }
    (sum / total * FACE_GAZE_BIN_DEGREES - 180.0).to_radians()
}

/// The networks, and nothing about cameras: an image file works as well.
pub struct Models {
    detector: Network,
    landmarks: Network,
    gaze: Network,
    face_gaze: Network,
    /// Anchor centres, 0-1 across the detector's input.
    anchors: Vec<[f32; 2]>,
    roi: Option<Roi>,
    /// When the next network checks whether it is still where it runs fastest.
    next_check: Instant,
    /// Which network checks next; they take turns.
    checking: usize,
}

/// The model on this platform's accelerator, or `None` when there is none,
/// it was switched off, or it cannot run this model.
fn load_accelerated(path: &Path) -> Option<(Session, &'static str)> {
    if std::env::var_os(CPU_ENV).is_some() {
        return None;
    }
    #[cfg(windows)]
    {
        use ort::ep::directml::PerformancePreference;
        // A laptop's default adapter is its integrated one; ask for the fast one.
        let gpu = ort::ep::DirectML::default()
            .with_performance_preference(PerformancePreference::HighPerformance)
            .build()
            .error_on_failure();
        // DirectML needs both of these off.
        return Session::builder()
            .ok()
            .and_then(|builder| builder.with_memory_pattern(false).ok())
            .and_then(|builder| builder.with_parallel_execution(false).ok())
            .and_then(|builder| builder.with_execution_providers([gpu]).ok())
            .and_then(|mut builder| builder.commit_from_file(path).ok())
            .map(|session| (session, "DirectML"));
    }
    #[cfg(target_os = "macos")]
    {
        let accelerator = ort::ep::CoreML::default().build().error_on_failure();
        return Session::builder()
            .ok()
            .and_then(|builder| builder.with_execution_providers([accelerator]).ok())
            .and_then(|mut builder| builder.commit_from_file(path).ok())
            .map(|session| (session, "Core ML"));
    }
    #[allow(unreachable_code)]
    None
}

/// Inputs of the right shape for one of the networks, as it is run each
/// frame. What is in them does not change how long a run takes.
fn probe_inputs(file: &str) -> Vec<(String, Tensor<f32>)> {
    let tensor = |shape: &[usize]| Tensor::from_array((shape.to_vec(), vec![0.5f32; shape.iter().product()])).expect("a probe tensor");
    match file {
        DETECTOR_FILE => vec![("image".into(), tensor(&[1, 3, DETECTOR_SIZE, DETECTOR_SIZE]))],
        LANDMARKS_FILE => vec![("input_12".into(), tensor(&[NUDGES.len(), LANDMARKS_SIZE, LANDMARKS_SIZE, 3]))],
        GAZE_FILE => vec![
            ("left_eye_image".into(), tensor(&[1, 3, GAZE_EYE_SIZE, GAZE_EYE_SIZE])),
            ("right_eye_image".into(), tensor(&[1, 3, GAZE_EYE_SIZE, GAZE_EYE_SIZE])),
            ("head_pose_angles_yaw_pitch_roll".into(), tensor(&[1, 3])),
        ],
        _ => vec![("input".into(), tensor(&[1, 3, FACE_GAZE_SIZE, FACE_GAZE_SIZE]))],
    }
}

/// Milliseconds one run of `session` takes, after warming up; `None` if it
/// cannot run the probe.
fn time_runs(session: &mut Session, file: &str, warm: usize, runs: usize) -> Option<f64> {
    for _ in 0..warm {
        session.run(probe_inputs(file)).ok()?;
    }
    let started = Instant::now();
    for _ in 0..runs {
        session.run(probe_inputs(file)).ok()?;
    }
    Some(started.elapsed().as_secs_f64() * 1000.0 / runs as f64)
}

/// Threads for a network on the CPU. ONNX Runtime takes one per logical core
/// by default; on a 6-core laptop four ran a frame's networks fastest (21 ms
/// against 24), plugged in and on battery, and leave cores for the interface.
const CPU_THREADS: usize = 4;

fn load_cpu(path: &Path) -> Result<Session, String> {
    Session::builder()
        .and_then(|builder| Ok(builder.with_intra_threads(CPU_THREADS)?))
        // Waiting threads sleep instead of spinning: the same speed here, and
        // a busy-waiting CPU heats a laptop into slowing down.
        .and_then(|builder| Ok(builder.with_intra_op_spinning(false)?))
        .and_then(|mut builder| builder.commit_from_file(path))
        .map_err(|e| format!("Could not load {}: {e}", path.display()))
}

/// How often one of the networks checks the other device (they take turns,
/// so each one checks every four times this).
const RECHECK_EVERY: Duration = Duration::from_secs(5);
/// The other device must be this much faster to switch: no flapping on noise.
const SWITCH_MARGIN: f64 = 0.8;

/// One network, on whichever of the CPU and the accelerator runs it faster
/// right now.
///
/// An accelerator is not always faster, and which one is changes as the
/// machine does. On a laptop measured while writing this, plugged in, the CPU
/// ran the face mesh in 11 ms and DirectML in 18 (small networks spend most
/// of a GPU run moving data there and back); on battery the CPU slowed so far
/// that DirectML won, 24 ms against 30. So a network is timed on both at
/// load, keeps the faster, keeps timing its own runs, and every so often
/// times the other device again and moves when it has become clearly faster.
struct Network {
    name: String,
    cpu: Session,
    accelerated: Option<(Session, &'static str)>,
    on_accelerator: bool,
    /// Recent milliseconds a run takes where it runs now.
    recent_ms: f64,
}

impl Network {
    fn load(path: &Path) -> Result<Self, String> {
        if !path.exists() {
            return Err(format!("Gaze model {} is missing; run `npm run models`", path.display()));
        }
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let mut cpu = load_cpu(path)?;
        let cpu_ms = time_runs(&mut cpu, &name, 3, 8);
        let mut accelerated = load_accelerated(path);
        let accelerated_ms = accelerated.as_mut().and_then(|(session, _)| time_runs(session, &name, 3, 8));
        let on_accelerator = match (cpu_ms, accelerated_ms) {
            (Some(cpu), Some(accelerated)) => accelerated < cpu,
            (None, Some(_)) => true,
            _ => false,
        };
        let shown = |ms: Option<f64>| ms.map_or("failed".to_string(), |ms| format!("{ms:.1} ms"));
        let mut network = Self { name, cpu, accelerated, on_accelerator, recent_ms: 0.0 };
        network.recent_ms = if on_accelerator { accelerated_ms } else { cpu_ms }.unwrap_or(0.0);
        match network.accelerated.as_ref().map(|(_, label)| *label) {
            Some(label) => println!(
                "gaze: {} on {} (CPU {}, {label} {})",
                network.name,
                network.device(),
                shown(cpu_ms),
                shown(accelerated_ms)
            ),
            None => println!("gaze: {} on the CPU", network.name),
        }
        Ok(network)
    }

    fn device(&self) -> &'static str {
        match &self.accelerated {
            Some((_, label)) if self.on_accelerator => label,
            _ => "the CPU",
        }
    }

    /// Runs the network where it runs now, and keeps count of how long that takes.
    fn run<'s, 'i, 'v: 'i, const N: usize>(
        &'s mut self,
        inputs: impl Into<SessionInputs<'i, 'v, N>>,
    ) -> ort::Result<SessionOutputs<'s>> {
        let started = Instant::now();
        let session = match &mut self.accelerated {
            Some((session, _)) if self.on_accelerator => session,
            _ => &mut self.cpu,
        };
        let outputs = session.run(inputs)?;
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        self.recent_ms = if self.recent_ms > 0.0 { self.recent_ms * 0.9 + ms * 0.1 } else { ms };
        Ok(outputs)
    }

    /// Times the other device for a moment, and moves there if it has become
    /// clearly faster than the recent runs here.
    fn recheck(&mut self) {
        let Some((accelerated, _)) = &mut self.accelerated else { return };
        let other = if self.on_accelerator { &mut self.cpu } else { accelerated };
        let Some(other_ms) = time_runs(other, &self.name, 1, 2) else { return };
        if self.recent_ms > 0.0 && other_ms < self.recent_ms * SWITCH_MARGIN {
            let from = self.device();
            self.on_accelerator = !self.on_accelerator;
            println!(
                "gaze: {} moves from {from} ({:.1} ms) to {} ({other_ms:.1} ms)",
                self.name,
                self.recent_ms,
                self.device()
            );
            self.recent_ms = other_ms;
        }
    }
}

impl Models {
    pub fn load(dir: &Path) -> Result<Self, String> {
        let mut anchors = Vec::new();
        for (grid, per_cell) in ANCHOR_LAYERS {
            for y in 0..grid {
                for x in 0..grid {
                    let centre = [(x as f32 + 0.5) / grid as f32, (y as f32 + 0.5) / grid as f32];
                    anchors.extend(std::iter::repeat_n(centre, per_cell));
                }
            }
        }
        Ok(Self {
            detector: Network::load(&dir.join(DETECTOR_FILE))?,
            landmarks: Network::load(&dir.join(LANDMARKS_FILE))?,
            gaze: Network::load(&dir.join(GAZE_FILE))?,
            face_gaze: Network::load(&dir.join(FACE_GAZE_FILE))?,
            anchors,
            roi: None,
            next_check: Instant::now() + RECHECK_EVERY,
            checking: 0,
        })
    }

    /// Finds the most face-like box in the whole frame.
    fn detect(&mut self, frame: &Frame) -> Result<Option<Roi>, String> {
        // Letterbox: a square around the frame, so the face keeps its shape.
        let side = frame.width.max(frame.height) as f32;
        let whole = Roi { cx: frame.width as f32 / 2.0, cy: frame.height as f32 / 2.0, size: side };
        let input = Tensor::from_array(([1, 3, DETECTOR_SIZE, DETECTOR_SIZE], crop(frame, whole, DETECTOR_SIZE, true)))
            .map_err(|e| e.to_string())?;
        let outputs = self.detector.run(ort::inputs!["image" => input]).map_err(|e| e.to_string())?;

        let mut best: Option<(f32, [f32; 4])> = None;
        let mut anchor = 0;
        for (boxes, scores) in [("box_coords_1", "box_scores_1"), ("box_coords_2", "box_scores_2")] {
            let (_, boxes) = outputs[boxes].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            let (_, scores) = outputs[scores].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            for (score, raw) in scores.iter().zip(boxes.as_chunks::<16>().0) {
                if best.is_none_or(|(top, _)| *score > top) {
                    // Offsets are in input pixels, relative to the anchor centre.
                    let scale = DETECTOR_SIZE as f32;
                    let [ax, ay] = self.anchors[anchor];
                    best = Some((*score, [raw[0] / scale + ax, raw[1] / scale + ay, raw[2] / scale, raw[3] / scale]));
                }
                anchor += 1;
            }
        }
        Ok(best.filter(|(score, _)| sigmoid(*score) >= MIN_DETECTION_SCORE).map(|(_, [x, y, w, h])| Roi {
            cx: x * side - (side - frame.width as f32) / 2.0,
            cy: y * side - (side - frame.height as f32) / 2.0,
            size: w.max(h) * side * ROI_SCALE,
        }))
    }

    /// Runs the mesh on `roi`; returns landmarks in frame pixels and the
    /// model's own "this is a face" score.
    ///
    /// The nudged crops go through the network together, as one batch: one
    /// call costs far less than one call per crop (11 ms against 26 on a
    /// laptop CPU), and the answer is the same.
    fn mesh(&mut self, frame: &Frame, roi: Roi) -> Result<(Vec<Landmark>, f32), String> {
        let crops: Vec<Roi> =
            NUDGES.iter().map(|nudge| Roi { cx: roi.cx + nudge[0] * roi.size, cy: roi.cy + nudge[1] * roi.size, size: roi.size }).collect();
        let pixels: Vec<f32> = crops.iter().flat_map(|&crop_roi| crop(frame, crop_roi, LANDMARKS_SIZE, false)).collect();
        let input = Tensor::from_array(([crops.len(), LANDMARKS_SIZE, LANDMARKS_SIZE, 3], pixels)).map_err(|e| e.to_string())?;
        let outputs = self.landmarks.run(ort::inputs!["input_12" => input]).map_err(|e| e.to_string())?;
        let (_, points) = outputs["Identity"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (_, presence) = outputs["Identity_1"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let per_crop = points.len() / crops.len();
        if per_crop < LANDMARK_COUNT * 3 || presence.len() < crops.len() {
            return Err("The landmark model returned an unexpected shape".into());
        }
        // Each crop's points, in frame pixels.
        let landmarks_of = |index: usize| -> Vec<Landmark> {
            let crop_roi = crops[index];
            let scale = crop_roi.size / LANDMARKS_SIZE as f32;
            let (left, top) = (crop_roi.cx - crop_roi.size / 2.0, crop_roi.cy - crop_roi.size / 2.0);
            points[index * per_crop..index * per_crop + LANDMARK_COUNT * 3]
                .as_chunks::<3>()
                .0
                .iter()
                .map(|p| [left + p[0] * scale, top + p[1] * scale, p[2] * scale])
                .collect()
        };
        // The plain crop decides whether there is a face at all.
        let score = sigmoid(presence[0]);
        let mut average = landmarks_of(0);
        if score < MIN_PRESENCE {
            return Ok((average, score));
        }
        for index in 1..crops.len() {
            for (sum, point) in average.iter_mut().zip(landmarks_of(index)) {
                *sum = [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]];
            }
        }
        let n = crops.len() as f32;
        average.iter_mut().for_each(|p| *p = [p[0] / n, p[1] / n, p[2] / n]);
        Ok((average, score))
    }

    /// Intel's gaze-estimation-adas-0002: both eye images in, a gaze vector
    /// out. Returns its sideways and upward parts once normalised.
    fn gaze(&mut self, frame: &Frame, landmarks: &[Landmark]) -> Result<[f32; 2], String> {
        // The network wants BGR planes of raw 0-255 values.
        let eye_image = |eye: usize| {
            let [cx, cy] = eye_centre(landmarks, eye);
            let rgb = crop(frame, Roi { cx, cy, size: eye_width(landmarks, eye) * GAZE_EYE_SCALE }, GAZE_EYE_SIZE, true);
            let plane = GAZE_EYE_SIZE * GAZE_EYE_SIZE;
            let bgr: Vec<f32> = [2, 1, 0].iter().flat_map(|&c| rgb[c * plane..(c + 1) * plane].iter().map(|v| v * 255.0)).collect();
            Tensor::from_array(([1, 3, GAZE_EYE_SIZE, GAZE_EYE_SIZE], bgr)).map_err(|e| e.to_string())
        };
        // ponytail: the head pose is passed as zero, so the network reports
        // gaze relative to the head and the calibration's own head terms
        // account for the rest. Feeding real angles needs Intel's sign
        // conventions verified against a reference implementation first.
        let head = Tensor::from_array(([1, 3], vec![0.0f32; 3])).map_err(|e| e.to_string())?;
        let outputs = self
            .gaze
            .run(ort::inputs![
                // "Left" is the person's left eye, which is on the right of the image.
                "left_eye_image" => eye_image(1)?,
                "right_eye_image" => eye_image(0)?,
                "head_pose_angles_yaw_pitch_roll" => head,
            ])
            .map_err(|e| e.to_string())?;
        let (_, vector) = outputs["Identity"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let [x, y, z] = [vector[0], vector[1], vector[2]];
        let length = (x * x + y * y + z * z).sqrt().max(1e-6);
        Ok([x / length, y / length])
    }

    /// A gaze network trained on Gaze360 that looks at the whole face, so it
    /// sees the head and the eyes together. Returns yaw and pitch in radians,
    /// relative to the camera.
    fn face_gaze(&mut self, frame: &Frame, face: Roi) -> Result<[f32; 2], String> {
        let mut pixels = crop(frame, face, FACE_GAZE_SIZE, true);
        let plane = FACE_GAZE_SIZE * FACE_GAZE_SIZE;
        for (channel, values) in pixels.chunks_mut(plane).enumerate() {
            values.iter_mut().for_each(|v| *v = (*v - FACE_GAZE_MEAN[channel]) / FACE_GAZE_STD[channel]);
        }
        let input = Tensor::from_array(([1, 3, FACE_GAZE_SIZE, FACE_GAZE_SIZE], pixels)).map_err(|e| e.to_string())?;
        let outputs = self.face_gaze.run(ort::inputs!["input" => input]).map_err(|e| e.to_string())?;
        let mut angles = [0.0; 2];
        for (angle, name) in angles.iter_mut().zip(["yaw", "pitch"]) {
            let (_, scores) = outputs[name].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            if scores.len() != FACE_GAZE_BINS {
                return Err("The face gaze model returned an unexpected shape".into());
            }
            *angle = expected_angle(scores);
        }
        Ok(angles)
    }

    /// One frame in, one reading out. `t` is milliseconds since the source started.
    pub fn read(&mut self, frame: &Frame, t: f64) -> Result<Reading, String> {
        if Instant::now() >= self.next_check {
            let networks = [&mut self.detector, &mut self.landmarks, &mut self.gaze, &mut self.face_gaze];
            let count = networks.len();
            networks.into_iter().nth(self.checking % count).expect("a network").recheck();
            self.checking += 1;
            self.next_check = Instant::now() + RECHECK_EVERY;
        }
        let Some(roi) = self.roi.or(self.detect(frame)?) else {
            return Ok(Reading::NoFace);
        };
        let (landmarks, presence) = self.mesh(frame, roi)?;
        if presence < MIN_PRESENCE {
            self.roi = None;
            return Ok(Reading::NoFace);
        }
        // Follow the face: the next crop is placed from where the eyes are now.
        let (left, right) = (eye_centre(&landmarks, 0), eye_centre(&landmarks, 1));
        let apart = (right[0] - left[0]).hypot(right[1] - left[1]);
        let around_face = Roi {
            cx: (left[0] + right[0]) / 2.0,
            cy: (left[1] + right[1]) / 2.0 + ROI_BELOW_EYES * apart,
            size: ROI_EYE_DISTANCES * apart,
        };
        self.roi = Some(around_face);
        // The mesh says where each eye is; the pixels say where it is looking.
        let pupils = [0, 1].map(|eye| pupil::locate(frame, &landmarks, &EYE_OUTLINES[eye], eye_width(&landmarks, eye)));
        let Some(mut features) = from_landmarks(&landmarks, presence, t, pupils) else {
            return Ok(Reading::NoFace);
        };
        let width = frame.width as f32;
        features.face = [(left[0] + right[0]) / 2.0 / width, (left[1] + right[1]) / 2.0 / width, apart / width];
        features.gaze = self.gaze(frame, &landmarks)?;
        // The face itself, without the margin the mesh wants around it.
        features.face_gaze = self.face_gaze(frame, Roi { size: around_face.size / ROI_SCALE, ..around_face })?;
        Ok(Reading::Features(features))
    }
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os(MODELS_ENV) {
        return Ok(PathBuf::from(dir));
    }
    app.path().resolve("resources/models", BaseDirectory::Resource).map_err(|e| e.to_string())
}

// ---- camera access, per platform ------------------------------------------------

/// macOS asks the user the first time; the answer arrives on a callback.
#[cfg(target_os = "macos")]
fn ensure_permission() -> Result<(), String> {
    if nokhwa::nokhwa_check() {
        return Ok(());
    }
    let (answer, granted) = std::sync::mpsc::channel();
    nokhwa::nokhwa_initialize(move |ok| {
        let _ = answer.send(ok);
    });
    match granted.recv_timeout(std::time::Duration::from_secs(120)) {
        Ok(true) => Ok(()),
        _ => Err("Camera access is off for BrainOS. Allow it in System Settings → Privacy & Security → Camera.".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn ensure_permission() -> Result<(), String> {
    Ok(())
}

/// Windows reports a blocked camera as a bare "access denied"; say what to do.
#[cfg(target_os = "windows")]
fn explain(error: String) -> String {
    let lower = error.to_lowercase();
    if lower.contains("80070005") || lower.contains("access is denied") || lower.contains("access denied") {
        return "Windows is blocking the camera. Turn on Settings → Privacy & security → Camera → \
                \"Let desktop apps access your camera\"."
            .into();
    }
    error
}

#[cfg(not(target_os = "windows"))]
fn explain(error: String) -> String {
    error
}

pub fn list_cameras() -> Result<Vec<CameraInfo>, String> {
    let cameras = nokhwa::query(ApiBackend::Auto).map_err(|e| explain(e.to_string()))?;
    Ok(cameras.iter().map(|c| CameraInfo { id: c.index().as_string(), name: c.human_name() }).collect())
}

fn open_camera(id: &str) -> Result<Camera, String> {
    let index = match id.parse::<u32>() {
        Ok(number) => CameraIndex::Index(number),
        Err(_) if id.is_empty() => CameraIndex::Index(0),
        Err(_) => CameraIndex::String(id.to_string()),
    };
    // Cameras disagree on which pixel formats they offer; ask for 640x480@30
    // in each common one before settling for whatever the camera prefers.
    let formats = [FrameFormat::MJPEG, FrameFormat::YUYV, FrameFormat::NV12];
    let wanted = |format| CameraFormat::new(Resolution::new(WIDTH, HEIGHT), format, FPS);
    // Exactly what is wanted first: "closest" is free to settle for a mode
    // with the right size and a lower frame rate, and some cameras list one.
    let exact = formats.map(|format| RequestedFormatType::Exact(wanted(format)));
    let closest = formats.map(|format| RequestedFormatType::Closest(wanted(format)));
    let mut last_error = String::new();
    for request in exact.into_iter().chain(closest).chain([RequestedFormatType::None]) {
        match Camera::new(index.clone(), RequestedFormat::new::<RgbFormat>(request)) {
            Ok(camera) => return Ok(camera),
            Err(error) => last_error = error.to_string(),
        }
    }
    Err(explain(format!("Could not open the camera: {last_error}")))
}

/// Where a frame's time goes, averaged and printed every few seconds when
/// `BRAINOS_GAZE_TIMING` is set: the way to tell a slow camera from slow models.
#[derive(Default)]
struct Timing {
    frames: u32,
    capture: f64,
    decode: f64,
    models: f64,
}

impl Timing {
    fn add(&mut self, capture: f64, decode: f64, models: f64) {
        self.frames += 1;
        self.capture += capture;
        self.decode += decode;
        self.models += models;
        if self.frames == 100 {
            let n = f64::from(self.frames);
            if std::env::var_os("BRAINOS_GAZE_TIMING").is_some() {
                println!(
                    "gaze: per frame, waiting for the camera {:.1} ms, decoding {:.1} ms, models {:.1} ms",
                    self.capture / n,
                    self.decode / n,
                    self.models / n
                );
            }
            *self = Self::default();
        }
    }
}

pub struct WebcamSource {
    camera: Camera,
    models: Models,
    started: Instant,
    timing: Timing,
}

impl WebcamSource {
    pub fn open(app: &AppHandle, camera: &str) -> Result<Self, String> {
        // Models first: a missing file should not flash the camera light.
        let models = Models::load(&models_dir(app)?)?;
        ensure_permission()?;
        let mut camera = open_camera(camera)?;
        camera.open_stream().map_err(|e| explain(format!("Could not start the camera: {e}")))?;
        // The frame rate it prints is not to be trusted on Windows; the size and format are.
        println!("gaze: camera format {}", camera.camera_format());
        Ok(Self { camera, models, started: Instant::now(), timing: Timing::default() })
    }
}

impl GazeSource for WebcamSource {
    fn next(&mut self) -> Result<Reading, String> {
        let begun = Instant::now();
        let buffer = self.camera.frame().map_err(|e| explain(format!("The camera stopped: {e}")))?;
        let captured = Instant::now();
        let image = buffer.decode_image::<RgbFormat>().map_err(|e| format!("Could not decode a camera frame: {e}"))?;
        let decoded = Instant::now();
        let frame = Frame { rgb: image.as_raw(), width: image.width() as usize, height: image.height() as usize };
        let reading = self.models.read(&frame, self.started.elapsed().as_secs_f64() * 1000.0);
        let ms = |from: Instant, to: Instant| to.duration_since(from).as_secs_f64() * 1000.0;
        self.timing.add(ms(begun, captured), ms(captured, decoded), ms(decoded, Instant::now()));
        reading
    }
}

impl Drop for WebcamSource {
    fn drop(&mut self) {
        let _ = self.camera.stop_stream();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_become_an_angle_between_the_steps() {
        // All the weight on direction 45 is straight ahead: 45 x 4 - 180.
        let mut scores = [-50.0f32; FACE_GAZE_BINS];
        scores[45] = 10.0;
        assert!(expected_angle(&scores).abs() < 1e-4);
        // Shared equally with the next direction: halfway, 2 degrees.
        scores[46] = 10.0;
        assert!((expected_angle(&scores).to_degrees() - 2.0).abs() < 1e-3);
    }

    /// Binary PPM (P6, 8-bit): the one image format that needs no decoder.
    fn read_ppm(path: &Path) -> (Vec<u8>, usize, usize) {
        let bytes = std::fs::read(path).expect("test image");
        let mut fields = Vec::new();
        let mut position = 0;
        while fields.len() < 4 {
            while bytes[position].is_ascii_whitespace() {
                position += 1;
            }
            let start = position;
            while !bytes[position].is_ascii_whitespace() {
                position += 1;
            }
            fields.push(String::from_utf8_lossy(&bytes[start..position]).to_string());
        }
        assert_eq!((fields[0].as_str(), fields[3].as_str()), ("P6", "255"), "need an 8-bit binary PPM");
        (bytes[position + 1..].to_vec(), fields[1].parse().unwrap(), fields[2].parse().unwrap())
    }

    /// The eye readings must not depend on where the face crop happened to
    /// be: the same frame, starting from crops shifted and resized by what a
    /// head movement leaves behind. Same environment as `models_find_a_face`.
    #[test]
    #[ignore = "needs the ONNX models and a face image"]
    fn readings_do_not_depend_on_the_crop() {
        let models_dir = PathBuf::from(std::env::var_os(MODELS_ENV).expect(MODELS_ENV));
        let image = PathBuf::from(std::env::var_os("BRAINOS_GAZE_TEST_IMAGE").expect("BRAINOS_GAZE_TEST_IMAGE"));
        let (rgb, width, height) = read_ppm(&image);
        let frame = Frame { rgb: &rgb, width, height };
        let mut models = Models::load(&models_dir).unwrap();
        for _ in 0..4 {
            models.read(&frame, 0.0).unwrap();
        }
        let settled = models.roi.unwrap();

        let mut seen: Vec<[f32; 8]> = Vec::new();
        for (dx, dy, resize) in
            [(0.0, 0.0, 1.0), (0.035, 0.0, 1.0), (-0.035, 0.0, 1.0), (0.0, 0.035, 1.0), (0.0, -0.035, 1.0), (0.0, 0.0, 1.07), (0.0, 0.0, 0.93), (0.03, -0.03, 1.05)]
        {
            // The head moved and the crop was left somewhere else; a few
            // frames later the readings must be what they were.
            models.roi = Some(Roi { cx: settled.cx + dx * settled.size, cy: settled.cy + dy * settled.size, size: settled.size * resize });
            let mut last = None;
            for _ in 0..4 {
                last = Some(models.read(&frame, 0.0).unwrap());
            }
            let Some(Reading::Features(f)) = last else { panic!("lost the face") };
            let row = [
                (f.iris_l[0] + f.iris_r[0]) / 2.0,
                (f.iris_l[1] + f.iris_r[1]) / 2.0,
                (f.pupil_l[0] + f.pupil_r[0]) / 2.0,
                (f.pupil_l[1] + f.pupil_r[1]) / 2.0,
                f.gaze[0],
                f.gaze[1],
                f.yaw,
                f.pitch,
            ];
            println!("crop {dx:+.3} {dy:+.3} x{resize:.2}: {row:.4?}");
            seen.push(row);
        }
        let spread: Vec<f32> = (0..8)
            .map(|i| seen.iter().map(|r| r[i]).fold(f32::MIN, f32::max) - seen.iter().map(|r| r[i]).fold(f32::MAX, f32::min))
            .collect();
        println!("spread iris x,y pupil x,y net x,y yaw pitch: {spread:.4?}");
        // The whole screen is about 0.15 eye widths of iris travel sideways and
        // 0.04 up and down: a crop must not move the reading by more than a
        // few percent of that.
        assert!(spread[0] < 0.006 && spread[2] < 0.006, "sideways readings move with the crop: {spread:?}");
        assert!(spread[1] < 0.003 && spread[3] < 0.003, "vertical readings move with the crop: {spread:?}");
    }

    /// Where a frame's model time goes: each network timed on its own, on the
    /// accelerator and on the CPU, as it is run each frame (the mesh on all
    /// its nudged crops at once). Needs only the models:
    ///
    ///   BRAINOS_GAZE_MODELS=resources/models cargo test --release -- --ignored model_timings --nocapture
    #[test]
    #[ignore = "needs the ONNX models"]
    fn model_timings() {
        let dir = PathBuf::from(std::env::var_os(MODELS_ENV).expect(MODELS_ENV));
        for file in [DETECTOR_FILE, LANDMARKS_FILE, GAZE_FILE, FACE_GAZE_FILE] {
            let path = dir.join(file);
            let cpu_ms = time_runs(&mut load_cpu(&path).unwrap(), file, 3, 8);
            let accelerated_ms = load_accelerated(&path).and_then(|(mut session, _)| time_runs(&mut session, file, 3, 8));
            println!("{file}: cpu {cpu_ms:.1?} ms, accelerator {accelerated_ms:.1?} ms");
        }
        // The pixel work around the networks, on a 720p frame.
        let rgb = vec![128u8; 1280 * 720 * 3];
        let frame = Frame { rgb: &rgb, width: 1280, height: 720 };
        let roi = Roi { cx: 640.0, cy: 360.0, size: 400.0 };
        let started = Instant::now();
        for _ in 0..30 {
            std::hint::black_box(crop(&frame, roi, LANDMARKS_SIZE, false));
        }
        let mesh_crop = started.elapsed().as_secs_f64() * 1000.0 / 30.0;
        let started = Instant::now();
        for _ in 0..30 {
            std::hint::black_box(crop(&frame, roi, FACE_GAZE_SIZE, true));
        }
        println!("crops: mesh {mesh_crop:.2} ms, face {:.2} ms", started.elapsed().as_secs_f64() * 1000.0 / 30.0);
    }

    /// Running the nudged crops as one batch must give each crop exactly what
    /// running it alone gives. Any image will do: this is about the batch.
    #[test]
    #[ignore = "needs the ONNX models"]
    fn batched_mesh_matches_one_crop_at_a_time() {
        let dir = PathBuf::from(std::env::var_os(MODELS_ENV).expect(MODELS_ENV));
        let mut session = Session::builder().unwrap().commit_from_file(dir.join(LANDMARKS_FILE)).unwrap();
        // A frame with structure in it, so different crops see different pixels.
        let (width, height) = (1280usize, 720usize);
        let rgb: Vec<u8> = (0..width * height * 3).map(|i| ((i * 7919) % 251) as u8).collect();
        let frame = Frame { rgb: &rgb, width, height };
        let roi = Roi { cx: 640.0, cy: 360.0, size: 400.0 };
        let crops: Vec<Vec<f32>> = NUDGES
            .iter()
            .map(|n| crop(&frame, Roi { cx: roi.cx + n[0] * roi.size, cy: roi.cy + n[1] * roi.size, size: roi.size }, LANDMARKS_SIZE, false))
            .collect();
        let run = |session: &mut Session, pixels: Vec<f32>, n: usize| {
            let input = Tensor::from_array(([n, LANDMARKS_SIZE, LANDMARKS_SIZE, 3], pixels)).unwrap();
            let outputs = session.run(ort::inputs!["input_12" => input]).unwrap();
            outputs["Identity"].try_extract_tensor::<f32>().unwrap().1.to_vec()
        };
        let together = run(&mut session, crops.concat(), crops.len());
        let per_crop = together.len() / crops.len();
        for (index, pixels) in crops.into_iter().enumerate() {
            let alone = run(&mut session, pixels, 1);
            let largest = alone.iter().zip(&together[index * per_crop..(index + 1) * per_crop]).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
            println!("crop {index}: largest difference {largest:e}");
            assert!(largest < 1e-3, "crop {index} differs by {largest} in a batch");
        }
    }

    /// Proves the inference path without a camera. Needs the models and a
    /// photo of a face looking at the camera:
    ///
    ///   BRAINOS_GAZE_MODELS=resources/models BRAINOS_GAZE_TEST_IMAGE=face.ppm \
    ///     cargo test -- --ignored models_find_a_face
    #[test]
    #[ignore = "needs the ONNX models and a face image"]
    fn models_find_a_face() {
        let models_dir = PathBuf::from(std::env::var_os(MODELS_ENV).expect(MODELS_ENV));
        let image = PathBuf::from(std::env::var_os("BRAINOS_GAZE_TEST_IMAGE").expect("BRAINOS_GAZE_TEST_IMAGE"));
        let (rgb, width, height) = read_ppm(&image);
        let frame = Frame { rgb: &rgb, width, height };
        let mut models = Models::load(&models_dir).unwrap();

        // Once through the detector, then following the face.
        let mut passes = Vec::new();
        for pass in 0..4 {
            let Reading::Features(features) = models.read(&frame, 0.0).unwrap() else {
                panic!("no face found on pass {pass}");
            };
            println!("pass {pass}: {features:?}");
            assert!(features.score > 0.9);
            assert!(features.openness > 0.1 && features.openness < 0.6);
            assert!(features.iris_l[0].abs() < 0.3 && features.iris_r[0].abs() < 0.3);
            // Looking roughly at the camera, not off to one side.
            assert!(features.face_gaze.iter().all(|angle| angle.to_degrees().abs() < 30.0));
            passes.push(features);
        }
        let started = Instant::now();
        for _ in 0..20 {
            models.read(&frame, 0.0).unwrap();
        }
        println!("one frame takes {:.1} ms", started.elapsed().as_secs_f64() * 1000.0 / 20.0);
        // A face that does not move must give the same numbers every frame:
        // the crop has settled, so it adds no jitter of its own.
        let settled = |f: &Features| [f.iris_l[0], f.iris_l[1], f.iris_r[0], f.iris_r[1], f.pupil_l[0], f.pupil_l[1]];
        for (a, b) in settled(&passes[2]).iter().zip(settled(&passes[3])) {
            assert!((a - b).abs() < 0.001, "a still face read {a} then {b}");
        }

        // A blank frame must lose the face, not hallucinate one.
        let blank = vec![0u8; width * height * 3];
        let empty = Frame { rgb: &blank, width, height };
        assert!(matches!(models.read(&empty, 0.0).unwrap(), Reading::NoFace));
        assert!(matches!(models.read(&empty, 0.0).unwrap(), Reading::NoFace));
    }
}
