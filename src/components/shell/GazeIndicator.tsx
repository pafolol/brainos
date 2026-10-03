import { useEffect, useRef } from "react";
import { useFocusStore } from "../../core/focus/focusStore";
import { useSettings } from "../../stores/settingsStore";

/**
 * Where the tracker thinks the user is looking. Off unless asked for
 * (developer mode, or "Show gaze point" in Settings): in normal use a cursor
 * that follows your eyes is a distraction.
 *
 * Moved by writing a transform outside React, since gaze updates every frame.
 */
export function GazeIndicator() {
  const visible = useSettings((s) => s.eyeTracking.enabled && (s.developerMode || s.eyeTracking.showPoint));
  const dot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible) return;
    const apply = () => {
      const element = dot.current;
      if (!element) return;
      const point = useFocusStore.getState().gazePoint;
      element.style.opacity = point ? String(0.35 + point.confidence * 0.65) : "0";
      if (point) element.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
    };
    apply();
    return useFocusStore.subscribe((state, previous) => {
      if (state.gazePoint !== previous.gazePoint) apply();
    });
  }, [visible]);

  if (!visible) return null;
  return (
    <div
      ref={dot}
      className="pointer-events-none absolute left-0 top-0 z-[60] opacity-0 transition-opacity duration-200"
    >
      <div className="absolute -left-[1.4rem] -top-[1.4rem] size-[2.8rem] rounded-full border-2 border-gaze/80 shadow-[0_0_1.4rem_var(--sig-gaze)]" />
      <div className="absolute -left-[0.2rem] -top-[0.2rem] size-[0.4rem] rounded-full bg-gaze" />
    </div>
  );
}
