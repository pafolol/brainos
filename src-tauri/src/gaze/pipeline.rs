//! Everything between "what the camera saw" and "what the webview is told".
//!
//!   Reading -> confidence (blink, face lost) -> calibration model -> outlier
//!   gate -> One Euro -> screen px -> viewport 0-1 -> Sample
//!
//! Pure and clock-free (the caller passes the time), so a recorded session
//! replays to the same samples on a machine with no camera.

use serde::Serialize;

use super::calibration::{inputs, Model};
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
    pub calibration_input: Option<[f64; 4]>,
}

/// A jump this large (px) must persist for a second frame to be believed.
const OUTLIER_PX: f64 = 250.0;
/// A gap this long means the filters' history is stale.
const STALE_MS: f64 = 500.0;
/// The lids are still moving just after a blink; landmarks then are unreliable.
const BLINK_RECOVERY_MS: f64 = 100.0;
/// Below this the lids hide too much of the iris to trust its position.
const BLINK_USABLE: f32 = 0.5;
/// How slowly "what open looks like" forgets (per frame).
const OPEN_REFERENCE_DECAY: f32 = 0.999;
/// Faces the model is this unsure about are not calibrated from.
const MIN_CALIBRATION_SCORE: f32 = 0.5;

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
}

impl Pipeline {
    pub fn new(model: Option<Model>) -> Self {
        Self {
            model,
            gate: OutlierGate::new(OUTLIER_PX),
            filter_x: OneEuro::for_gaze(),
            filter_y: OneEuro::for_gaze(),
            last_point: None,
            last_time: 0.0,
            open_reference: 0.0,
            blink_until: 0.0,
        }
    }

    pub fn set_model(&mut self, model: Option<Model>) {
        self.model = model;
        self.forget();
    }

    fn forget(&mut self) {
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
                    self.smooth(predicted, now_ms).map(|p| sample(p, confidence))
                } else {
                    blind(self.last_point, confidence.min(0.1))
                };
                Output { state: Tracking::Active, sample, calibration_input }
            }
        }
    }

    /// 0 (shut) to 1 (open), judged against this user's own open eye.
    fn eyes_open(&mut self, features: &Features, now_ms: f64) -> f32 {
        self.open_reference = features.openness.max(self.open_reference * OPEN_REFERENCE_DECAY);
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
        let smoothed = [self.filter_x.filter(accepted[0], dt), self.filter_y.filter(accepted[1], dt)];
        self.last_point = Some(smoothed);
        self.last_point
    }
}

#[cfg(test)]
pub mod tests {
    use super::super::calibration::tests::{eye_for, grid};
    use super::*;

    /// The Intent Engine's default `minConfidence`.
    const MIN_CONFIDENCE: f32 = 0.3;
    const SCREEN: Viewport = Viewport { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };

    pub fn looking_at(screen: [f64; 2], openness: f32) -> Features {
        let [x, y, yaw, pitch] = eye_for(screen).map(|v| v as f32);
        Features { iris_l: [x, y], iris_r: [x, y], yaw, pitch, openness, score: 0.95, t: 0.0 }
    }

    pub fn model() -> Model {
        let points: Vec<_> = grid().into_iter().map(|target| (eye_for(target), target)).collect();
        Model::fit(&points).unwrap()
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

    #[test]
    fn an_external_screen_point_needs_no_calibration() {
        let mut pipeline = Pipeline::new(None);
        let window = Viewport { x: 400.0, y: 200.0, width: 1600.0, height: 900.0 };
        let reading = Reading::Screen { x: 1200.0, y: 650.0, confidence: 0.9 };
        let sample = pipeline.step(reading, &window, 1_000_000.0).sample.unwrap();
        assert_eq!((sample.x, sample.y), (0.5, 0.5));
    }
}
