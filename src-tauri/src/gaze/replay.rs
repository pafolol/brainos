//! Record a session's per-frame features, and play one back in place of a camera.
//!
//! The file is JSON lines: one `Features` object per frame, or `null` for a
//! frame with no face. Replaying exercises everything after inference
//! (confidence, calibration, filtering, mapping, events) on a machine with no
//! webcam, which is how the pipeline is developed and tested.
//!
//!   BRAINOS_GAZE_RECORD=session.jsonl   tee the live camera's features to a file
//!   BRAINOS_GAZE_REPLAY=session.jsonl   use that file instead of a camera

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;
use std::time::Duration;

use super::features::Features;
use super::pipeline::Reading;
use super::GazeSource;

pub const REPLAY_ENV: &str = "BRAINOS_GAZE_REPLAY";
pub const RECORD_ENV: &str = "BRAINOS_GAZE_RECORD";

/// Used between frames whose timestamps say nothing (a lost face, a loop).
const FRAME_MS: f64 = 33.0;

pub fn parse(text: &str) -> Result<Vec<Reading>, String> {
    text.lines()
        .filter(|line| !line.trim().is_empty())
        .enumerate()
        .map(|(index, line)| {
            let frame: Option<Features> =
                serde_json::from_str(line).map_err(|e| format!("Replay line {}: {e}", index + 1))?;
            Ok(frame.map_or(Reading::NoFace, Reading::Features))
        })
        .collect()
}

/// Plays a recording at its original pace, forever.
pub struct ReplaySource {
    frames: Vec<Reading>,
    next: usize,
    last_t: Option<f64>,
}

impl ReplaySource {
    pub fn open(path: &Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read replay {}: {e}", path.display()))?;
        let frames = parse(&text)?;
        if frames.is_empty() {
            return Err(format!("Replay {} has no frames", path.display()));
        }
        Ok(Self { frames, next: 0, last_t: None })
    }
}

impl GazeSource for ReplaySource {
    fn next(&mut self) -> Result<Reading, String> {
        let reading = self.frames[self.next];
        self.next = (self.next + 1) % self.frames.len();

        let t = match reading {
            Reading::Features(features) => Some(features.t),
            _ => None,
        };
        let wait = match (self.last_t, t) {
            (Some(last), Some(now)) if now > last => (now - last).min(1000.0),
            _ => FRAME_MS,
        };
        self.last_t = t;
        std::thread::sleep(Duration::from_secs_f64(wait / 1000.0));
        Ok(reading)
    }
}

pub struct Recorder(BufWriter<File>);

impl Recorder {
    /// `None` unless `BRAINOS_GAZE_RECORD` names a writable file.
    pub fn from_env() -> Option<Self> {
        let path = std::env::var_os(RECORD_ENV)?;
        File::create(path).ok().map(|file| Self(BufWriter::new(file)))
    }

    pub fn write(&mut self, reading: &Reading) {
        let line = match reading {
            Reading::Features(features) => serde_json::to_string(features).unwrap_or_default(),
            _ => "null".into(),
        };
        // A full disk must not take tracking down with it.
        let _ = writeln!(self.0, "{line}").and_then(|()| self.0.flush());
    }
}

#[cfg(test)]
mod tests {
    use super::super::mapping::Viewport;
    use super::super::pipeline::tests::{looking_at, model};
    use super::super::pipeline::{Pipeline, Tracking};
    use super::*;

    fn recording() -> String {
        let mut lines = Vec::new();
        for frame in 0..12 {
            let mut features = looking_at([480.0, 810.0], 0.3);
            features.t = f64::from(frame) * 33.0;
            lines.push(serde_json::to_string(&features).unwrap());
        }
        lines.push("null".into());
        lines.join("\n")
    }

    #[test]
    fn a_recording_replays_through_the_pipeline() {
        let frames = parse(&recording()).unwrap();
        assert_eq!(frames.len(), 13);

        let screen = Viewport { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
        let mut pipeline = Pipeline::new(Some(model()));
        let outputs: Vec<_> =
            frames.iter().enumerate().map(|(i, f)| pipeline.step(*f, &screen, 5_000.0 + i as f64 * 33.0)).collect();

        let tracked = outputs[11].sample.unwrap();
        assert!((tracked.x - 0.25).abs() < 0.02 && (tracked.y - 0.75).abs() < 0.02, "{tracked:?}");
        assert_eq!(outputs[12].state, Tracking::NoFace);
        assert_eq!(outputs[12].sample.unwrap().confidence, 0.0);
    }

    #[test]
    fn what_the_recorder_writes_the_parser_reads() {
        let path = std::env::temp_dir().join(format!("brainos-gaze-rec-{}.jsonl", std::process::id()));
        let mut recorder = Recorder(BufWriter::new(File::create(&path).unwrap()));
        let features = looking_at([960.0, 540.0], 0.3);
        recorder.write(&Reading::Features(features));
        recorder.write(&Reading::NoFace);
        drop(recorder);

        let frames = parse(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let _ = std::fs::remove_file(&path);
        assert!(matches!(frames[0], Reading::Features(f) if f == features));
        assert!(matches!(frames[1], Reading::NoFace));
    }

    #[test]
    fn a_broken_line_is_reported_with_its_number() {
        assert!(parse("null\n{oops").unwrap_err().contains("line 2"));
    }
}
