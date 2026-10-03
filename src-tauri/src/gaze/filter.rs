//! Takes the noise out of predicted gaze points before they leave Rust.
//!
//! Two stages: an outlier gate that swallows single-frame glitches, then a
//! One Euro filter, which smooths hard while the eye is still and barely at
//! all while it moves. The Intent Engine applies its own exponential
//! smoothing afterwards (the user's "Smoothing" setting), so this layer stays
//! light: its job is jitter, not steadiness.

use std::f64::consts::TAU;

/// Casiez et al., "1€ Filter" (CHI 2012), for one axis.
pub struct OneEuro {
    /// Cutoff (Hz) at rest: lower is steadier and laggier.
    min_cutoff: f64,
    /// How quickly the cutoff opens up with speed (per unit/s).
    beta: f64,
    derivative_cutoff: f64,
    previous: Option<(f64, f64)>,
}

fn alpha(cutoff: f64, dt: f64) -> f64 {
    let tau = 1.0 / (TAU * cutoff);
    1.0 / (1.0 + tau / dt)
}

impl OneEuro {
    pub fn new(min_cutoff: f64, beta: f64) -> Self {
        Self { min_cutoff, beta, derivative_cutoff: 1.0, previous: None }
    }

    /// Tuned for screen pixels at webcam rate; both are worth revisiting on
    /// real hardware.
    pub fn for_gaze() -> Self {
        Self::new(1.5, 0.004)
    }

    pub fn reset(&mut self) {
        self.previous = None;
    }

    /// `dt` in seconds since the previous sample.
    pub fn filter(&mut self, value: f64, dt: f64) -> f64 {
        let Some((last, last_speed)) = self.previous else {
            self.previous = Some((value, 0.0));
            return value;
        };
        let dt = dt.max(1e-3);
        let raw_speed = (value - last) / dt;
        let speed = last_speed + alpha(self.derivative_cutoff, dt) * (raw_speed - last_speed);
        let cutoff = self.min_cutoff + self.beta * speed.abs();
        let filtered = last + alpha(cutoff, dt) * (value - last);
        self.previous = Some((filtered, speed));
        filtered
    }
}

/// Rejects a point that jumps far away for a single frame (a mis-detected
/// iris), but lets a real saccade through: a saccade *stays* where it landed.
pub struct OutlierGate {
    threshold: f64,
    accepted: Option<[f64; 2]>,
    pending: Option<[f64; 2]>,
}

fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

impl OutlierGate {
    /// `threshold` is the jump, in pixels, that needs a second frame to confirm.
    pub fn new(threshold: f64) -> Self {
        Self { threshold, accepted: None, pending: None }
    }

    pub fn reset(&mut self) {
        self.accepted = None;
        self.pending = None;
    }

    /// Returns the point to use, or `None` to hold the previous one.
    pub fn accept(&mut self, point: [f64; 2]) -> Option<[f64; 2]> {
        let near = |other: Option<[f64; 2]>| other.is_some_and(|o| distance(o, point) <= self.threshold);
        if self.accepted.is_none() || near(self.accepted) || near(self.pending) {
            self.accepted = Some(point);
            self.pending = None;
            return Some(point);
        }
        self.pending = Some(point);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DT: f64 = 1.0 / 30.0;

    #[test]
    fn a_constant_signal_passes_unchanged() {
        let mut filter = OneEuro::for_gaze();
        for _ in 0..50 {
            assert_eq!(filter.filter(640.0, DT), 640.0);
        }
    }

    #[test]
    fn jitter_is_attenuated() {
        let mut filter = OneEuro::for_gaze();
        let mut worst: f64 = 0.0;
        for i in 0..120 {
            let noisy = 500.0 + if i % 2 == 0 { 10.0 } else { -10.0 };
            let out = filter.filter(noisy, DT);
            if i > 30 {
                worst = worst.max((out - 500.0).abs());
            }
        }
        assert!(worst < 5.0, "jitter of ±10 px came out as ±{worst}");
    }

    #[test]
    fn a_saccade_is_followed_quickly() {
        let mut filter = OneEuro::for_gaze();
        for _ in 0..30 {
            filter.filter(100.0, DT);
        }
        let mut out = 0.0;
        for _ in 0..6 {
            out = filter.filter(1100.0, DT); // 200 ms after the jump
        }
        assert!(out > 1000.0, "only reached {out}");
    }

    #[test]
    fn reset_forgets_the_past() {
        let mut filter = OneEuro::for_gaze();
        filter.filter(100.0, DT);
        filter.reset();
        assert_eq!(filter.filter(900.0, DT), 900.0);
    }

    #[test]
    fn a_single_frame_glitch_is_held() {
        let mut gate = OutlierGate::new(200.0);
        assert!(gate.accept([500.0, 500.0]).is_some());
        assert!(gate.accept([1500.0, 100.0]).is_none());
        assert_eq!(gate.accept([505.0, 498.0]), Some([505.0, 498.0]));
    }

    #[test]
    fn a_saccade_is_accepted_on_its_second_frame() {
        let mut gate = OutlierGate::new(200.0);
        gate.accept([500.0, 500.0]);
        assert!(gate.accept([1500.0, 100.0]).is_none());
        assert_eq!(gate.accept([1490.0, 110.0]), Some([1490.0, 110.0]));
    }
}
