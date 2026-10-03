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
/// Fewer dots than this (of sixteen) and part of the screen was never seen:
/// better to say so than to fit the rest and guess.
const MIN_POINTS: usize = 10;
/// Regression inputs per frame; see `inputs`.
pub const INPUTS: usize = 18;
pub type Input = [f64; INPUTS];
const TERMS: usize = 18;
/// Bumped whenever the features or the terms change meaning, so a
/// calibration saved by an older build is not applied to new numbers.
const FORMAT: u32 = 8;
/// Ridge strengths to choose from: how hard to shrink weights the data does
/// not support.
const RIDGES: [f64; 3] = [1.0, 0.1, 0.01];
/// A richer model must beat a simpler one by this much to be chosen.
const WORTH_IT: f64 = 0.97;
/// The head step is split into this many stretches for cross-validation.
const HEAD_FOLDS: usize = 4;
/// The most an axis is stretched to undo the fit's pull towards the middle.
const MAX_STRETCH: f64 = 1.6;

/// Which terms of
/// `[1, x, y, x², xy, y², yaw, pitch, openness, px, py, gx, gy, fx, fy, hx, hy, hs]`
/// a model uses, where `x`, `y` are the mesh's iris offset, `px`, `py` the
/// pupil measured from the pixels, `gx`, `gy` the eye gaze network's output
/// and `fx`, `fy` the face gaze network's; `hx`, `hy`, `hs` are where the
/// head is in the frame and how large.
type Mask = [bool; TERMS];

/// Which eye the iris and pupil terms are read from. A camera often sees one
/// eye worse than the other (a shadow, a reflection, the head turned a
/// little); averaging that eye in spoils the good one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Eyes {
    #[default]
    Both,
    ImageLeft,
    ImageRight,
}

impl Eyes {
    /// As the user would say it: the camera's image is not mirrored, so the
    /// eye on its left is their right eye.
    fn name(self) -> &'static str {
        match self {
            Eyes::Both => "",
            Eyes::ImageLeft => ", right eye",
            Eyes::ImageRight => ", left eye",
        }
    }
}

/// Every sensible combination, simplest first. Landmarks are noisy, so every
/// extra term is a chance to fit that noise; which ones earn their place
/// differs per person, per camera and per lighting, and is decided by
/// cross-validation on the calibration itself.
fn candidates() -> Vec<(String, Mask, Eyes)> {
    let mut list = Vec::new();
    let eye_signals = [
        ("face net", false, false, false, true),
        ("gaze net", false, false, true, false),
        ("pupil", false, true, false, false),
        ("iris", true, false, false, false),
        ("face net + gaze net", false, false, true, true),
        ("face net + pupil", false, true, false, true),
        ("face net + iris", true, false, false, true),
        ("gaze net + pupil", false, true, true, false),
        ("gaze net + iris", true, false, true, false),
        ("iris + pupil", true, true, false, false),
    ];
    for (eye, iris, pupil, net, face) in eye_signals {
        for quadratic in [false, true] {
            // Curvature is only modelled for the iris offset.
            if quadratic && !iris {
                continue;
            }
            for (head, lids, place) in [
                (false, false, false),
                (false, true, false),
                (true, false, false),
                (true, true, false),
                (false, false, true),
                (false, true, true),
                (true, false, true),
                (true, true, true),
            ] {
                let name = [
                    Some(if quadratic { format!("quadratic {eye}") } else { eye.to_string() }),
                    head.then(|| "head".to_string()),
                    lids.then(|| "lids".to_string()),
                    place.then(|| "position".to_string()),
                ];
                let mask = [
                    true, iris, iris, quadratic, quadratic, quadratic, head, head, lids, pupil, pupil, net, net, face, face,
                    place, place, place,
                ];
                let name = name.into_iter().flatten().collect::<Vec<_>>().join(" + ");
                // One eye alone is only a question for readings taken per eye.
                let eyes: &[Eyes] =
                    if iris || pupil { &[Eyes::Both, Eyes::ImageLeft, Eyes::ImageRight] } else { &[Eyes::Both] };
                for &eyes in eyes {
                    list.push((format!("{name}{}", eyes.name()), mask, eyes));
                }
            }
        }
    }
    list.sort_by_key(|(_, mask, _)| mask.iter().filter(|used| **used).count());
    list
}
/// Typical spread of each input across a screen, as seen on real sessions.
/// The scale actually used is measured per calibration (`measure_scale`);
/// this is its floor and the fallback.
const TYPICAL_SCALE: Input =
    [0.03, 0.02, 0.05, 0.02, 0.05, 0.05, 0.03, 0.15, 0.1, 0.15, 0.1, 0.03, 0.02, 0.05, 0.03, 0.03, 0.03, 0.01];
/// Head-step frames whose yaw or pitch is further than this from the head
/// pose used at the dots are dropped: a face turned that far gives poor
/// landmarks, and nobody uses a screen with their head turned away from it.
/// Roughly a 20 degree turn and a 10 degree nod; the overlay's guide shows
/// the same limits (`HEAD_REACH` in calibrationPlan.ts). A tighter limit
/// tied to the spread seen at the dots kept 15 of 85 frames on a real run.
const HEAD_REACH: [f64; 2] = [0.2, 0.08];
const MIN_HEAD_FRAMES: usize = 10;

/// What the regression sees of a frame: the image-left eye's iris offset,
/// yaw, pitch, eye openness, the image-left eye's measured pupil offset, the
/// eye gaze network's direction, the face gaze network's yaw and pitch, and
/// the image-right eye's iris and pupil offsets, and where the head is in
/// the frame and how large. The lids follow the eye up and down, which makes
/// openness a stronger vertical cue than the iris offset itself.
pub fn inputs(f: &Features) -> Input {
    [
        f64::from(f.iris_l[0]),
        f64::from(f.iris_l[1]),
        f64::from(f.yaw),
        f64::from(f.pitch),
        f64::from(f.openness),
        f64::from(f.pupil_l[0]),
        f64::from(f.pupil_l[1]),
        f64::from(f.gaze[0]),
        f64::from(f.gaze[1]),
        f64::from(f.face_gaze[0]),
        f64::from(f.face_gaze[1]),
        f64::from(f.iris_r[0]),
        f64::from(f.iris_r[1]),
        f64::from(f.pupil_r[0]),
        f64::from(f.pupil_r[1]),
        f64::from(f.face[0]),
        f64::from(f.face[1]),
        f64::from(f.face[2]),
    ]
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Model {
    centre: Input,
    /// What one unit of each input is, so the ridge term treats them alike.
    scale: Input,
    #[serde(default)]
    eyes: Eyes,
    weights_x: [f64; TERMS],
    weights_y: [f64; TERMS],
    /// How far the prediction wanders (px, RMS) while the eye rests on one
    /// dot. The pipeline sizes its smoothing from this.
    pub jitter: f64,
}

fn terms(input: &Input, centre: &Input, scale: &Input, eyes: Eyes) -> [f64; TERMS] {
    let z: Input = std::array::from_fn(|i| (input[i] - centre[i]) / scale[i]);
    let of = |left: usize, right: usize| match eyes {
        Eyes::Both => (z[left] + z[right]) / 2.0,
        Eyes::ImageLeft => z[left],
        Eyes::ImageRight => z[right],
    };
    let (x, y, px, py) = (of(0, 11), of(1, 12), of(5, 13), of(6, 14));
    [1.0, x, y, x * x, x * y, y * y, z[2], z[3], z[4], px, py, z[7], z[8], z[9], z[10], z[15], z[16], z[17]]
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

type Row = (Input, [f64; 2], f64);

impl Model {
    /// `rows` are (features, the screen pixel being looked at, weight).
    /// Terms outside `mask` get a weight of zero.
    pub fn fit(rows: &[Row], mask: &Mask, eyes: Eyes, ridge: f64, scale: &Input) -> Option<Self> {
        let total: f64 = rows.iter().map(|r| r.2).sum();
        if total <= 0.0 {
            return None;
        }
        let centre: Input = std::array::from_fn(|i| rows.iter().map(|r| r.0[i] * r.2).sum::<f64>() / total);

        let mut normal = [[0.0; TERMS]; TERMS];
        let mut rhs = [[0.0; TERMS]; 2];
        for (input, target, weight) in rows {
            let row = terms(input, &centre, scale, eyes);
            for i in (0..TERMS).filter(|&i| mask[i]) {
                for j in (0..TERMS).filter(|&j| mask[j]) {
                    normal[i][j] += weight * row[i] * row[j];
                }
                rhs[0][i] += weight * row[i] * target[0];
                rhs[1][i] += weight * row[i] * target[1];
            }
        }
        for (i, row) in normal.iter_mut().enumerate() {
            // The constant term is the screen position itself; never shrink
            // it. An unused term gets the equation `w = 0`.
            row[i] += if !mask[i] { 1.0 } else if i == 0 { 0.0 } else { ridge };
        }
        let (weights_x, weights_y) = (solve(normal, rhs[0])?, solve(normal, rhs[1])?);
        Some(Self { centre, scale: *scale, eyes, weights_x, weights_y, jitter: 0.0 })
    }

    /// Every term, light shrinkage: for callers that know the data is clean.
    #[cfg(test)]
    pub fn fit_all(rows: &[Row]) -> Option<Self> {
        Self::fit(rows, &[true; TERMS], Eyes::Both, 0.01, &TYPICAL_SCALE)
    }

    /// Screen pixel these features point at.
    pub fn predict(&self, input: &Input) -> [f64; 2] {
        let row = terms(input, &self.centre, &self.scale, self.eyes);
        let dot = |w: &[f64; TERMS]| row.iter().zip(w).map(|(a, b)| a * b).sum();
        [dot(&self.weights_x), dot(&self.weights_y)]
    }
}

/// Gathers the frames seen while the user looks at one dot.
pub struct Collector {
    target: [f64; 2],
    validation: bool,
    head: bool,
    started: Option<f64>,
    samples: Vec<Input>,
}

/// One dot: every usable frame, and their average.
#[derive(Clone, Debug, Serialize)]
pub struct Point {
    pub target: [f64; 2],
    pub validation: bool,
    /// The head step: one dot held while the head turns.
    pub head: bool,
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
    pub fn new(target: [f64; 2], validation: bool, head: bool) -> Self {
        Self { target, validation, head, started: None, samples: Vec::new() }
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
            quality.ok.then_some(Point {
            target: self.target,
            validation: self.validation,
            head: self.head,
            input,
            samples: self.samples,
        });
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
    /// Which inputs cross-validation settled on, e.g. "pupil + lids".
    pub model: String,
    /// How far the gaze point wanders while the eye rests on a dot, px (RMS),
    /// before smoothing.
    pub jitter: f64,
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0usize), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / n as f64)
}

fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// One cross-validation split: fit on `train`, measure on `test`.
struct Fold {
    /// A dot, as opposed to a stretch of the head step.
    dot: bool,
    train: Vec<Row>,
    test: Vec<(Input, [f64; 2])>,
}

/// Leaves out one dot at a time (every visit to it, or the other visit
/// would give the answer away), and the head step one stretch at a time.
/// A dot is scored at its average (does the model put it in the right
/// place?); the head step frame by frame (does it stay there as the head moves?).
fn folds(training: &[Point], weight: f64) -> Vec<Fold> {
    let rows_without = |held: &dyn Fn(usize, usize) -> bool| -> Vec<Row> {
        training
            .iter()
            .enumerate()
            .flat_map(|(index, p)| {
                p.samples
                    .iter()
                    .enumerate()
                    .filter(move |(frame, _)| !held(index, *frame))
                    .map(move |(_, sample)| (*sample, p.target, weight))
            })
            .collect()
    };
    let same_dot = |a: &Point, b: &Point| !a.head && !b.head && a.target == b.target;
    let mut folds = Vec::new();
    for (index, point) in training.iter().enumerate() {
        if !point.head {
            // Later visits to a dot belong to the fold of its first.
            if training[..index].iter().any(|earlier| same_dot(earlier, point)) {
                continue;
            }
            folds.push(Fold {
                dot: true,
                train: rows_without(&|other, _| same_dot(&training[other], point)),
                test: training.iter().filter(|p| same_dot(p, point)).map(|p| (p.input, p.target)).collect(),
            });
            continue;
        }
        let stretch = point.samples.len().div_ceil(HEAD_FOLDS).max(1);
        for start in (0..point.samples.len()).step_by(stretch) {
            let held = start..start + stretch;
            folds.push(Fold {
                dot: false,
                train: rows_without(&|other, frame| other == index && held.contains(&frame)),
                test: point.samples[start..(start + stretch).min(point.samples.len())]
                    .iter()
                    .map(|sample| (*sample, point.target))
                    .collect(),
            });
        }
    }
    folds
}

fn cross_validated_error(folds: &[Fold], mask: &Mask, eyes: Eyes, ridge: f64, scale: &Input) -> Option<f64> {
    let mut total = 0.0;
    for fold in folds {
        let model = Model::fit(&fold.train, mask, eyes, ridge, scale)?;
        total += mean(fold.test.iter().map(|(input, target)| distance(model.predict(input), *target)))?;
    }
    Some(total / folds.len().max(1) as f64)
}

/// How much of the true travel across the screen the model reproduces on
/// dots it was not fitted on, per axis: 1 is all of it. Noisy inputs make a
/// regression play safe and predict towards the middle, more so the noisier
/// they are, and the user sees a gaze point that never quite reaches the
/// top and bottom rows.
fn reach(folds: &[Fold], mask: &Mask, eyes: Eyes, ridge: f64, scale: &Input) -> [f64; 2] {
    let mut pairs: Vec<([f64; 2], [f64; 2])> = Vec::new();
    for fold in folds.iter().filter(|fold| fold.dot) {
        let Some(model) = Model::fit(&fold.train, mask, eyes, ridge, scale) else { continue };
        pairs.extend(fold.test.iter().map(|(input, target)| (*target, model.predict(input))));
    }
    let n = pairs.len().max(1) as f64;
    [0, 1].map(|axis| {
        let target = pairs.iter().map(|p| p.0[axis]).sum::<f64>() / n;
        let predicted = pairs.iter().map(|p| p.1[axis]).sum::<f64>() / n;
        let spread: f64 = pairs.iter().map(|p| (p.0[axis] - target).powi(2)).sum();
        if spread <= 0.0 {
            return 1.0;
        }
        pairs.iter().map(|p| (p.0[axis] - target) * (p.1[axis] - predicted)).sum::<f64>() / spread
    })
}

/// One unit per input: how much it varies from dot to dot (signal), but
/// never less than twice what it varies within a dot (noise), so an input
/// that only carries noise is not stretched to look like one that matters.
fn measure_scale(dots: &[&Point]) -> Input {
    let n = dots.len().max(1) as f64;
    std::array::from_fn(|i| {
        let centre = dots.iter().map(|p| p.input[i]).sum::<f64>() / n;
        let between = (dots.iter().map(|p| (p.input[i] - centre).powi(2)).sum::<f64>() / n).sqrt();
        let within = (dots
            .iter()
            .map(|p| p.samples.iter().map(|s| (s[i] - p.input[i]).powi(2)).sum::<f64>() / p.samples.len().max(1) as f64)
            .sum::<f64>()
            / n)
            .sqrt();
        between.max(2.0 * within).max(TYPICAL_SCALE[i] / 2.0)
    })
}

/// Fits the non-validation dots and scores every dot against the fit.
pub fn fit_points(points: &[Point]) -> Result<(Model, CalibrationResult), String> {
    let dots: Vec<&Point> = points.iter().filter(|p| !p.validation && !p.head).collect();
    let places = dots.iter().enumerate().filter(|(i, p)| !dots[..*i].iter().any(|q| q.target == p.target)).count();
    if places < MIN_POINTS {
        return Err(format!(
            "Only {} dots could be used; at least {MIN_POINTS} are needed. Keep your eyes on each dot and try again",
            places
        ));
    }
    let scale = measure_scale(&dots);

    // The head step is only useful near the head poses the screen is used at.
    let pose: [f64; 2] = [2, 3].map(|i| dots.iter().map(|p| p.input[i]).sum::<f64>() / dots.len() as f64);
    let moderate = |sample: &Input| (0..2).all(|k| (sample[2 + k] - pose[k]).abs() <= HEAD_REACH[k]);
    let training: Vec<Point> = points
        .iter()
        .filter(|p| !p.validation)
        .filter_map(|p| {
            if !p.head {
                return Some(p.clone());
            }
            let samples: Vec<Input> = p.samples.iter().filter(|s| moderate(s)).copied().collect();
            (samples.len() >= MIN_HEAD_FRAMES).then(|| Point { samples, ..p.clone() })
        })
        .collect();

    // Every frame weighs the same, so a dot watched for longer (the head
    // step) counts for more and one cut short by blinks for less. The total
    // is scaled to the number of dots to keep the ridge term's strength
    // independent of the frame rate.
    let frames: usize = training.iter().map(|p| p.samples.len()).sum();
    let weight = training.len() as f64 / frames.max(1) as f64;
    let rows: Vec<Row> =
        training.iter().flat_map(|p| p.samples.iter().map(move |sample| (*sample, p.target, weight))).collect();

    // Pick the inputs and the shrinkage that predict left-out data best.
    let folds = folds(&training, weight);
    let candidates = candidates();
    let mut best: Option<(f64, &str, &Mask, Eyes, f64)> = None;
    for (name, mask, eyes) in &candidates {
        for ridge in RIDGES {
            let Some(error) = cross_validated_error(&folds, mask, *eyes, ridge, &scale) else { continue };
            if best.is_none_or(|(top, ..)| error < top * WORTH_IT) {
                best = Some((error, name, mask, *eyes, ridge));
            }
        }
    }
    let (_, name, mask, eyes, ridge) = best.ok_or("The calibration data could not be fitted")?;
    let mut model = Model::fit(&rows, mask, eyes, ridge, &scale).ok_or("The calibration data could not be fitted")?;

    // Undo the pull towards the middle: stretch each axis about the middle
    // of the dots by what left-out dots say is missing.
    let reach = reach(&folds, mask, eyes, ridge, &scale);
    for (axis, weights) in [&mut model.weights_x, &mut model.weights_y].into_iter().enumerate() {
        let stretch = if reach[axis] > 0.0 { (1.0 / reach[axis]).clamp(1.0, MAX_STRETCH) } else { 1.0 };
        let middle = dots.iter().map(|p| p.target[axis]).sum::<f64>() / dots.len() as f64;
        weights.iter_mut().for_each(|w| *w *= stretch);
        weights[0] += middle * (1.0 - stretch);
    }

    // How much the point shakes while the eye is still: frames against their dot's average.
    let wander: Vec<f64> = training
        .iter()
        .filter(|p| !p.head)
        .flat_map(|p| {
            let rest = model.predict(&p.input);
            let model = &model;
            p.samples.iter().map(move |sample| distance(model.predict(sample), rest).powi(2))
        })
        .collect();
    model.jitter = mean(wander.into_iter()).unwrap_or(0.0).sqrt();

    let errors: Vec<PointError> = points
        .iter()
        .map(|p| {
            let error = distance(model.predict(&p.input), p.target);
            PointError { x: p.target[0], y: p.target[1], validation: p.validation, error }
        })
        .collect();
    let of = |validation: bool| mean(errors.iter().filter(|e| e.validation == validation).map(|e| e.error));
    let result = CalibrationResult {
        fit_error: of(false).unwrap_or(0.0),
        validation_error: of(true),
        points: errors,
        model: name.to_string(),
        jitter: model.jitter,
    };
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
    /// The error the user was shown for this calibration, px.
    #[serde(default)]
    pub error: f64,
}

impl Saved {
    pub fn new(camera: String, screen: [u32; 2], model: Model, error: f64) -> Self {
        Self { format: FORMAT, camera, screen, model, error }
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
    pub fn load(path: &Path, camera: &str, screen: [u32; 2]) -> Option<Saved> {
        let saved: Saved = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        (saved.format == FORMAT && saved.camera == camera && saved.screen == screen).then_some(saved)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A plausible eye: the iris offset is a mildly curved function of where
    /// on the screen it looks, and the lids open as it looks up.
    pub fn eye_for(screen: [f64; 2]) -> Input {
        let (u, v) = (screen[0] / 1920.0 - 0.5, screen[1] / 1080.0 - 0.5);
        let iris = [0.2 * u + 0.03 * u * u, 0.06 * v - 0.01 * u * v];
        // The measured pupil follows the eye the same way; the gaze networks
        // report the direction itself.
        let [x, y] = iris;
        [x, y, 0.01, -0.02, 0.3 - 0.08 * v, x, y, 0.6 * u, 0.4 * v, 0.5 * u, -0.3 * v, x, y, x, y, 0.5, 0.3, 0.1]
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
        Point { target, validation, head: false, input, samples: vec![input; 4] }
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
            for i in [0, 5, 11, 13] {
                input[i] -= 0.5 * yaw;
            }
            input[7] -= 2.0 * yaw;
            input[9] -= 1.5 * yaw;
            input[2] += yaw;
            input
        };
        let head_step = Point {
            target: [960.0, 540.0],
            validation: false,
            head: true,
            input: eye_for([960.0, 540.0]),
            samples: (-20..=20).map(|i| turned(f64::from(i) * 0.003)).collect(),
        };
        let centre_after_turning = |points: &[Point]| fit_points(points).unwrap().0.predict(&turned(0.05))[0];

        let without = centre_after_turning(&points(&[]));
        let mut all = points(&[]);
        all.push(head_step);
        let with = centre_after_turning(&all);

        assert!((without - 960.0).abs() > 60.0, "the grid alone should be fooled, was {without}");
        assert!((with - 960.0).abs() < 40.0, "the head step should correct it, was {with}");
    }

    /// Small deterministic noise, roughly bell-shaped, in -1..1.
    pub fn noise(seed: &mut u64) -> f64 {
        let mut next = || {
            *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (*seed >> 33) as f64 / (1u64 << 31) as f64
        };
        (next() + next() + next()) / 1.5 - 1.0
    }

    #[test]
    fn noisy_landmarks_get_a_simpler_model_and_a_jitter_estimate() {
        // The same eye, but every frame's landmarks are off by a realistic amount.
        const NOISE: Input =
            [0.012, 0.012, 0.01, 0.01, 0.02, 0.012, 0.012, 0.08, 0.08, 0.08, 0.08, 0.012, 0.012, 0.012, 0.012, 0.001, 0.001, 0.001];
        let mut seed = 7;
        let noisy: Vec<Point> = grid()
            .into_iter()
            .map(|target| {
                let clean = eye_for(target);
                let samples: Vec<Input> = (0..25)
                    .map(|_| {
                        std::array::from_fn(|i| clean[i] + noise(&mut seed) * NOISE[i])
                    })
                    .collect();
                let input = std::array::from_fn(|i| samples.iter().map(|s| s[i]).sum::<f64>() / 25.0);
                Point { target, validation: false, head: false, input, samples }
            })
            .collect();
        let (model, result) = fit_points(&noisy).unwrap();
        // With a still head there is no evidence for head terms; they must not be picked up.
        assert!(!result.model.contains("head"), "chose {}", result.model);
        assert!(model.jitter > 20.0 && model.jitter < 400.0, "jitter {} px", model.jitter);
        assert!(result.fit_error < 120.0, "fit error {} px", result.fit_error);
    }

    #[test]
    fn noisy_readings_do_not_squeeze_the_point_towards_the_middle() {
        // Only the pupil follows the eye, and each frame's reading of it is
        // noisy enough that a plain fit covers under two thirds of the travel.
        let mut seed = 3;
        let dots: Vec<Point> = grid()
            .into_iter()
            .chain(grid().into_iter().rev())
            .map(|target| {
                let clean = eye_for(target);
                let samples: Vec<Input> = (0..25)
                    .map(|_| {
                        let mut frame = [0.0; INPUTS];
                        for i in [6, 14] {
                            frame[i] = clean[i] + noise(&mut seed) * 0.06;
                        }
                        for i in [5, 13] {
                            frame[i] = clean[i] + noise(&mut seed) * 0.06;
                        }
                        frame
                    })
                    .collect();
                let input = std::array::from_fn(|i| samples.iter().map(|s| s[i]).sum::<f64>() / 25.0);
                Point { target, validation: false, head: false, input, samples }
            })
            .collect();
        let (model, _) = fit_points(&dots).unwrap();
        let at = |y: f64| {
            let mut input = [0.0; INPUTS];
            for i in [5, 6, 13, 14] {
                input[i] = eye_for([960.0, y])[i];
            }
            model.predict(&input)[1]
        };
        let travel = (at(994.0) - at(86.0)) / (994.0 - 86.0);
        assert!(travel > 0.85 && travel < 1.3, "the point covers {travel} of the way from top to bottom");
    }

    #[test]
    fn the_better_eye_signal_is_chosen() {
        // The mesh's iris barely moves (as on real sessions) and is noisy, the
        // gaze networks are having a bad day; the measured pupil follows the eye.
        let mut seed = 21;
        let dots: Vec<Point> = grid()
            .into_iter()
            .map(|target| {
                let clean = eye_for(target);
                let samples: Vec<Input> = (0..25)
                    .map(|_| {
                        let mut frame = clean;
                        for i in [0, 1, 11, 12] {
                            frame[i] = clean[i] * 0.15 + noise(&mut seed) * 0.008;
                        }
                        for i in [5, 6, 13, 14] {
                            frame[i] += noise(&mut seed) * 0.008;
                        }
                        for network in &mut frame[7..11] {
                            *network = noise(&mut seed) * 0.2;
                        }
                        frame
                    })
                    .collect();
                let input = std::array::from_fn(|i| samples.iter().map(|s| s[i]).sum::<f64>() / 25.0);
                Point { target, validation: false, head: false, input, samples }
            })
            .collect();
        let (_, result) = fit_points(&dots).unwrap();
        assert!(result.model.contains("pupil"), "chose {}", result.model);
        assert!(result.fit_error < 80.0, "fit error {} px", result.fit_error);
    }

    /// Weak, noisy landmarks, and one gaze network that works while the
    /// other does not; returns the model chosen and its fit error.
    fn with_one_good_network(good: [usize; 2], bad: [usize; 2]) -> CalibrationResult {
        let mut seed = 5;
        let dots: Vec<Point> = grid()
            .into_iter()
            .map(|target| {
                let clean = eye_for(target);
                let samples: Vec<Input> = (0..25)
                    .map(|_| {
                        let mut frame = clean;
                        for i in [0, 1, 5, 6, 11, 12, 13, 14] {
                            frame[i] = clean[i] * 0.15 + noise(&mut seed) * 0.008;
                        }
                        for i in good {
                            frame[i] += noise(&mut seed) * 0.03;
                        }
                        for i in bad {
                            frame[i] = noise(&mut seed) * 0.2;
                        }
                        frame
                    })
                    .collect();
                let input = std::array::from_fn(|i| samples.iter().map(|s| s[i]).sum::<f64>() / 25.0);
                Point { target, validation: false, head: false, input, samples }
            })
            .collect();
        fit_points(&dots).unwrap().1
    }

    #[test]
    fn a_good_gaze_network_is_preferred_over_weak_landmarks() {
        let result = with_one_good_network([7, 8], [9, 10]);
        assert!(result.model.contains("gaze net") && !result.model.contains("face net"), "chose {}", result.model);
        assert!(result.fit_error < 80.0, "fit error {} px", result.fit_error);
    }

    #[test]
    fn a_good_face_network_is_preferred_over_everything_else() {
        let result = with_one_good_network([9, 10], [7, 8]);
        assert!(result.model.starts_with("face net"), "chose {}", result.model);
        assert!(result.fit_error < 80.0, "fit error {} px", result.fit_error);
    }

    #[test]
    fn an_eye_the_camera_reads_badly_is_left_out() {
        // The image-right eye (the user's left) wanders on its own; the
        // other follows the gaze. Both networks are of no use.
        let mut seed = 9;
        let dots: Vec<Point> = grid()
            .into_iter()
            .map(|target| {
                let clean = eye_for(target);
                let samples: Vec<Input> = (0..25)
                    .map(|_| {
                        let mut frame = clean;
                        for i in [0, 1, 5, 6] {
                            frame[i] += noise(&mut seed) * 0.004;
                        }
                        for i in [11, 12, 13, 14] {
                            frame[i] = noise(&mut seed) * 0.1;
                        }
                        for network in &mut frame[7..11] {
                            *network = noise(&mut seed) * 0.2;
                        }
                        frame
                    })
                    .collect();
                let input = std::array::from_fn(|i| samples.iter().map(|s| s[i]).sum::<f64>() / 25.0);
                Point { target, validation: false, head: false, input, samples }
            })
            .collect();
        let (_, result) = fit_points(&dots).unwrap();
        assert!(result.model.contains(", right eye"), "chose {}", result.model);
        assert!(result.fit_error < 80.0, "fit error {} px", result.fit_error);
    }

    #[test]
    fn a_head_that_sinks_during_calibration_is_allowed_for() {
        // Between the two visits to each dot the head sinks in the chair,
        // and every vertical reading shifts with it.
        let visit = |target: [f64; 2], sunk: f64| {
            let mut input = eye_for(target);
            for i in [1, 6, 12, 14] {
                input[i] += 0.3 * sunk;
            }
            // The lids and both networks see the same shifted eye.
            input[4] -= 0.5 * sunk;
            input[8] += 2.0 * sunk;
            input[10] -= 2.0 * sunk;
            input[16] += sunk;
            Point { target, validation: false, head: false, input, samples: vec![input; 4] }
        };
        let both: Vec<Point> =
            grid().into_iter().map(|t| visit(t, 0.0)).chain(grid().into_iter().rev().map(|t| visit(t, 0.03))).collect();
        let (model, result) = fit_points(&both).unwrap();
        assert!(result.model.contains("position"), "chose {}", result.model);
        // Sunk further than it ever was while calibrating, and still on target.
        let [_, y] = model.predict(&visit([960.0, 540.0], 0.05).input);
        assert!((y - 540.0).abs() < 60.0, "predicted y {y}");
    }

    #[test]
    fn head_frames_turned_far_away_are_left_out() {
        let mut all = points(&[]);
        // A head step where the user turned much too far: landmarks there are junk.
        let junk: Vec<Input> = (0..60)
            .map(|i| {
                let mut input = eye_for([960.0, 540.0]);
                input[2] = 0.5;
                for k in [0, 5, 11, 13] {
                    input[k] = f64::from(i) * 0.01;
                }
                input
            })
            .collect();
        all.push(Point { target: [960.0, 540.0], validation: false, head: true, input: junk[0], samples: junk });
        let (model, result) = fit_points(&all).unwrap();
        let [x, y] = model.predict(&eye_for([300.0, 800.0]));
        assert!((x - 300.0).abs() < 40.0 && (y - 800.0).abs() < 40.0, "predicted {x}, {y}");
        assert!(!result.model.contains("head"), "chose {}", result.model);
    }

    #[test]
    fn two_visits_to_a_dot_are_left_out_together() {
        let twice: Vec<Point> = points(&[]).into_iter().chain(points(&[])).collect();
        let folds = folds(&twice, 1.0);
        assert_eq!(folds.len(), 16);
        // Neither visit's frames are in the training half of its own fold.
        assert!(folds.iter().all(|f| f.test.len() == 2 && f.train.iter().all(|row| row.1 != f.test[0].1)));
    }

    #[test]
    fn too_few_points_is_an_error() {
        let few: Vec<Point> = points(&[]).into_iter().take(3).collect();
        assert!(fit_points(&few).is_err());
    }

    #[test]
    fn collector_drops_the_settling_time_and_keeps_the_rest() {
        let mut collector = Collector::new([100.0, 100.0], false, false);
        for frame in 0..30 {
            let t = 1000.0 + f64::from(frame) * 33.0;
            // The eye is still travelling during the first 300 ms.
            let x = if t - 1000.0 < SETTLE_MS { 0.9 } else { 0.1 };
            collector.push(t, [x, 0.0, 0.0, 0.0, 0.3, x, 0.0, 0.0, 0.0, 0.0, 0.0, x, 0.0, x, 0.0, 0.5, 0.3, 0.1]);
        }
        let (quality, point) = collector.finish();
        let point = point.unwrap();
        assert_eq!((quality.samples, point.samples.len()), (20, 20));
        assert!(quality.ok && quality.spread < 1e-9);
        assert!((point.input[0] - 0.1).abs() < 1e-9);
    }

    #[test]
    fn a_dot_nobody_looked_at_is_left_out() {
        let (quality, point) = Collector::new([0.0, 0.0], false, false).finish();
        assert!(!quality.ok && point.is_none());
    }

    #[test]
    fn saved_calibration_is_tied_to_camera_and_screen() {
        let (model, _) = fit_points(&points(&[])).unwrap();
        let path = std::env::temp_dir().join(format!("brainos-gaze-test-{}.json", std::process::id()));
        Saved::new("cam-a".into(), [1920, 1080], model.clone(), 42.0).save(&path).unwrap();

        // JSON does not round-trip the last bit of a float; the predictions agree.
        let saved = Saved::load(&path, "cam-a", [1920, 1080]).unwrap();
        assert_eq!(saved.error, 42.0);
        let loaded = saved.model;
        let (probe, expected) = (eye_for([300.0, 800.0]), model.predict(&eye_for([300.0, 800.0])));
        assert!((loaded.predict(&probe)[0] - expected[0]).abs() < 1e-6);
        assert!(Saved::load(&path, "cam-b", [1920, 1080]).is_none());
        assert!(Saved::load(&path, "cam-a", [2560, 1440]).is_none());

        // A file from before the features changed is not trusted.
        let old = std::fs::read_to_string(&path).unwrap().replace(&format!("\"format\":{FORMAT}"), "\"format\":1");
        std::fs::write(&path, old).unwrap();
        assert!(Saved::load(&path, "cam-a", [1920, 1080]).is_none());
        let _ = std::fs::remove_file(&path);
    }
}
