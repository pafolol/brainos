//! Learns where on the screen a set of eye features points.
//!
//! The user looks at known dots; every usable frame at a dot is one row of a
//! ridge regression from features to screen pixels. A calibration cannot pin down
//! a full second-order polynomial in all five inputs (21 terms), so the iris
//! offsets get the full quadratic and head pose and eye openness enter
//! linearly.
//!
//! Fitting frames rather than one average per dot matters for the head step:
//! there the dot stays put while the head turns, and it is exactly the
//! frame-to-frame variation that teaches the head-pose terms.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::features::Features;

/// Eyes need this long to land on a new dot and settle.
pub const SETTLE_MS: f64 = 300.0;
/// Fewer usable frames than this at a dot and it is not worth fitting.
const MIN_SAMPLES: usize = 5;
/// Fewer dots than this and the quadratic is a guess.
const MIN_POINTS: usize = 5;
/// Regression inputs per frame; see `inputs`.
pub const INPUTS: usize = 5;
pub type Input = [f64; INPUTS];
const TERMS: usize = 9;
/// Bumped whenever the features or the terms change meaning, so a
/// calibration saved by an older build is not applied to new numbers.
const FORMAT: u32 = 2;
/// Shrinks weights the data does not support. With a still head the head-pose
/// columns are nearly constant, and this is what keeps them from fitting noise.
const RIDGE: f64 = 0.01;
/// Fixed, not measured: dividing by the spread seen during calibration would
/// blow sensor noise in a near-constant input (head pose) up to full scale.
const INPUT_SCALE: Input = [0.1, 0.05, 0.2, 0.2, 0.1];

/// What the regression sees of a frame: mean iris offset of both eyes, yaw,
/// pitch, and eye openness. The lids follow the eye up and down, which makes
/// openness a stronger vertical cue than the iris offset itself.
pub fn inputs(f: &Features) -> Input {
    [
        f64::from(f.iris_l[0] + f.iris_r[0]) / 2.0,
        f64::from(f.iris_l[1] + f.iris_r[1]) / 2.0,
        f64::from(f.yaw),
        f64::from(f.pitch),
        f64::from(f.openness),
    ]
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Model {
    centre: Input,
    weights_x: [f64; TERMS],
    weights_y: [f64; TERMS],
}

fn terms(input: &Input, centre: &Input) -> [f64; TERMS] {
    let z: Input = std::array::from_fn(|i| (input[i] - centre[i]) / INPUT_SCALE[i]);
    [1.0, z[0], z[1], z[0] * z[0], z[0] * z[1], z[1] * z[1], z[2], z[3], z[4]]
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
    /// `rows` are (features, the screen pixel being looked at, weight).
    pub fn fit(rows: &[(Input, [f64; 2], f64)]) -> Option<Self> {
        let total: f64 = rows.iter().map(|r| r.2).sum();
        if total <= 0.0 {
            return None;
        }
        let centre: Input = std::array::from_fn(|i| rows.iter().map(|r| r.0[i] * r.2).sum::<f64>() / total);

        let mut normal = [[0.0; TERMS]; TERMS];
        let mut rhs = [[0.0; TERMS]; 2];
        for (input, target, weight) in rows {
            let row = terms(input, &centre);
            for i in 0..TERMS {
                for j in 0..TERMS {
                    normal[i][j] += weight * row[i] * row[j];
                }
                rhs[0][i] += weight * row[i] * target[0];
                rhs[1][i] += weight * row[i] * target[1];
            }
        }
        // The constant term is the screen position itself; never shrink it.
        for (i, row) in normal.iter_mut().enumerate().skip(1) {
            row[i] += RIDGE;
        }
        Some(Self { centre, weights_x: solve(normal, rhs[0])?, weights_y: solve(normal, rhs[1])? })
    }

    /// Screen pixel these features point at.
    pub fn predict(&self, input: &Input) -> [f64; 2] {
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
    samples: Vec<Input>,
}

/// One dot: every usable frame, and their average.
#[derive(Clone, Debug)]
pub struct Point {
    pub target: [f64; 2],
    pub validation: bool,
    pub input: Input,
    pub samples: Vec<Input>,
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
    pub fn push(&mut self, t_ms: f64, input: Input) {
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
        let input: Input = std::array::from_fn(|i| self.samples.iter().map(|s| s[i]).sum::<f64>() / n as f64);
        let variance = self.samples.iter().map(|s| (s[0] - input[0]).powi(2) + (s[1] - input[1]).powi(2)).sum::<f64>();
        let quality = PointQuality { samples: n, ok: n >= MIN_SAMPLES, spread: (variance / n as f64).sqrt() };
        let point =
            quality.ok.then_some(Point { target: self.target, validation: self.validation, input, samples: self.samples });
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
    let training: Vec<&Point> = points.iter().filter(|p| !p.validation).collect();
    if training.len() < MIN_POINTS {
        return Err(format!("Only {} usable calibration points; at least {MIN_POINTS} are needed", training.len()));
    }
    // Every frame weighs the same, so a dot watched for longer (the head
    // step) counts for more and one cut short by blinks for less. The total
    // is scaled to the number of dots to keep the ridge term's strength
    // independent of the frame rate.
    let frames: usize = training.iter().map(|p| p.samples.len()).sum();
    let weight = training.len() as f64 / frames.max(1) as f64;
    let rows: Vec<_> =
        training.iter().flat_map(|p| p.samples.iter().map(move |sample| (*sample, p.target, weight))).collect();
    let model = Model::fit(&rows).ok_or("The calibration data could not be fitted")?;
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
    #[serde(default)]
    format: u32,
    pub camera: String,
    pub screen: [u32; 2],
    pub model: Model,
}

impl Saved {
    pub fn new(camera: String, screen: [u32; 2], model: Model) -> Self {
        Self { format: FORMAT, camera, screen, model }
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string(self).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| format!("Could not save the calibration: {e}"))
    }

    /// `None` when there is nothing saved, it was made with another camera or
    /// on another screen (either one moves the eyes relative to the pixels),
    /// or by a build whose features meant something else.
    pub fn load(path: &Path, camera: &str, screen: [u32; 2]) -> Option<Model> {
        let saved: Saved = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        (saved.format == FORMAT && saved.camera == camera && saved.screen == screen).then_some(saved.model)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A plausible eye: the iris offset is a mildly curved function of where
    /// on the screen it looks, and the lids open as it looks up.
    pub fn eye_for(screen: [f64; 2]) -> Input {
        let (u, v) = (screen[0] / 1920.0 - 0.5, screen[1] / 1080.0 - 0.5);
        [0.2 * u + 0.03 * u * u, 0.06 * v - 0.01 * u * v, 0.01, -0.02, 0.3 - 0.08 * v]
    }

    pub fn grid() -> Vec<[f64; 2]> {
        let mut dots = Vec::new();
        for y in [86.0, 389.0, 691.0, 994.0] {
            for x in [154.0, 691.0, 1229.0, 1766.0] {
                dots.push([x, y]);
            }
        }
        dots
    }

    fn dot(target: [f64; 2], validation: bool) -> Point {
        let input = eye_for(target);
        Point { target, validation, input, samples: vec![input; 4] }
    }

    fn points(validation: &[[f64; 2]]) -> Vec<Point> {
        grid().into_iter().map(|t| dot(t, false)).chain(validation.iter().map(|&t| dot(t, true))).collect()
    }

    #[test]
    fn fit_recovers_a_quadratic_mapping() {
        let held_back = [[422.0, 238.0], [1498.0, 238.0], [960.0, 540.0], [422.0, 842.0], [1498.0, 842.0]];
        let (_, result) = fit_points(&points(&held_back)).unwrap();
        assert_eq!(result.points.len(), 21);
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
    fn frames_taken_while_the_head_turns_teach_head_compensation() {
        // Turning the head while fixating one dot: the iris counter-rotates.
        let turned = |yaw: f64| {
            let mut input = eye_for([960.0, 540.0]);
            input[0] -= 0.5 * yaw;
            input[2] += yaw;
            input
        };
        let head_step = Point {
            target: [960.0, 540.0],
            validation: false,
            input: eye_for([960.0, 540.0]),
            samples: (-10..=10).map(|i| turned(f64::from(i) * 0.01)).collect(),
        };
        let centre_after_turning = |points: &[Point]| fit_points(points).unwrap().0.predict(&turned(0.08))[0];

        let without = centre_after_turning(&points(&[]));
        let mut all = points(&[]);
        all.push(head_step);
        let with = centre_after_turning(&all);

        assert!((without - 960.0).abs() > 100.0, "the grid alone should be fooled, was {without}");
        assert!((with - 960.0).abs() < 40.0, "the head step should correct it, was {with}");
    }

    #[test]
    fn too_few_points_is_an_error() {
        let few: Vec<Point> = points(&[]).into_iter().take(3).collect();
        assert!(fit_points(&few).is_err());
    }

    #[test]
    fn collector_drops_the_settling_time_and_keeps_the_rest() {
        let mut collector = Collector::new([100.0, 100.0], false);
        for frame in 0..30 {
            let t = 1000.0 + f64::from(frame) * 33.0;
            // The eye is still travelling during the first 300 ms.
            let x = if t - 1000.0 < SETTLE_MS { 0.9 } else { 0.1 };
            collector.push(t, [x, 0.0, 0.0, 0.0, 0.3]);
        }
        let (quality, point) = collector.finish();
        let point = point.unwrap();
        assert_eq!((quality.samples, point.samples.len()), (20, 20));
        assert!(quality.ok && quality.spread < 1e-9);
        assert!((point.input[0] - 0.1).abs() < 1e-9);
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
        Saved::new("cam-a".into(), [1920, 1080], model.clone()).save(&path).unwrap();

        // JSON does not round-trip the last bit of a float; the predictions agree.
        let loaded = Saved::load(&path, "cam-a", [1920, 1080]).unwrap();
        let (probe, expected) = (eye_for([300.0, 800.0]), model.predict(&eye_for([300.0, 800.0])));
        assert!((loaded.predict(&probe)[0] - expected[0]).abs() < 1e-6);
        assert_eq!(Saved::load(&path, "cam-b", [1920, 1080]), None);
        assert_eq!(Saved::load(&path, "cam-a", [2560, 1440]), None);

        // A file from before the features changed is not trusted.
        let old = std::fs::read_to_string(&path).unwrap().replace(&format!("\"format\":{FORMAT}"), "\"format\":1");
        std::fs::write(&path, old).unwrap();
        assert_eq!(Saved::load(&path, "cam-a", [1920, 1080]), None);
        let _ = std::fs::remove_file(&path);
    }
}
