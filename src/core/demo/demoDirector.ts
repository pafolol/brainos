import { focusManager } from "../focus/FocusManager";
import { useFocusStore } from "../focus/focusStore";
import { intentEngine } from "../runtime";

/**
 * Simulated hardware for demos: synthetic gaze paths and SSVEP detections.
 * Everything goes through the Intent Engine, exactly as real devices will.
 */

/** How long the simulated eyes rest on a point after reaching it. */
const FIXATION_MS = 8000;

let gazeFrame = 0;

function centreOf(targetId: string): { x: number; y: number } | null {
  const rect = focusManager.getRect(targetId);
  if (!rect) return null;
  return {
    x: (rect.left + rect.width / 2) / window.innerWidth,
    y: (rect.top + rect.height / 2) / window.innerHeight,
  };
}

/** Glides the simulated gaze to a normalised point, with a little tremor. */
export function gazeTo(x: number, y: number, durationMs = 900): Promise<void> {
  cancelAnimationFrame(gazeFrame);
  const current = useFocusStore.getState().gazePoint;
  const fromX = current ? current.x / window.innerWidth : 0.5;
  const fromY = current ? current.y / window.innerHeight : 0.5;
  const start = performance.now();

  return new Promise((resolve) => {
    const tick = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const tremor = 0.0015 + (1 - t) * 0.004;
      intentEngine.signal({
        kind: "gaze",
        x: fromX + (x - fromX) * eased + (Math.random() - 0.5) * tremor,
        y: fromY + (y - fromY) * eased + (Math.random() - 0.5) * tremor,
        confidence: 0.9 + Math.random() * 0.08,
      });
      if (t >= 1) resolve();
      // Keep fixating after arrival, as eyes do, until told to look elsewhere.
      if (elapsed < durationMs + FIXATION_MS) gazeFrame = requestAnimationFrame(tick);
    };
    gazeFrame = requestAnimationFrame(tick);
  });
}

export function gazeAtTarget(targetId: string, durationMs?: number): Promise<void> {
  const centre = centreOf(targetId);
  return centre ? gazeTo(centre.x, centre.y, durationMs) : Promise.resolve();
}

export function clearGaze(): void {
  cancelAnimationFrame(gazeFrame);
  intentEngine.clearGaze();
}

let detecting = false;

/**
 * Reports an SSVEP detection as the decoder would.
 *
 * A detection selects its target, and that target may be the very control
 * that triggered the detection, so re-entrant calls are dropped.
 */
export function detectSsvep(targetId: string, confidence = 0.92): void {
  if (detecting) return;
  detecting = true;
  try {
    intentEngine.signal({ kind: "ssvep", target: targetId, confidence });
  } finally {
    detecting = false;
  }
}

export function randomTarget(): string | null {
  const targets = focusManager.targetsInScope();
  return targets.length ? targets[Math.floor(Math.random() * targets.length)].id : null;
}
