//! Placeholder for a Tobii backend (cargo feature `tobii`). Not implemented.
//!
//! The intended shape: link the Tobii Stream Engine through FFI
//! (`tobii_api_create`, `tobii_device_create`, `tobii_gaze_point_subscribe`),
//! and in `GazeSource::next` wait for the next gaze-point callback and return
//! `Reading::Screen { x, y, confidence }` in physical screen pixels. A Tobii
//! tracker is calibrated by its own software, so its readings skip BrainOS's
//! calibration model and go straight to filtering and viewport mapping;
//! `Pipeline::step` already handles that variant.
//!
//! What it needs before it can exist: the Stream Engine SDK (licensed
//! separately by Tobii), a `build.rs` link step behind this feature, and a
//! branch in `open_source` that picks it when the user chooses it.
