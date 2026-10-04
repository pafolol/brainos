//! Finds the pupil by looking at the pixels, not by asking the mesh.
//!
//! The mesh's iris landmarks are regressed from a 256 px crop of the whole
//! face and lean towards "iris in the middle of the eye": on real sessions
//! they moved about a fifth as far as the eye did. The dark disc of the iris
//! and pupil, measured inside the eyelid outline at the camera's full
//! resolution, has no such prior. The mesh still does what it is good at:
//! saying where the eye is.

use super::features::Landmark;

/// An RGB frame, 3 bytes per pixel, rows top to bottom.
pub struct Frame<'a> {
    pub rgb: &'a [u8],
    pub width: usize,
    pub height: usize,
}

/// The outline is pulled in by this much so lashes and lid shadow stay out.
const SHRINK: f32 = 0.85;
/// After a first estimate, only pixels this close (in eye widths) count:
/// what is dark and far from the iris is a shadow in the corner of the eye.
const IRIS_REACH: f32 = 0.3;
/// An eye open less than this (lid gap / eye width, after shrinking) shows
/// too little of the iris for its centre to mean anything.
const MIN_OPEN: f32 = 0.1;
const BINS: usize = 64;

fn inside(polygon: &[[f32; 2]], x: f32, y: f32) -> bool {
    let mut inside = false;
    for (index, a) in polygon.iter().enumerate() {
        let b = polygon[(index + 1) % polygon.len()];
        if (a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] {
            inside = !inside;
        }
    }
    inside
}

/// Otsu's threshold: the brightness that best splits the eye into dark
/// (iris, pupil) and light (sclera), whatever the lighting.
fn dark_threshold(brightness: &[f32]) -> f32 {
    let mut histogram = [0.0f32; BINS];
    for value in brightness {
        histogram[((value / 256.0) * BINS as f32) as usize % BINS] += 1.0;
    }
    let total = brightness.len() as f32;
    let sum: f32 = histogram.iter().enumerate().map(|(bin, count)| bin as f32 * count).sum();
    let (mut best, mut threshold) = (0.0, BINS / 2);
    let (mut below, mut below_sum) = (0.0, 0.0);
    for (bin, count) in histogram.iter().enumerate() {
        below += count;
        below_sum += bin as f32 * count;
        if below == 0.0 || below == total {
            continue;
        }
        let separation = below * (total - below) * (below_sum / below - (sum - below_sum) / (total - below)).powi(2);
        if separation > best {
            (best, threshold) = (separation, bin);
        }
    }
    (threshold + 1) as f32 * 256.0 / BINS as f32
}

/// Centre of the dark disc inside one eye's `outline` (landmark indices), in
/// frame pixels. `None` when the eye is too small or shut to measure.
pub fn locate(frame: &Frame, points: &[Landmark], outline: &[usize], eye_width: f32) -> Option<[f32; 2]> {
    let n = outline.len() as f32;
    let centre = outline.iter().fold([0.0, 0.0], |c, &i| [c[0] + points[i][0] / n, c[1] + points[i][1] / n]);
    let polygon: Vec<[f32; 2]> = outline
        .iter()
        .map(|&i| [centre[0] + (points[i][0] - centre[0]) * SHRINK, centre[1] + (points[i][1] - centre[1]) * SHRINK])
        .collect();
    let bounds = polygon.iter().fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |b, p| {
        [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]
    });
    if bounds[3] - bounds[1] < MIN_OPEN * eye_width {
        return None;
    }
    let (left, top) = (bounds[0].floor().max(0.0) as usize, bounds[1].floor().max(0.0) as usize);
    let right = (bounds[2].ceil() as usize).min(frame.width.saturating_sub(1));
    let bottom = (bounds[3].ceil() as usize).min(frame.height.saturating_sub(1));

    let mut pixels: Vec<([f32; 2], f32)> = Vec::new();
    for y in top..=bottom {
        for x in left..=right {
            let at = [x as f32 + 0.5, y as f32 + 0.5];
            if inside(&polygon, at[0], at[1]) {
                let rgb = &frame.rgb[(y * frame.width + x) * 3..][..3];
                pixels.push((at, (f32::from(rgb[0]) + f32::from(rgb[1]) + f32::from(rgb[2])) / 3.0));
            }
        }
    }
    if pixels.len() < 30 {
        return None;
    }
    let threshold = dark_threshold(&pixels.iter().map(|p| p.1).collect::<Vec<_>>());

    // Darker pixels pull harder, which is what gives sub-pixel precision.
    let centroid = |near: Option<[f32; 2]>| {
        let mut sum = [0.0, 0.0, 0.0];
        for (at, brightness) in &pixels {
            let weight = (threshold - brightness).max(0.0);
            let close = near.is_none_or(|c| (at[0] - c[0]).hypot(at[1] - c[1]) < IRIS_REACH * eye_width);
            if close {
                sum = [sum[0] + at[0] * weight, sum[1] + at[1] * weight, sum[2] + weight];
            }
        }
        (sum[2] > 0.0).then(|| [sum[0] / sum[2], sum[1] / sum[2]])
    };
    let rough = centroid(None)?;
    centroid(Some(rough))
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIDTH: usize = 160;
    const HEIGHT: usize = 80;
    /// An almond-shaped outline, 80 px wide, centred at (80, 40).
    fn outline() -> Vec<Landmark> {
        (0..16)
            .map(|i| {
                let angle = i as f32 / 16.0 * std::f32::consts::TAU;
                [80.0 + 40.0 * angle.cos(), 40.0 + 14.0 * angle.sin(), 0.0]
            })
            .collect()
    }

    /// Skin, a white eye, and a dark iris at `iris` with a bright glint on it.
    fn eye(iris: [f32; 2]) -> Vec<u8> {
        let mut rgb = vec![150u8; WIDTH * HEIGHT * 3];
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
                let in_eye = ((fx - 80.0) / 40.0).powi(2) + ((fy - 40.0) / 14.0).powi(2) < 1.0;
                let from_iris = (fx - iris[0]).hypot(fy - iris[1]);
                let glint = (fx - iris[0] - 3.0).hypot(fy - iris[1] + 3.0) < 1.5;
                let value = match (in_eye, from_iris < 11.0) {
                    (true, true) if glint => 255,
                    (true, true) if from_iris < 4.0 => 15,
                    (true, true) => 70,
                    (true, false) => 225,
                    _ => 150,
                };
                rgb[(y * WIDTH + x) * 3..][..3].fill(value);
            }
        }
        rgb
    }

    fn locate_at(iris: [f32; 2]) -> [f32; 2] {
        let rgb = eye(iris);
        let frame = Frame { rgb: &rgb, width: WIDTH, height: HEIGHT };
        locate(&frame, &outline(), &(0..16).collect::<Vec<_>>(), 80.0).unwrap()
    }

    #[test]
    fn finds_the_iris_where_it_is() {
        let found = locate_at([80.0, 40.0]);
        assert!((found[0] - 80.0).abs() < 1.0 && (found[1] - 40.0).abs() < 1.0, "{found:?}");
    }

    #[test]
    fn follows_the_iris_one_for_one() {
        // The whole point: when the eye moves 12 px, so does the measurement.
        let (left, right) = (locate_at([70.0, 40.0]), locate_at([82.0, 40.0]));
        let moved = right[0] - left[0];
        assert!((moved - 12.0).abs() < 1.5, "the iris moved 12 px, the measurement {moved}");
        // And a quarter of a pixel is still seen.
        let nudge = locate_at([80.25, 40.0])[0] - locate_at([80.0, 40.0])[0];
        assert!(nudge > 0.05, "a sub-pixel move went unnoticed ({nudge})");
    }

    #[test]
    fn a_shut_or_tiny_eye_is_not_measured() {
        let rgb = eye([80.0, 40.0]);
        let frame = Frame { rgb: &rgb, width: WIDTH, height: HEIGHT };
        let flat: Vec<Landmark> = outline().iter().map(|p| [p[0], 40.0 + (p[1] - 40.0) * 0.05, 0.0]).collect();
        assert!(locate(&frame, &flat, &(0..16).collect::<Vec<_>>(), 80.0).is_none());
    }
}
