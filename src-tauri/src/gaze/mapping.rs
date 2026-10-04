//! Screen pixels <-> the webview's viewport.
//!
//! Calibration works in screen pixels because that is where the user's eyes
//! are pointed; the Intent Engine wants 0-1 across the webview. Everything
//! here is in *physical* pixels of the desktop (what Tauri reports for window
//! positions and sizes), so the scale factor never enters the arithmetic.

use serde::{Deserialize, Serialize};

/// The webview's content area on the desktop, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Viewport {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Screen point -> viewport fractions. Deliberately not clamped: gaze outside
/// a windowed BrainOS is real, and simply hits no target.
pub fn screen_to_viewport(point: [f64; 2], viewport: &Viewport) -> [f64; 2] {
    [
        (point[0] - viewport.x) / viewport.width.max(1.0),
        (point[1] - viewport.y) / viewport.height.max(1.0),
    ]
}

/// Viewport fractions -> screen point; the inverse of `screen_to_viewport`.
pub fn viewport_to_screen(point: [f64; 2], viewport: &Viewport) -> [f64; 2] {
    [viewport.x + point[0] * viewport.width, viewport.y + point[1] * viewport.height]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fullscreen_is_the_identity_on_fractions() {
        let screen = Viewport { x: 0.0, y: 0.0, width: 2560.0, height: 1440.0 };
        assert_eq!(screen_to_viewport([1280.0, 360.0], &screen), [0.5, 0.25]);
        assert_eq!(screen_to_viewport([0.0, 1440.0], &screen), [0.0, 1.0]);
    }

    #[test]
    fn windowed_accounts_for_position_and_size() {
        let window = Viewport { x: 400.0, y: 200.0, width: 1600.0, height: 900.0 };
        assert_eq!(screen_to_viewport([1200.0, 650.0], &window), [0.5, 0.5]);
        assert_eq!(screen_to_viewport([400.0, 200.0], &window), [0.0, 0.0]);
    }

    #[test]
    fn the_two_directions_undo_each_other() {
        let window = Viewport { x: 400.0, y: 200.0, width: 1600.0, height: 900.0 };
        let screen = viewport_to_screen([0.25, 0.75], &window);
        assert_eq!(screen, [800.0, 875.0]);
        assert_eq!(screen_to_viewport(screen, &window), [0.25, 0.75]);
    }

    #[test]
    fn a_second_monitor_has_a_non_zero_origin() {
        let window = Viewport { x: 2560.0, y: 0.0, width: 1920.0, height: 1080.0 };
        assert_eq!(screen_to_viewport([3520.0, 540.0], &window), [0.5, 0.5]);
    }

    #[test]
    fn outside_the_window_falls_outside_zero_to_one() {
        let window = Viewport { x: 400.0, y: 200.0, width: 1600.0, height: 900.0 };
        let [x, y] = screen_to_viewport([200.0, 1300.0], &window);
        assert!(x < 0.0 && y > 1.0);
    }
}
