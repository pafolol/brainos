//! Learns where on the screen a set of eye features points.
//!
//! The user looks at known dots; each dot yields one averaged feature vector;
//! a ridge regression maps features to screen pixels. Nine dots cannot pin
//! down a full second-order polynomial in all four inputs (15 terms), so the
//! iris offsets get the full quadratic and head pose enters linearly.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::features::Features;

/// Eyes need this long to land on a new dot and settle.
pub const SETTLE_MS: f64 = 300.0;
/// Fewer usable frames than this at a dot and it is not worth fitting.
const MIN_SAMPLES: usize = 5;
/// Fewer dots than this and the quadratic is a guess.
const MIN_POINTS: usize = 5;
const TERMS: usize = 8;
/// Shrinks weights the data does not support. With a still head the head-pose
/// columns are nearly constant, and this is what keeps them from fitting noise.
const RIDGE: f64 = 0.01;
/// Fixed, not measured: dividing by the spread seen during calibration would
/// blow sensor noise in a near-constant input (head pose) up to full scale.
const INPUT_SCALE: [f64; 4] = [0.1, 0.1, 0.2, 0.2];

/// What the regression sees of a frame: mean iris offset of both eyes, yaw, pitch.
pub fn inputs(f: &Features) -> [f64; 4] {
    [
        f64::from(f.iris_l[0] + f.iris_r[0]) / 2.0,
        f64::from(f.iris_l[1] + f.iris_r[1]) / 2.0,
        f64::from(f.yaw),
        f64::from(f.pitch),
    ]
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Model {
    centre: [f64; 4],
    weights_x: [f64; TERMS],
    weights_y: [f64; TERMS],
}

fn terms(input: &[f64; 4], centre: &[f64; 4]) -> [f64; TERMS] {
    let z: [f64; 4] = std::array::from_fn(|i| (input[i] - centre[i]) / INPUT_SCALE[i]);
    [1.0, z[0], z[1], z[0] * z[0], z[0] * z[1], z[1] * z[1], z[2], z[3]]
}

/// Solves `a·w = b` by Gaussian elimination with partial pivoting.
#[allow(clippy::needless_range_loop)] // row/column indices are the algorithm
fn solve(mut a: [[f64; TERMS]; TERMS], mut b: [f64; TERMS]) -> Option<[f64; TERMS]> {
    for col in 0..TERMS {
        let pivot = (col..TERMS).max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))?;
        if a[pivot][col].abs() < 1e-12 {
            return None;
        }
        a.swap(col, pivot);
        b.swap(col, pivot);
        for row in col + 1..TERMS {
            let factor = a[row][col] / a[col][col];
            for k in col..TERMS {
                a[row][k] -= factor * a[col][k];
            }
            b[row] -= factor * b[col];
        }
    }
    let mut w = [0.0; TERMS];
    for row in (0..TERMS).rev() {
        let tail: f64 = (row + 1..TERMS).map(|k| a[row][k] * w[k]).sum();
        w[row] = (b[row] - tail) / a[row][row];
    }
    Some(w)
}

impl Model {
    /// `points` pairs a feature vector with the screen pixel it was looking at.
    pub fn fit(points: &[([f64; 4], [f64; 2])]) -> Option<Self> {
        if points.len() < MIN_POINTS {
            return None;
        }
        let n = points.len() as f64;
        let centre: [f64; 4] = std::array::from_fn(|i| points.iter().map(|p| p.0[i]).sum::<f64>() / n);

        let mut normal = [[0.0; TERMS]; TERMS];
        let mut rhs = [[0.0; TERMS]; 2];
        for (input, target) in points {
            let row = terms(input, &centre);
            for i in 0..TERMS {
                for j in 0..TERMS {
                    normal[i][j] += row[i] * row[j];
                }
                rhs[0][i] += row[i] * target[0];
                rhs[1][i] += row[i] * target[1];
            }
        }
        // The constant term is the screen position itself; never shrink it.
        for (i, row) in normal.iter_mut().enumerate().skip(1) {
            row[i] += RIDGE;
        }
        Some(Self { centre, weights_x: solve(normal, rhs[0])?, weights_y: solve(normal, rhs[1])? })
    }

    /// Screen pixel these features point at.
    pub fn predict(&self, input: &[f64; 4]) -> [f64; 2] {
        let row = terms(input, &self.centre);
        let dot = |w: &[f64; TERMS]| row.iter().zip(w).map(|(a, b)| a * b).sum();
        [dot(&self.weights_x), dot(&self.weights_y)]
    }
}

/// Gathers the frames seen while the user looks at one dot.
pub struct Collector {
    target: [f64; 2],
    validation: bool,
    started: Option<f64>,
    samples: Vec<[f64; 4]>,
}

/// One dot, reduced to its average.
#[derive(Clone, Debug)]
pub struct Point {
    pub target: [f64; 2],
    pub validation: bool,
    pub input: [f64; 4],
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointQuality {
    /// Usable frames after the settling time.
    pub samples: usize,
    /// False when there were too few to trust; the dot is left out of the fit.
    pub ok: bool,
    /// How much the eye wandered at this dot, in eye widths (RMS).
    pub spread: f64,
}

impl Collector {
    pub fn new(target: [f64; 2], validation: bool) -> Self {
        Self { target, validation, started: None, samples: Vec::new() }
    }

    /// `t_ms` is any monotonic clock; frames in the first `SETTLE_MS` are dropped.
    pub fn push(&mut self, t_ms: f64, input: [f64; 4]) {
        let started = *self.started.get_or_insert(t_ms);
        if t_ms - started >= SETTLE_MS {
            self.samples.push(input);
        }
    }

    pub fn finish(self) -> (PointQuality, Option<Point>) {
        let n = self.samples.len();
        if n == 0 {
            return (PointQuality { samples: 0, ok: false, spread: 0.0 }, None);
        }
        let input: [f64; 4] = std::array::from_fn(|i| self.samples.iter().map(|s| s[i]).sum::<f64>() / n as f64);
        let variance = self.samples.iter().map(|s| (s[0] - input[0]).powi(2) + (s[1] - input[1]).powi(2)).sum::<f64>();
        let quality = PointQuality { samples: n, ok: n >= MIN_SAMPLES, spread: (variance / n as f64).sqrt() };
        let point = quality.ok.then_some(Point { target: self.target, validation: self.validation, input });
        (quality, point)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointError {
    pub x: f64,
    pub y: f64,
    pub validation: bool,
    /// Distance between the dot and where the fit says the user looked, px.
    pub error: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationResult {
    pub points: Vec<PointError>,
    /// Mean error on the dots the fit was made from, px.
    pub fit_error: f64,
    /// Mean error on the dots held back from the fit, px: the honest number.
    /// `None` when no validation dots were collected.
    pub validation_error: Option<f64>,
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0usize), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / n as f64)
}

/// Fits the non-validation dots and scores every dot against the fit.
pub fn fit_points(points: &[Point]) -> Result<(Model, CalibrationResult), String> {
    let training: Vec<_> = points.iter().filter(|p| !p.validation).map(|p| (p.input, p.target)).collect();
    let model = Model::fit(&training)
        .ok_or_else(|| format!("Only {} usable calibration points; at least {MIN_POINTS} are needed", training.len()))?;
    let errors: Vec<PointError> = points
        .iter()
        .map(|p| {
            let [x, y] = model.predict(&p.input);
            let error = ((x - p.target[0]).powi(2) + (y - p.target[1]).powi(2)).sqrt();
            PointError { x: p.target[0], y: p.target[1], validation: p.validation, error }
        })
        .collect();
    let of = |validation: bool| mean(errors.iter().filter(|e| e.validation == validation).map(|e| e.error));
    let result = CalibrationResult { fit_error: of(false).unwrap_or(0.0), validation_error: of(true), points: errors };
    Ok((model, result))
}

/// A fitted model plus what it is only valid for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    pub camera: String,
    pub screen: [u32; 2],
    pub model: Model,
}

impl Saved {
    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string(self).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| format!("Could not save the calibration: {e}"))
    }

    /// `None` when there is nothing saved, or it was made with another camera
    /// or on another screen: either one moves the eyes relative to the pixels.
    pub fn load(path: &Path, camera: &str, screen: [u32; 2]) -> Option<Model> {
        let saved: Saved = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        (saved.camera == camera && saved.screen == screen).then_some(saved.model)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A plausible eye: screen position is a mildly curved function of the iris offset.
    pub fn eye_for(screen: [f64; 2]) -> [f64; 4] {
        let (u, v) = (screen[0] / 1920.0 - 0.5, screen[1] / 1080.0 - 0.5);
        [0.2 * u + 0.03 * u * u, 0.15 * v - 0.02 * u * v, 0.01, -0.02]
    }

    pub fn grid() -> Vec<[f64; 2]> {
        let mut dots = Vec::new();
        for y in [108.0, 540.0, 972.0] {
            for x in [192.0, 960.0, 1728.0] {
                dots.push([x, y]);
            }
        }
        dots
    }

    fn points(validation: &[[f64; 2]]) -> Vec<Point> {
        let dot = |target: [f64; 2], validation| Point { target, validation, input: eye_for(target) };
        grid().into_iter().map(|t| dot(t, false)).chain(validation.iter().map(|&t| dot(t, true))).collect()
    }

    #[test]
    fn fit_recovers_a_quadratic_mapping() {
        let held_back = [[576.0, 324.0], [1344.0, 324.0], [576.0, 756.0], [1344.0, 756.0]];
        let (_, result) = fit_points(&points(&held_back)).unwrap();
        assert_eq!(result.points.len(), 13);
        assert!(result.fit_error < 15.0, "fit error {} px", result.fit_error);
        let unseen = result.validation_error.unwrap();
        assert!(unseen < 25.0, "validation error {unseen} px");
    }

    #[test]
    fn constant_head_pose_does_not_break_the_solve() {
        // yaw and pitch never change in `eye_for`; their columns are all zero.
        let (model, _) = fit_points(&points(&[])).unwrap();
        let [x, y] = model.predict(&eye_for([960.0, 540.0]));
        assert!((x - 960.0).abs() < 15.0 && (y - 540.0).abs() < 15.0);
    }

    #[test]
    fn too_few_points_is_an_error() {
        let few: Vec<Point> = points(&[]).into_iter().take(3).collect();
        assert!(fit_points(&few).is_err());
    }

    #[test]
    fn collector_drops_the_settling_time_and_averages_the_rest() {
        let mut collector = Collector::new([100.0, 100.0], false);
        for frame in 0..30 {
            let t = 1000.0 + f64::from(frame) * 33.0;
            // The eye is still travelling during the first 300 ms.
            let x = if t - 1000.0 < SETTLE_MS { 0.9 } else { 0.1 };
            collector.push(t, [x, 0.0, 0.0, 0.0]);
        }
        let (quality, point) = collector.finish();
        assert_eq!(quality.samples, 20);
        assert!(quality.ok && quality.spread < 1e-9);
        assert!((point.unwrap().input[0] - 0.1).abs() < 1e-9);
    }

    #[test]
    fn a_dot_nobody_looked_at_is_left_out() {
        let (quality, point) = Collector::new([0.0, 0.0], false).finish();
        assert!(!quality.ok && point.is_none());
    }

    #[test]
    fn saved_calibration_is_tied_to_camera_and_screen() {
        let (model, _) = fit_points(&points(&[])).unwrap();
        let path = std::env::temp_dir().join(format!("brainos-gaze-test-{}.json", std::process::id()));
        Saved { camera: "cam-a".into(), screen: [1920, 1080], model: model.clone() }.save(&path).unwrap();

        // JSON does not round-trip the last bit of a float; the predictions agree.
        let loaded = Saved::load(&path, "cam-a", [1920, 1080]).unwrap();
        let (probe, expected) = (eye_for([300.0, 800.0]), model.predict(&eye_for([300.0, 800.0])));
        assert!((loaded.predict(&probe)[0] - expected[0]).abs() < 1e-6);
        assert_eq!(Saved::load(&path, "cam-b", [1920, 1080]), None);
        assert_eq!(Saved::load(&path, "cam-a", [2560, 1440]), None);
        let _ = std::fs::remove_file(&path);
    }
}
