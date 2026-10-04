//! Everything between "what the camera saw" and "what the webview is told".
//!
//!   Reading -> confidence (blink, face lost) -> calibration model -> outlier
//!   gate -> One Euro -> screen px -> viewport 0-1 -> Sample
//!
//! Pure and clock-free (the caller passes the time), so a recorded session
//! replays to the same samples on a machine with no camera.

use serde::Serialize;

use std::collections::VecDeque;

use super::calibration::{inputs, Input, Model};
use super::features::{blink_factor, Features};
use super::filter::{OneEuro, OutlierGate};
use super::mapping::{screen_to_viewport, Viewport};

/// What a source reports for one frame.
#[derive(Clone, Copy, Debug)]
pub enum Reading {
    /// Eye features that still need a calibration to become a screen point.
    Features(Features),
    /// A tracker that already knows the screen point (physical px), e.g. Tobii.
    #[allow(dead_code)]
    Screen { x: f64, y: f64, confidence: f32 },
    NoFace,
}

/// Payload of `brainos://gaze`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Sample {
    /// 0-1 across the webview; outside that range when looking off-window.
    pub x: f64,
    pub y: f64,
    pub confidence: f32,
    /// Unix milliseconds.
    pub timestamp: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tracking {
    Active,
    NoFace,
    Uncalibrated,
}

pub struct Output {
    pub state: Tracking,
    pub sample: Option<Sample>,
    /// Set when the frame is clean enough to calibrate from.
    pub calibration_input: Option<Input>,
}

/// A jump this large (px) must persist for a second frame to be believed.
const OUTLIER_PX: f64 = 250.0;
/// The gaze has moved to a new fixation when the median of the last few
/// predictions is this many jitters away from the smoothed point...
const JUMP_JITTERS: f64 = 3.0;
/// ...and at least this far in pixels.
const JUMP_MIN_PX: f64 = 40.0;
const JUMP_WINDOW: usize = 7;
/// A gap this long means the filters' history is stale.
const STALE_MS: f64 = 500.0;
/// The lids are still moving just after a blink; landmarks then are unreliable.
const BLINK_RECOVERY_MS: f64 = 100.0;
/// Below this the lids hide too much of the iris to trust its position.
const BLINK_USABLE: f32 = 0.7;
/// How slowly "what open looks like" forgets (per frame).
const OPEN_REFERENCE_DECAY: f32 = 0.999;
/// How much of the way it moves towards a wider eye per frame. One frame
/// with a wrong mesh must not redefine "open" for the next half minute.
const OPEN_REFERENCE_RISE: f32 = 0.1;
/// Faces the model is this unsure about are not calibrated from.
const MIN_CALIBRATION_SCORE: f32 = 0.5;
/// Drift correction looks at the predictions of the last this-many ms.
const LOOK_WINDOW_MS: f64 = 400.0;
const LOOK_MIN_FRAMES: usize = 3;
/// How much of the observed error one confirmed look removes. Small, because
/// "the user was looking at what they selected" is likely, not certain, and
/// the centre of a large target is only roughly where they looked.
const DRIFT_GAIN: f64 = 0.2;
/// A stare is seconds of looking at one thing on purpose (an SSVEP marker,
/// held until the decoder was sure), so it is believed more than a
/// selection, and judged over more of what led up to it.
const STARE_GAIN: f64 = 0.5;
const STARE_WINDOW_MS: f64 = 1200.0;
/// Re-centring looks at the predictions of the last this-many ms.
const RECENTRE_WINDOW_MS: f64 = 800.0;
const RECENTRE_MIN_FRAMES: usize = 8;
/// The eyes count as resting when the predictions stay this close together
/// (RMS, px), or four times the calibration's own shake if that is more.
const RECENTRE_SPREAD_PX: f64 = 120.0;
/// And as settled when the first and second half of those predictions
/// average to within this of each other (px), or twice what shake explains.
const RECENTRE_SETTLED_PX: f64 = 60.0;
/// A point that sits outside the window is pulled back to its edge by this
/// share of the overshoot per frame: about twenty seconds to get there.
/// Someone using the window is looking inside it, so a point that stays out
/// has drifted; a glance down at the keyboard is too short to matter.
const EDGE_GAIN: f64 = 0.002;
/// How far past an edge, as a share of the window's size on that axis, a
/// point can be and still count as drift. Further out than this the user is
/// simply looking somewhere else (another window, the keyboard, a person),
/// for as long as they like, and pulling the point back would teach the
/// tracker an error that stays when they look at the window again.
const EDGE_REACH: f64 = 0.35;
/// A point this many calibration errors past an edge is still just the
/// tracker's ordinary error on someone looking at the edge, not drift.
/// Targets sit at the edges (the action markers, the system bar), and half
/// of the readings on one fall outside the window; pulling those back, and
/// only those, would walk the whole mapping inwards a little with every
/// look at an edge.
const EDGE_SLACK_ERRORS: f64 = 2.0;

pub struct Pipeline {
    model: Option<Model>,
    gate: OutlierGate,
    filter_x: OneEuro,
    filter_y: OneEuro,
    /// Last filtered point, screen px. Re-sent with low confidence while blind.
    last_point: Option<[f64; 2]>,
    last_time: f64,
    /// The most open this user's eyes have recently been.
    open_reference: f32,
    blink_until: f64,
    /// The last few points fed to the filter, for telling a new fixation from noise.
    window: VecDeque<[f64; 2]>,
    /// How far from the smoothed point counts as a new fixation; infinite
    /// when the source's noise is unknown.
    jump: f64,
    /// Recent raw predictions (time, screen px), before any correction.
    recent: VecDeque<(f64, [f64; 2])>,
    /// Slow correction for drift since calibration (the head settling into
    /// a new position), learnt from targets the user is known to have looked at.
    drift: [f64; 2],
    /// How far past an edge a point may be before it counts as drift, px.
    edge_slack: f64,
}

impl Pipeline {
    pub fn new(model: Option<Model>) -> Self {
        let mut pipeline = Self {
            model: None,
            gate: OutlierGate::new(OUTLIER_PX),
            filter_x: OneEuro::for_gaze(),
            filter_y: OneEuro::for_gaze(),
            window: VecDeque::new(),
            jump: f64::INFINITY,
            last_point: None,
            last_time: 0.0,
            open_reference: 0.0,
            blink_until: 0.0,
            recent: VecDeque::new(),
            drift: [0.0, 0.0],
            edge_slack: 0.0,
        };
        pipeline.set_model(model);
        pipeline
    }

    /// Installs a calibration and sizes the smoothing to how noisy it found
    /// this user's gaze to be: a fixation filter. Within a fixation the point
    /// is smoothed hard; when the eyes move to a new one it jumps there.
    pub fn set_model(&mut self, model: Option<Model>) {
        let jitter = model.as_ref().map_or(0.0, |m| m.jitter);
        self.model = model;
        self.gate = OutlierGate::new(OUTLIER_PX.max(4.0 * jitter));
        self.filter_x = OneEuro::for_jitter(jitter);
        self.filter_y = OneEuro::for_jitter(jitter);
        self.jump = if jitter > 0.0 { (JUMP_JITTERS * jitter).max(JUMP_MIN_PX) } else { f64::INFINITY };
        self.drift = [0.0, 0.0];
        self.recent.clear();
        self.forget();
    }

    /// The user just chose the target at `target` (screen px) with another
    /// input, so that is very likely where they were looking: nudge the
    /// mapping towards it. `reach` is how far off (px) the gaze may have been
    /// for this to be believed; further than that and they were not looking.
    /// Returns whether the look was used.
    /// Tells the pipeline how far off the calibration measured itself to be
    /// (mean error, screen px), which is how far outside the window a point
    /// can be without that meaning anything. `None` without a calibration.
    pub fn set_accuracy(&mut self, error: Option<f64>) {
        self.edge_slack = EDGE_SLACK_ERRORS * error.filter(|e| e.is_finite()).unwrap_or(0.0).max(0.0);
    }

    /// The correction currently added to every prediction, in screen px.
    pub fn drift(&self) -> [f64; 2] {
        self.drift
    }

    pub fn confirm_look(&mut self, target: [f64; 2], now_ms: f64, reach: f64) -> bool {
        let recent: Vec<[f64; 2]> =
            self.recent.iter().filter(|(t, _)| now_ms - t <= LOOK_WINDOW_MS).map(|(_, p)| *p).collect();
        if recent.len() < LOOK_MIN_FRAMES {
            return false;
        }
        let n = recent.len() as f64;
        let looked = [0, 1].map(|axis| recent.iter().map(|p| p[axis]).sum::<f64>() / n + self.drift[axis]);
        let error = [target[0] - looked[0], target[1] - looked[1]];
        if error[0].hypot(error[1]) > reach {
            return false;
        }
        self.drift = [self.drift[0] + DRIFT_GAIN * error[0], self.drift[1] + DRIFT_GAIN * error[1]];
        true
    }

    /// The user has just stared at something that covers the screen
    /// rectangle from `min` to `max` (px). Where on it is not known, so the
    /// gaze point is only moved as far as the rectangle: a point already on
    /// it is left alone, one beside it is brought towards its nearest edge.
    /// That makes a long, thin target correct the axis it is thin on and
    /// leave the other be. False when there is no recent gaze, or it was
    /// further from the rectangle than `reach`.
    pub fn confirm_stare(&mut self, min: [f64; 2], max: [f64; 2], now_ms: f64, reach: f64) -> bool {
        let recent: Vec<[f64; 2]> =
            self.recent.iter().filter(|(t, _)| now_ms - t <= STARE_WINDOW_MS).map(|(_, p)| *p).collect();
        if recent.len() < LOOK_MIN_FRAMES {
            return false;
        }
        let n = recent.len() as f64;
        let looked = [0, 1].map(|axis| recent.iter().map(|p| p[axis]).sum::<f64>() / n + self.drift[axis]);
        let error = [0, 1].map(|axis| looked[axis].clamp(min[axis].min(max[axis]), max[axis].max(min[axis])) - looked[axis]);
        if error[0].hypot(error[1]) > reach {
            return false;
        }
        self.drift = [self.drift[0] + STARE_GAIN * error[0], self.drift[1] + STARE_GAIN * error[1]];
        true
    }

    /// The user was asked to look at `target` (screen px) and nothing else:
    /// if the eyes have been resting on one spot, that spot is the target,
    /// and the whole of the difference is corrected at once. Unlike
    /// `confirm_look` this is a deliberate look at a known point, so it is
    /// believed in full. False while the eyes are still moving, or when
    /// they rest further from the target than `reach`.
    pub fn recentre(&mut self, target: [f64; 2], now_ms: f64, reach: f64) -> bool {
        let recent: Vec<[f64; 2]> =
            self.recent.iter().filter(|(t, _)| now_ms - t <= RECENTRE_WINDOW_MS).map(|(_, p)| *p).collect();
        if recent.len() < RECENTRE_MIN_FRAMES {
            return false;
        }
        let n = recent.len() as f64;
        let mean = [0, 1].map(|axis| recent.iter().map(|p| p[axis]).sum::<f64>() / n);
        let spread = (recent.iter().map(|p| (p[0] - mean[0]).powi(2) + (p[1] - mean[1]).powi(2)).sum::<f64>() / n).sqrt();
        let jitter = self.model.as_ref().map_or(0.0, |m| m.jitter);
        if spread > RECENTRE_SPREAD_PX.max(4.0 * jitter) {
            return false;
        }
        // A shaky calibration passes that test wherever the eyes go, so also
        // ask that they were in the same place early in the window as late.
        // Otherwise the look across to the dot is averaged in with the rest
        // on it, and the correction is made towards somewhere in between.
        let (early, late) = recent.split_at(recent.len() / 2);
        let middle = |half: &[[f64; 2]]| [0, 1].map(|axis| half.iter().map(|p| p[axis]).sum::<f64>() / half.len() as f64);
        let (early, late) = (middle(early), middle(late));
        // Two half-averages of a rest differ by about this much from shake alone.
        let by_chance = jitter * (4.0 / n).sqrt();
        if (late[0] - early[0]).hypot(late[1] - early[1]) > RECENTRE_SETTLED_PX.max(2.0 * by_chance) {
            return false;
        }
        let error = [target[0] - mean[0] - self.drift[0], target[1] - mean[1] - self.drift[1]];
        if error[0].hypot(error[1]) > reach {
            return false;
        }
        self.drift = [self.drift[0] + error[0], self.drift[1] + error[1]];
        // The point belongs somewhere else now; do not glide there.
        self.forget();
        true
    }

    fn forget(&mut self) {
        self.window.clear();
        self.gate.reset();
        self.filter_x.reset();
        self.filter_y.reset();
    }

    /// `now_ms` is Unix milliseconds; it stamps the sample and drives the filters.
    pub fn step(&mut self, reading: Reading, viewport: &Viewport, now_ms: f64) -> Output {
        let sample = |point: [f64; 2], confidence: f32| {
            let [x, y] = screen_to_viewport(point, viewport);
            Sample { x, y, confidence, timestamp: now_ms }
        };
        // Blind frames repeat the last point at a confidence the Intent Engine
        // discards, rather than inventing coordinates.
        let blind = |last: Option<[f64; 2]>, confidence: f32| last.map(|point| sample(point, confidence));

        match reading {
            Reading::NoFace => {
                self.forget();
                Output { state: Tracking::NoFace, sample: blind(self.last_point, 0.0), calibration_input: None }
            }
            Reading::Screen { x, y, confidence } => {
                let point = self.smooth([x, y], now_ms);
                Output { state: Tracking::Active, sample: point.map(|p| sample(p, confidence)), calibration_input: None }
            }
            Reading::Features(features) => {
                let eyes = self.eyes_open(&features, now_ms);
                let confidence = (features.score * eyes).clamp(0.0, 1.0);
                let input = inputs(&features);
                let clean = eyes >= 1.0 && features.score >= MIN_CALIBRATION_SCORE;
                let calibration_input = clean.then_some(input);

                let Some(model) = &self.model else {
                    return Output { state: Tracking::Uncalibrated, sample: None, calibration_input };
                };
                let predicted = model.predict(&input);
                let usable = eyes >= BLINK_USABLE && predicted.iter().all(|v| v.is_finite());
                let sample = if usable {
                    self.recent.push_back((now_ms, predicted));
                    if self.recent.len() > 30 {
                        self.recent.pop_front();
                    }
                    let corrected = [predicted[0] + self.drift[0], predicted[1] + self.drift[1]];
                    let (from, size) = ([viewport.x, viewport.y], [viewport.width, viewport.height]);
                    for axis in 0..2 {
                        let inside = corrected[axis].clamp(from[axis], from[axis] + size[axis]);
                        let reach = EDGE_REACH * size[axis];
                        let overshoot = inside - corrected[axis];
                        // Only what lies beyond the tracker's own error counts as drift.
                        let excess = overshoot.signum() * (overshoot.abs() - self.edge_slack).max(0.0);
                        if overshoot.abs() <= reach {
                            self.drift[axis] += EDGE_GAIN * excess;
                        }
                        // The slow corrections are for small slips. Whatever
                        // adds to them, they never amount to more than that.
                        self.drift[axis] = self.drift[axis].clamp(-reach, reach);
                    }
                    self.smooth(corrected, now_ms).map(|p| sample(p, confidence))
                } else {
                    blind(self.last_point, confidence.min(0.1))
                };
                Output { state: Tracking::Active, sample, calibration_input }
            }
        }
    }

    /// 0 (shut) to 1 (open), judged against this user's own open eye.
    fn eyes_open(&mut self, features: &Features, now_ms: f64) -> f32 {
        self.open_reference = if self.open_reference <= 0.0 {
            features.openness
        } else if features.openness > self.open_reference {
            self.open_reference + (features.openness - self.open_reference) * OPEN_REFERENCE_RISE
        } else {
            self.open_reference * OPEN_REFERENCE_DECAY
        };
        let factor = blink_factor(features.openness, self.open_reference);
        if factor < BLINK_USABLE {
            self.blink_until = now_ms + BLINK_RECOVERY_MS;
        }
        if now_ms < self.blink_until {
            0.0
        } else {
            factor
        }
    }

    fn smooth(&mut self, point: [f64; 2], now_ms: f64) -> Option<[f64; 2]> {
        if now_ms - self.last_time > STALE_MS {
            self.forget();
        }
        let dt = (now_ms - self.last_time) / 1000.0;
        self.last_time = now_ms;
        // A held outlier keeps the previous point on screen.
        let Some(accepted) = self.gate.accept(point) else {
            return self.last_point;
        };
        self.window.push_back(accepted);
        if self.window.len() > JUMP_WINDOW {
            self.window.pop_front();
        }
        // A median ignores the odd wild frame, so it moves only when most of
        // the recent frames agree the eyes are somewhere else.
        if let (Some(last), true) = (self.last_point, self.window.len() >= JUMP_WINDOW) {
            let median = [0, 1].map(|axis| {
                let mut values: Vec<f64> = self.window.iter().map(|p| p[axis]).collect();
                values.sort_by(f64::total_cmp);
                values[values.len() / 2]
            });
            if (median[0] - last[0]).hypot(median[1] - last[1]) > self.jump {
                self.filter_x.reset();
                self.filter_y.reset();
                self.last_point = Some([self.filter_x.filter(median[0], dt), self.filter_y.filter(median[1], dt)]);
                return self.last_point;
            }
        }
        let smoothed = [self.filter_x.filter(accepted[0], dt), self.filter_y.filter(accepted[1], dt)];
        self.last_point = Some(smoothed);
        self.last_point
    }
}

#[cfg(test)]
pub mod tests {
    use super::super::calibration::tests::{eye_for, grid, noise};
    use super::*;

    /// The Intent Engine's confidence floor (`GAZE_MIN_CONFIDENCE` in runtime.ts).
    const MIN_CONFIDENCE: f32 = 0.5;
    const SCREEN: Viewport = Viewport { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };

    pub fn looking_at(screen: [f64; 2], openness: f32) -> Features {
        let [x, y, yaw, pitch, _, _, _, gx, gy, fx, fy, ..] = eye_for(screen).map(|v| v as f32);
        Features {
            iris_l: [x, y],
            iris_r: [x, y],
            pupil_l: [x, y],
            pupil_r: [x, y],
            gaze: [gx, gy],
            face_gaze: [fx, fy],
            face: [0.5, 0.3, 0.1],
            yaw,
            pitch,
            openness,
            score: 0.95,
            t: 0.0,
        }
    }

    pub fn model() -> Model {
        // Tests here hold the lids at 0.3, so the model must not lean on them.
        let rows: Vec<_> = grid()
            .into_iter()
            .map(|target| {
                let mut input = eye_for(target);
                input[4] = 0.3;
                (input, target, 1.0)
            })
            .collect();
        Model::fit_all(&rows).unwrap()
    }

    fn run(pipeline: &mut Pipeline, frames: &[Reading]) -> Vec<Output> {
        frames
            .iter()
            .enumerate()
            .map(|(i, frame)| pipeline.step(*frame, &SCREEN, 1_000_000.0 + i as f64 * 33.0))
            .collect()
    }

    #[test]
    fn steady_gaze_lands_where_the_user_looks() {
        let mut pipeline = Pipeline::new(Some(model()));
        let frames = vec![Reading::Features(looking_at([1440.0, 270.0], 0.3)); 10];
        let last = run(&mut pipeline, &frames).pop().unwrap();
        let sample = last.sample.unwrap();
        assert_eq!(last.state, Tracking::Active);
        assert!((sample.x - 0.75).abs() < 0.02 && (sample.y - 0.25).abs() < 0.02, "{sample:?}");
        assert!(sample.confidence > 0.9);
    }

    #[test]
    fn a_blink_drops_confidence_and_freezes_the_point() {
        let mut pipeline = Pipeline::new(Some(model()));
        let open = Reading::Features(looking_at([960.0, 540.0], 0.3));
        // Lids closing drag the iris landmarks somewhere meaningless.
        let mut shut = looking_at([100.0, 1000.0], 0.03);
        shut.score = 0.95;
        let frames = [open, open, open, Reading::Features(shut), Reading::Features(shut), open, open, open, open, open];
        let outputs = run(&mut pipeline, &frames);

        let before = outputs[2].sample.unwrap();
        for blinking in &outputs[3..5] {
            let sample = blinking.sample.unwrap();
            assert!(sample.confidence < MIN_CONFIDENCE);
            assert_eq!((sample.x, sample.y), (before.x, before.y));
        }
        // Still recovering one frame after the lids reopen...
        assert!(outputs[5].sample.unwrap().confidence < MIN_CONFIDENCE);
        // ...and trusted again shortly after.
        assert!(outputs[9].sample.unwrap().confidence > 0.9);
    }

    #[test]
    fn one_frame_with_a_wrong_mesh_does_not_turn_open_eyes_into_blinks() {
        let mut pipeline = Pipeline::new(None);
        let open = Reading::Features(looking_at([960.0, 540.0], 0.3));
        // A glitch: the lids measured three times further apart than they are.
        let glitch = Reading::Features(looking_at([960.0, 540.0], 0.9));
        let outputs = run(&mut pipeline, &[open, open, glitch, open, open, open, open, open]);
        assert!(outputs[4..].iter().all(|o| o.calibration_input.is_some()));
    }

    #[test]
    fn a_lost_face_reports_zero_confidence() {
        let mut pipeline = Pipeline::new(Some(model()));
        let open = Reading::Features(looking_at([960.0, 540.0], 0.3));
        let outputs = run(&mut pipeline, &[open, open, Reading::NoFace]);
        assert_eq!(outputs[2].state, Tracking::NoFace);
        assert_eq!(outputs[2].sample.unwrap().confidence, 0.0);
    }

    #[test]
    fn nothing_is_emitted_before_calibration() {
        let mut pipeline = Pipeline::new(None);
        let outputs = run(&mut pipeline, &[Reading::Features(looking_at([960.0, 540.0], 0.3)), Reading::NoFace]);
        assert_eq!(outputs[0].state, Tracking::Uncalibrated);
        assert!(outputs[0].sample.is_none() && outputs[1].sample.is_none());
        // The frame is still good enough to calibrate from.
        assert!(outputs[0].calibration_input.is_some());
    }

    #[test]
    fn blinks_are_not_calibrated_from() {
        let mut pipeline = Pipeline::new(None);
        let open = Reading::Features(looking_at([960.0, 540.0], 0.3));
        let shut = Reading::Features(looking_at([960.0, 540.0], 0.03));
        let outputs = run(&mut pipeline, &[open, shut]);
        assert!(outputs[1].calibration_input.is_none());
    }

    /// Runs steady frames and returns where the pipeline says the user looks, screen px.
    fn settle(pipeline: &mut Pipeline, looking: [f64; 2], from_ms: f64) -> ([f64; 2], f64) {
        let mut out = [0.0, 0.0];
        let mut now = from_ms;
        for _ in 0..40 {
            now += 33.0;
            let sample = pipeline.step(Reading::Features(looking_at(looking, 0.3)), &SCREEN, now).sample.unwrap();
            out = [sample.x * SCREEN.width, sample.y * SCREEN.height];
        }
        (out, now)
    }

    #[test]
    fn confirmed_looks_correct_drift_a_little_at_a_time() {
        let mut pipeline = Pipeline::new(Some(model()));
        // The head has shifted since calibration: looking at a target 120 px
        // right of where the model now puts the gaze.
        let (before, mut now) = settle(&mut pipeline, [900.0, 500.0], 1_000_000.0);
        let target = [before[0] + 120.0, before[1]];

        assert!(pipeline.confirm_look(target, now, 500.0));
        let (after_one, t) = settle(&mut pipeline, [900.0, 500.0], now);
        now = t;
        let moved = after_one[0] - before[0];
        assert!(moved > 15.0 && moved < 40.0, "one look moved the point {moved} px");

        for _ in 0..15 {
            assert!(pipeline.confirm_look(target, now, 500.0));
            now = settle(&mut pipeline, [900.0, 500.0], now).1;
        }
        let (converged, _) = settle(&mut pipeline, [900.0, 500.0], now);
        assert!((converged[0] - target[0]).abs() < 10.0, "ended {} px away", converged[0] - target[0]);
    }

    /// A calibration that found the gaze shaking by ~100 px, and frames that do.
    fn shaky(pipeline: &mut Pipeline, looking: [f64; 2], frames: usize, now: &mut f64, seed: &mut u64) -> Vec<[f64; 2]> {
        (0..frames)
            .map(|_| {
                *now += 33.0;
                let mut features = looking_at(looking, 0.3);
                // 0.006 eye widths of landmark noise is roughly 100 px here.
                features.iris_l[0] += (noise(seed) * 0.006) as f32;
                features.iris_r[0] = features.iris_l[0];
                (features.pupil_l, features.pupil_r) = (features.iris_l, features.iris_r);
                let sample = pipeline.step(Reading::Features(features), &SCREEN, *now).sample.unwrap();
                [sample.x * SCREEN.width, sample.y * SCREEN.height]
            })
            .collect()
    }

    #[test]
    fn a_noisy_fixation_is_held_steady_and_a_saccade_still_lands_fast() {
        let mut noisy_model = model();
        noisy_model.jitter = 50.0;
        let mut pipeline = Pipeline::new(Some(noisy_model));
        let (mut now, mut seed) = (1_000_000.0, 11u64);

        let resting = shaky(&mut pipeline, [500.0, 540.0], 120, &mut now, &mut seed);
        let settled = &resting[60..];
        let centre = settled.iter().map(|p| p[0]).sum::<f64>() / settled.len() as f64;
        let wobble = settled.iter().map(|p| (p[0] - centre).abs()).fold(0.0, f64::max);
        assert!((centre - 500.0).abs() < 30.0, "rested at {centre}");
        assert!(wobble < 30.0, "a ±100 px shake still wobbled ±{wobble} px");

        // Look 900 px to the right: there within a fifth of a second, not a slow glide.
        let after = shaky(&mut pipeline, [1400.0, 540.0], 6, &mut now, &mut seed);
        assert!((after[5][0] - 1400.0).abs() < 120.0, "200 ms after the saccade the point was at {}", after[5][0]);
    }

    #[test]
    fn a_point_that_stays_outside_the_window_is_pulled_back_slowly() {
        let mut pipeline = Pipeline::new(Some(model()));
        // The mapping has slid: looking at the bottom row reads as 300 px below the screen.
        let below = [960.0, 1380.0];
        let (start, mut now) = settle(&mut pipeline, below, 1_000_000.0);
        assert!(start[1] > 1300.0, "a glance outside must not be corrected at once, was {}", start[1]);
        for _ in 0..40 {
            now = settle(&mut pipeline, below, now).1;
        }
        let (after, _) = settle(&mut pipeline, below, now);
        assert!(after[1] < 1100.0, "after a minute the point was still at {}", after[1]);
        // On-screen points are left alone.
        let (inside, _) = settle(&mut Pipeline::new(Some(model())), [960.0, 540.0], 1_000_000.0);
        assert!((inside[1] - 540.0).abs() < 15.0);
    }

    #[test]
    fn looking_well_away_from_the_window_teaches_the_tracker_nothing() {
        let mut pipeline = Pipeline::new(Some(model()));
        // Minutes spent on something far above the window: another screen, a person.
        let elsewhere = [960.0, -900.0];
        let mut now = 1_000_000.0;
        for _ in 0..60 {
            now = settle(&mut pipeline, elsewhere, now).1;
        }
        assert_eq!(pipeline.drift(), [0.0, 0.0]);
        // Back in the window, the point is where it was calibrated to be.
        let (back, _) = settle(&mut pipeline, [960.0, 540.0], now);
        assert!((back[1] - 540.0).abs() < 15.0, "came back at {}", back[1]);
    }

    #[test]
    fn looking_at_an_edge_with_ordinary_error_is_not_drift() {
        let mut pipeline = Pipeline::new(Some(model()));
        // The calibration is 150 px off on average, and the user spends a
        // minute on a marker at the bottom edge, read as 200 px below it.
        pipeline.set_accuracy(Some(150.0));
        let mut now = 1_000_000.0;
        for _ in 0..40 {
            now = settle(&mut pipeline, [960.0, 1280.0], now).1;
        }
        assert_eq!(pipeline.drift(), [0.0, 0.0]);
        // Further out than its error explains, the pull works as before, on the part beyond.
        for _ in 0..40 {
            now = settle(&mut pipeline, [960.0, 1430.0], now).1;
        }
        let pulled = pipeline.drift()[1];
        assert!(pulled < -5.0 && pulled > -60.0, "pulled {pulled} px");
    }

    #[test]
    fn slow_corrections_never_add_up_to_more_than_a_small_slip() {
        let mut pipeline = Pipeline::new(Some(model()));
        let (_, mut now) = settle(&mut pipeline, [960.0, 540.0], 1_000_000.0);
        // A run of selections each claiming the eyes were far below the gaze point.
        for _ in 0..200 {
            let (at, t) = settle(&mut pipeline, [960.0, 540.0], now);
            now = t;
            pipeline.confirm_look([at[0], at[1] + 400.0], now, 500.0);
        }
        settle(&mut pipeline, [960.0, 540.0], now);
        let limit = EDGE_REACH * SCREEN.height;
        assert!(pipeline.drift()[1] <= limit + 1e-6, "drift reached {} px", pipeline.drift()[1]);
    }

    #[test]
    fn a_stare_at_a_marker_corrects_towards_it_and_no_further() {
        // A bar along the top edge: 500 px wide, 80 px tall.
        let (min, max) = ([710.0, 60.0], [1210.0, 140.0]);
        let mut pipeline = Pipeline::new(Some(model()));
        // Staring at it reads 150 px too low, and within its width.
        let (before, now) = settle(&mut pipeline, [1000.0, 290.0], 1_000_000.0);
        assert!(pipeline.confirm_stare(min, max, now, 600.0));
        let (after, now) = settle(&mut pipeline, [1000.0, 290.0], now);
        // Half of the 150 px to the bar's lower edge, and nothing sideways.
        assert!((before[1] - after[1] - 75.0).abs() < 15.0, "moved {} px up", before[1] - after[1]);
        assert!((after[0] - before[0]).abs() < 2.0);
        // Repeated stares bring it onto the bar, then leave it alone.
        let mut t = now;
        for _ in 0..12 {
            pipeline.confirm_stare(min, max, t, 600.0);
            t = settle(&mut pipeline, [1000.0, 290.0], t).1;
        }
        let (on, t) = settle(&mut pipeline, [1000.0, 290.0], t);
        assert!(on[1] <= 145.0, "ended at {}", on[1]);
        let drift = pipeline.drift();
        assert!(pipeline.confirm_stare(min, max, t, 600.0));
        assert!((pipeline.drift()[1] - drift[1]).abs() < 3.0, "a point on the marker was moved");
    }

    #[test]
    fn a_stare_reported_while_looking_far_from_the_marker_is_ignored() {
        let mut pipeline = Pipeline::new(Some(model()));
        let (_, now) = settle(&mut pipeline, [300.0, 900.0], 1_000_000.0);
        assert!(!pipeline.confirm_stare([710.0, 60.0], [1210.0, 140.0], now, 400.0));
        assert_eq!(pipeline.drift(), [0.0, 0.0]);
    }

    #[test]
    fn recentring_on_a_dot_removes_the_whole_offset_at_once() {
        let mut pipeline = Pipeline::new(Some(model()));
        // The user sat down somewhere else: looking at the middle reads 180 px right, 90 px low.
        let (before, now) = settle(&mut pipeline, [1140.0, 630.0], 1_000_000.0);
        assert!(pipeline.recentre([960.0, 540.0], now, 700.0));
        let (after, _) = settle(&mut pipeline, [1140.0, 630.0], now);
        assert!((before[0] - 1140.0).abs() < 15.0);
        assert!((after[0] - 960.0).abs() < 15.0 && (after[1] - 540.0).abs() < 15.0, "ended at {after:?}");
    }

    #[test]
    fn recentring_waits_for_the_eyes_to_rest_and_refuses_a_look_elsewhere() {
        let mut pipeline = Pipeline::new(Some(model()));
        // Nothing seen yet.
        assert!(!pipeline.recentre([960.0, 540.0], 1_000_000.0, 700.0));
        // Eyes travelling across the screen: not a rest.
        let mut now = 1_000_000.0;
        for frame in 0..20 {
            now += 33.0;
            let x = 200.0 + f64::from(frame) * 80.0;
            pipeline.step(Reading::Features(looking_at([x, 540.0], 0.3)), &SCREEN, now);
        }
        assert!(!pipeline.recentre([960.0, 540.0], now, 700.0));
        // Resting, but on the far corner: they are not looking at the dot.
        let (_, now) = settle(&mut pipeline, [1850.0, 1000.0], now);
        assert!(!pipeline.recentre([960.0, 540.0], now, 700.0));
        assert_eq!(pipeline.drift(), [0.0, 0.0]);
    }

    #[test]
    fn recentring_does_not_mistake_the_glance_over_to_the_dot_for_a_rest() {
        // A webcam calibration as shaky as they come: by its own measure the
        // gaze wanders 260 px at rest, so "the readings stay close together"
        // is true of nearly anything.
        let mut shaky_model = model();
        shaky_model.jitter = 260.0;
        let mut pipeline = Pipeline::new(Some(shaky_model));
        let dot = [960.0, 540.0];
        // The user has moved: looking at the dot now reads 180 px right, 90 px low.
        let at_dot = [1140.0, 630.0];

        // Reading something top left when the dot appears, and for the third
        // of a second it takes to notice it and look over.
        let (_, appeared) = settle(&mut pipeline, [400.0, 250.0], 1_000_000.0);
        let mut now = appeared;
        let mut look = |pipeline: &mut Pipeline, at: [f64; 2], until: f64| {
            while now < until {
                now += 33.0;
                pipeline.step(Reading::Features(looking_at(at, 0.3)), &SCREEN, now);
            }
            now
        };
        let asked = look(&mut pipeline, [400.0, 250.0], appeared + 350.0);
        let asked = look(&mut pipeline, at_dot, asked.max(appeared + 700.0));
        // Half of what was seen is from before the eyes arrived.
        assert!(!pipeline.recentre(dot, asked, 700.0), "took a glance across the screen for a rest on the dot");
        assert_eq!(pipeline.drift(), [0.0, 0.0]);

        // A second later the eyes have been on the dot all along.
        let asked = look(&mut pipeline, at_dot, appeared + 1700.0);
        assert!(pipeline.recentre(dot, asked, 700.0));
        let [dx, dy] = pipeline.drift();
        assert!((dx + 180.0).abs() < 15.0 && (dy + 90.0).abs() < 15.0, "corrected by {dx}, {dy}");
    }

    #[test]
    fn recentring_accepts_a_rest_as_shaky_as_the_calibration_says() {
        let mut noisy_model = model();
        noisy_model.jitter = 100.0;
        let mut pipeline = Pipeline::new(Some(noisy_model));
        let (mut now, mut seed) = (1_000_000.0, 5u64);
        // Asked every 300 ms, as the dot does: a real rest is taken within a few asks.
        let mut asks = 0;
        let accepted = loop {
            shaky(&mut pipeline, [1140.0, 630.0], if asks == 0 { 30 } else { 9 }, &mut now, &mut seed);
            asks += 1;
            if pipeline.recentre([960.0, 540.0], now, 700.0) || asks == 6 {
                break asks < 6;
            }
        };
        assert!(accepted, "a steady look at the dot was never accepted");
        assert!((pipeline.drift()[0] + 180.0).abs() < 70.0, "corrected by {:?}", pipeline.drift());
    }

    #[test]
    fn a_selection_made_while_looking_elsewhere_is_ignored() {
        let mut pipeline = Pipeline::new(Some(model()));
        let (before, now) = settle(&mut pipeline, [300.0, 300.0], 1_000_000.0);
        // Selected something on the far side of the screen: not a look.
        assert!(!pipeline.confirm_look([1700.0, 900.0], now, 500.0));
        let (after, later) = settle(&mut pipeline, [300.0, 300.0], now);
        assert!((after[0] - before[0]).abs() < 1.0);
        // And with no recent gaze at all there is nothing to learn from.
        assert!(!pipeline.confirm_look([300.0, 300.0], later + 5_000.0, 500.0));
    }

    #[test]
    fn an_external_screen_point_needs_no_calibration() {
        let mut pipeline = Pipeline::new(None);
        let window = Viewport { x: 400.0, y: 200.0, width: 1600.0, height: 900.0 };
        let reading = Reading::Screen { x: 1200.0, y: 650.0, confidence: 0.9 };
        let sample = pipeline.step(reading, &window, 1_000_000.0).sample.unwrap();
        assert_eq!((sample.x, sample.y), (0.5, 0.5));
    }
}
