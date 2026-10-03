//! What one camera frame says about the eyes, reduced to a handful of numbers.
//!
//! Everything downstream (calibration, filtering, replay) works on `Features`
//! rather than on images or landmarks, which is what lets the pipeline be
//! recorded, replayed and tested without a camera.

use serde::{Deserialize, Serialize};

/// MediaPipe FaceMesh V2: 468 face points followed by 5 points per iris.
pub const LANDMARK_COUNT: usize = 478;

/// `[x, y, z]` in image pixels (any consistent unit works; only ratios are used).
pub type Landmark = [f32; 3];

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    /// Iris centre relative to the eye's centre, along the corner-to-corner
    /// axis and across it, both in eye widths. Image-left eye.
    pub iris_l: [f32; 2],
    /// Same for the image-right eye.
    pub iris_r: [f32; 2],
    /// Head turn as a ratio (nose offset / face width), not an angle: the
    /// regression only needs something monotonic in the angle.
    pub yaw: f32,
    /// Head nod, same idea (nose offset / face height).
    pub pitch: f32,
    /// Lid gap / eye width, averaged over both eyes. Small while blinking.
    pub openness: f32,
    /// How sure the model is that this is a face, 0-1.
    pub score: f32,
    /// Milliseconds since the source started; used to pace replays.
    pub t: f64,
}

struct Eye {
    corner_a: usize,
    corner_b: usize,
    upper: usize,
    lower: usize,
    iris: usize,
}

// Image-left eye first; corners are ordered left to right in the image so
// both eyes share one sign convention.
const EYES: [Eye; 2] = [
    Eye { corner_a: 33, corner_b: 133, upper: 159, lower: 145, iris: 468 },
    Eye { corner_a: 362, corner_b: 263, upper: 386, lower: 374, iris: 473 },
];
const NOSE_TIP: usize = 1;
const FACE_LEFT: usize = 234;
const FACE_RIGHT: usize = 454;
const FOREHEAD: usize = 10;
const CHIN: usize = 152;

fn sub(a: Landmark, b: Landmark) -> [f32; 2] {
    [a[0] - b[0], a[1] - b[1]]
}

fn dot(a: [f32; 2], b: [f32; 2]) -> f32 {
    a[0] * b[0] + a[1] * b[1]
}

fn length(a: [f32; 2]) -> f32 {
    dot(a, a).sqrt()
}

/// Returns `(iris offset, openness)` for one eye, or `None` for a degenerate eye.
fn eye_features(points: &[Landmark], eye: &Eye) -> Option<([f32; 2], f32)> {
    let axis = sub(points[eye.corner_b], points[eye.corner_a]);
    let width = length(axis);
    if width < 1e-3 {
        return None;
    }
    // Measuring along the eye's own axis makes the offsets immune to head roll.
    let along = [axis[0] / width, axis[1] / width];
    let across = [-along[1], along[0]];
    let centre = [
        (points[eye.corner_a][0] + points[eye.corner_b][0]) / 2.0,
        (points[eye.corner_a][1] + points[eye.corner_b][1]) / 2.0,
        0.0,
    ];
    let gap = dot(sub(points[eye.lower], points[eye.upper]), across).abs();
    let iris = sub(points[eye.iris], centre);
    // Both axes are in eye widths. The lid gap is the obvious unit for the
    // vertical one, but it changes with every glance up or down and with
    // every half-blink; the distance between the corners does not.
    Some(([dot(iris, along) / width, dot(iris, across) / width], gap / width))
}

/// Reduces a face mesh to gaze features. `None` when the mesh is unusable.
pub fn from_landmarks(points: &[Landmark], score: f32, t: f64) -> Option<Features> {
    if points.len() < LANDMARK_COUNT {
        return None;
    }
    let (iris_l, open_l) = eye_features(points, &EYES[0])?;
    let (iris_r, open_r) = eye_features(points, &EYES[1])?;

    let across_face = sub(points[FACE_RIGHT], points[FACE_LEFT]);
    let down_face = sub(points[CHIN], points[FOREHEAD]);
    let (face_width, face_height) = (length(across_face), length(down_face));
    if face_width < 1e-3 || face_height < 1e-3 {
        return None;
    }
    let nose = points[NOSE_TIP];
    let yaw = dot(sub(nose, points[FACE_LEFT]), across_face) / (face_width * face_width) - 0.5;
    let pitch = dot(sub(nose, points[FOREHEAD]), down_face) / (face_height * face_height) - 0.5;

    Some(Features { iris_l, iris_r, yaw, pitch, openness: (open_l + open_r) / 2.0, score, t })
}

/// Eyes this far closed (relative to the user's own open eye) are a blink.
const BLINK_CLOSED: f32 = 0.3;
/// Above this the eye counts as fully open. Looking down narrows the eye to
/// roughly 0.5-0.6, which must still pass.
const BLINK_OPEN: f32 = 0.5;

/// 0 while the eye is shut, 1 while open, a ramp in between. `reference` is
/// what "open" looks like for this person; lid shapes differ too much for a
/// fixed threshold.
pub fn blink_factor(openness: f32, reference: f32) -> f32 {
    if reference <= 0.0 {
        return 0.0;
    }
    ((openness / reference - BLINK_CLOSED) / (BLINK_OPEN - BLINK_CLOSED)).clamp(0.0, 1.0)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A frontal synthetic face, with both irises moved by `look` (in eye widths).
    pub fn mesh(look: [f32; 2], lid_gap: f32) -> Vec<Landmark> {
        let mut points = vec![[0.0, 0.0, 0.0]; LANDMARK_COUNT];
        points[FACE_LEFT] = [100.0, 200.0, 0.0];
        points[FACE_RIGHT] = [300.0, 200.0, 0.0];
        points[FOREHEAD] = [200.0, 80.0, 0.0];
        points[CHIN] = [200.0, 320.0, 0.0];
        points[NOSE_TIP] = [200.0, 200.0, 0.0];
        for (eye, centre_x) in EYES.iter().zip([150.0f32, 250.0]) {
            let width = 40.0;
            points[eye.corner_a] = [centre_x - width / 2.0, 160.0, 0.0];
            points[eye.corner_b] = [centre_x + width / 2.0, 160.0, 0.0];
            points[eye.upper] = [centre_x, 160.0 - lid_gap / 2.0, 0.0];
            points[eye.lower] = [centre_x, 160.0 + lid_gap / 2.0, 0.0];
            points[eye.iris] = [centre_x + look[0] * width, 160.0 + look[1] * width, 0.0];
        }
        points
    }

    #[test]
    fn centred_face_gives_zero_offsets() {
        let f = from_landmarks(&mesh([0.0, 0.0], 12.0), 0.9, 0.0).unwrap();
        assert!(f.iris_l[0].abs() < 1e-5 && f.iris_r[1].abs() < 1e-5);
        assert!(f.yaw.abs() < 1e-5 && f.pitch.abs() < 1e-5);
        assert!((f.openness - 0.3).abs() < 1e-5);
    }

    #[test]
    fn iris_offset_is_in_eye_widths() {
        let f = from_landmarks(&mesh([0.1, 0.05], 12.0), 0.9, 0.0).unwrap();
        assert!((f.iris_l[0] - 0.1).abs() < 1e-5);
        assert!((f.iris_l[1] - 0.05).abs() < 1e-5);
        // The lid gap must not leak into the vertical offset.
        let squinting = from_landmarks(&mesh([0.1, 0.05], 5.0), 0.9, 0.0).unwrap();
        assert!((squinting.iris_l[1] - 0.05).abs() < 1e-5);
        assert_eq!(f.iris_l, f.iris_r);
    }

    #[test]
    fn turning_the_head_moves_yaw() {
        let mut points = mesh([0.0, 0.0], 12.0);
        points[NOSE_TIP][0] += 30.0;
        assert!(from_landmarks(&points, 0.9, 0.0).unwrap().yaw > 0.1);
    }

    #[test]
    fn short_mesh_is_rejected() {
        assert!(from_landmarks(&[[0.0; 3]; 468], 0.9, 0.0).is_none());
    }

    #[test]
    fn blink_factor_ramps() {
        assert_eq!(blink_factor(0.05, 0.3), 0.0);
        assert_eq!(blink_factor(0.3, 0.3), 1.0);
        assert_eq!(blink_factor(0.17, 0.3), 1.0); // looking down
        assert!(blink_factor(0.12, 0.3) > 0.0 && blink_factor(0.12, 0.3) < 1.0);
    }
}
