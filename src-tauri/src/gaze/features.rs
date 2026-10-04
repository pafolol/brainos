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
    /// The same offsets, but for the pupil as measured from the pixels (see
    /// `pupil.rs`) rather than the mesh's iris landmark. Equal to the iris
    /// offsets when no measurement was possible.
    #[serde(default)]
    pub pupil_l: [f32; 2],
    #[serde(default)]
    pub pupil_r: [f32; 2],
    /// Where a pretrained gaze network says the eyes point, from the eye
    /// images alone: the sideways and upward parts of a unit gaze vector.
    /// Zero when the source has no such network.
    #[serde(default)]
    pub gaze: [f32; 2],
    /// Where a pretrained network that sees the whole face says the eyes
    /// point: yaw and pitch in radians, relative to the camera. Zero when
    /// the source has no such network.
    #[serde(default)]
    pub face_gaze: [f32; 2],
    /// Where the head is, not how it is turned: the point midway between the
    /// eyes (x, y) and the distance between them, all as fractions of the
    /// frame's width. Sinking in the chair or leaning in moves what the eyes
    /// must do to look at the same place. Zero when the source cannot tell.
    #[serde(default)]
    pub face: [f32; 3],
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
/// The eyelid outline of each eye, in order around it.
pub const EYE_OUTLINES: [[usize; 16]; 2] = [
    [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
    [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398],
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

/// Midpoint between the corners of eye 0 (image-left) or 1.
pub fn eye_centre(points: &[Landmark], eye: usize) -> [f32; 2] {
    let (a, b) = (points[EYES[eye].corner_a], points[EYES[eye].corner_b]);
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
}

/// Corner-to-corner distance of eye 0 (image-left) or 1, in landmark units.
pub fn eye_width(points: &[Landmark], eye: usize) -> f32 {
    length(sub(points[EYES[eye].corner_b], points[EYES[eye].corner_a]))
}

/// Returns `(iris offset, pupil offset, openness)` for one eye, or `None` for
/// a degenerate eye. `pupil` is a measured pupil centre, in landmark units.
fn eye_features(points: &[Landmark], eye: &Eye, pupil: Option<[f32; 2]>) -> Option<([f32; 2], [f32; 2], f32)> {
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
    // Both axes are in eye widths. The lid gap is the obvious unit for the
    // vertical one, but it changes with every glance up or down and with
    // every half-blink; the distance between the corners does not.
    let offset = |position: Landmark| {
        let from_centre = sub(position, centre);
        [dot(from_centre, along) / width, dot(from_centre, across) / width]
    };
    let iris = offset(points[eye.iris]);
    Some((iris, pupil.map_or(iris, |p| offset([p[0], p[1], 0.0])), gap / width))
}

/// Reduces a face mesh to gaze features. `None` when the mesh is unusable.
/// `pupils` are the measured pupil centres of the image-left and image-right
/// eye, where a measurement was possible.
pub fn from_landmarks(points: &[Landmark], score: f32, t: f64, pupils: [Option<[f32; 2]>; 2]) -> Option<Features> {
    if points.len() < LANDMARK_COUNT {
        return None;
    }
    let (iris_l, pupil_l, open_l) = eye_features(points, &EYES[0], pupils[0])?;
    let (iris_r, pupil_r, open_r) = eye_features(points, &EYES[1], pupils[1])?;

    let across_face = sub(points[FACE_RIGHT], points[FACE_LEFT]);
    let down_face = sub(points[CHIN], points[FOREHEAD]);
    let (face_width, face_height) = (length(across_face), length(down_face));
    if face_width < 1e-3 || face_height < 1e-3 {
        return None;
    }
    let nose = points[NOSE_TIP];
    let yaw = dot(sub(nose, points[FACE_LEFT]), across_face) / (face_width * face_width) - 0.5;
    let pitch = dot(sub(nose, points[FOREHEAD]), down_face) / (face_height * face_height) - 0.5;

    let openness = (open_l + open_r) / 2.0;
    Some(Features { iris_l, iris_r, pupil_l, pupil_r, gaze: [0.0, 0.0], face_gaze: [0.0, 0.0], face: [0.0; 3], yaw, pitch, openness, score, t })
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
        let f = from_landmarks(&mesh([0.0, 0.0], 12.0), 0.9, 0.0, [None, None]).unwrap();
        assert!(f.iris_l[0].abs() < 1e-5 && f.iris_r[1].abs() < 1e-5);
        assert!(f.yaw.abs() < 1e-5 && f.pitch.abs() < 1e-5);
        assert!((f.openness - 0.3).abs() < 1e-5);
    }

    #[test]
    fn iris_offset_is_in_eye_widths() {
        let f = from_landmarks(&mesh([0.1, 0.05], 12.0), 0.9, 0.0, [None, None]).unwrap();
        assert!((f.iris_l[0] - 0.1).abs() < 1e-5);
        assert!((f.iris_l[1] - 0.05).abs() < 1e-5);
        // The lid gap must not leak into the vertical offset.
        let squinting = from_landmarks(&mesh([0.1, 0.05], 5.0), 0.9, 0.0, [None, None]).unwrap();
        assert!((squinting.iris_l[1] - 0.05).abs() < 1e-5);
    }

    #[test]
    fn a_measured_pupil_is_reported_beside_the_iris_landmark() {
        // The mesh says the iris is centred; the pixels say 8 px (0.2 eye widths) right.
        let points = mesh([0.0, 0.0], 12.0);
        let f = from_landmarks(&points, 0.9, 0.0, [Some([158.0, 160.0]), None]).unwrap();
        assert!((f.pupil_l[0] - 0.2).abs() < 1e-5 && f.iris_l[0].abs() < 1e-5);
        // No measurement for the other eye: it falls back to the landmark.
        assert_eq!(f.pupil_r, f.iris_r);
        assert_eq!(f.iris_l, f.iris_r);
    }

    #[test]
    fn turning_the_head_moves_yaw() {
        let mut points = mesh([0.0, 0.0], 12.0);
        points[NOSE_TIP][0] += 30.0;
        assert!(from_landmarks(&points, 0.9, 0.0, [None, None]).unwrap().yaw > 0.1);
    }

    #[test]
    fn short_mesh_is_rejected() {
        assert!(from_landmarks(&[[0.0; 3]; 468], 0.9, 0.0, [None, None]).is_none());
    }

    #[test]
    fn blink_factor_ramps() {
        assert_eq!(blink_factor(0.05, 0.3), 0.0);
        assert_eq!(blink_factor(0.3, 0.3), 1.0);
        assert_eq!(blink_factor(0.17, 0.3), 1.0); // looking down
        assert!(blink_factor(0.12, 0.3) > 0.0 && blink_factor(0.12, 0.3) < 1.0);
    }
}
