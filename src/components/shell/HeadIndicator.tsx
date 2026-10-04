import { useEffect, useRef } from "react";
import { headOffset, loadHeadRest, type HeadPose } from "../../core/gaze/headRest";
import { system } from "../../core/system";

/** The marker stops this far past the edge of the box, so "far out" still shows which way. */
const MAX_TRAVEL = 1.7;

/**
 * A small copy of the calibration's head box, shown on every screen: the
 * box is where the head was calibrated, the dot is where it is now. Keep
 * the dot in the box and the gaze point stays where the calibration put it.
 *
 * Until a calibration has recorded a pose, the first reading stands in.
 * Written straight to the DOM: this moves at camera rate.
 */
export function HeadIndicator() {
  const root = useRef<HTMLSpanElement>(null);
  const dot = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let fallback: HeadPose | null = null;
    return system.onGazeFeatures((features) => {
      const element = root.current;
      if (!element || !dot.current) return;
      element.toggleAttribute("data-lost", !features);
      if (!features) return;
      // Read every time: a calibration finishing elsewhere replaces it.
      const rest = loadHeadRest() ?? (fallback ??= { yaw: features.yaw, pitch: features.pitch });
      const offset = headOffset(features, rest);
      const clamp = (value: number) => Math.max(-MAX_TRAVEL, Math.min(MAX_TRAVEL, value));
      // The box is the middle half of the indicator, as in the calibration.
      dot.current.style.left = `${50 + clamp(offset.x) * 25}%`;
      dot.current.style.top = `${50 + clamp(offset.y) * 25}%`;
      element.toggleAttribute("data-outside", !offset.inside);
    });
  }, []);

  return (
    <span ref={root} className="head-indicator" title="Head position: keep the dot in the box" data-lost>
      <span className="head-indicator-box" />
      <span ref={dot} className="head-indicator-dot" />
    </span>
  );
}
