//! Takes the noise out of predicted gaze points before they leave Rust.
//!
//! Two stages: an outlier gate that swallows single-frame glitches, then a
//! One Euro filter, which smooths hard while the eye is still and barely at
//! all while it moves. The Intent Engine applies its own exponential
//! smoothing afterwards (a fixed amount, for every tracker), so this layer stays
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

    /// Sized for a signal that shakes by `jitter` px (RMS) at rest: smooth
    /// enough to bring that down to a few pixels, and slow to open up, so the
    /// shaking itself does not read as movement. Large moves are not this
    /// filter's job; the pipeline jumps to a new fixation instead.
    pub fn for_jitter(jitter: f64) -> Self {
        const CALM_PX: f64 = 8.0;
        const FRAME_S: f64 = 1.0 / 30.0;
        if jitter <= CALM_PX {
            return Self::for_gaze();
        }
        // An exponential filter with factor `a` scales white noise by sqrt(a / (2 - a)).
        let wanted = (CALM_PX.max(jitter / 12.0) / jitter).powi(2);
        let a = 2.0 * wanted / (1.0 + wanted);
        // Down to 0.15 Hz: on a real session a point that shook by 180 px
        // still wobbled visibly at 0.25.
        let cutoff = (a / ((1.0 - a) * TAU * FRAME_S)).clamp(0.15, 1.5);
        // Frame-to-frame noise looks like a speed of roughly 13 x jitter px/s
        // after the derivative filter; it must not double the cutoff.
        Self::new(cutoff, (cutoff / (13.0 * jitter)).min(0.004))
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
    fn a_shaky_signal_gets_a_heavier_filter() {
        let mut seed = 3u64;
        let mut filter = OneEuro::for_jitter(100.0);
        let mut squares = 0.0;
        for i in 0..300 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let noise = ((seed >> 33) as f64 / (1u64 << 31) as f64 - 0.5) * 346.0; // RMS 100
            let out = filter.filter(1000.0 + noise, DT);
            if i >= 60 {
                squares += (out - 1000.0).powi(2);
            }
        }
        let rms = (squares / 240.0).sqrt();
        assert!(rms < 20.0, "100 px RMS of shake came out as {rms} px RMS");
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
