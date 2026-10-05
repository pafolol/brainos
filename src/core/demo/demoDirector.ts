import { slotId } from "../context/types";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import { focusManager } from "../focus/FocusManager";
import { useFocusStore } from "../focus/focusStore";
import { inputEngine } from "../input/InputEngine";
import type { BrainCommand } from "../input/commands";
import { intentEngine } from "../runtime";

/**
 * Simulated hardware for demos: synthetic gaze paths, SSVEP detections and a
 * scripted walkthrough. Everything goes through the Intent Engine or the
 * Input Engine, exactly as real devices will.
 */

/** How long the simulated eyes rest on a point after reaching it. */
const FIXATION_MS = 8000;

let gazeFrame = 0;
let runToken = 0;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

function send(command: BrainCommand): void {
  inputEngine.dispatch(command, "demo");
}

export function isGuidedDemoRunning(): boolean {
  return runToken % 2 === 1;
}

export function stopGuidedDemo(): void {
  if (!isGuidedDemoRunning()) return;
  runToken++;
  cancelAnimationFrame(gazeFrame);
  useSettings.getState().patch("stimulus", { enabled: false });
}

/**
 * Hands-free walkthrough: look at a tile, let the actions flicker, detect
 * the one at the top ("Open"), come home, then drive the shell with plain
 * commands.
 */
export async function runGuidedDemo(): Promise<void> {
  stopGuidedDemo();
  const token = ++runToken;
  const alive = () => runToken === token;
  const settings = useSettings.getState();
  const step = async (ms: number) => {
    await wait(ms);
    if (!alive()) throw new Error("cancelled");
  };

  try {
    settings.patch("eyeTracking", { enabled: true, followPointer: false });
    settings.set({ developerMode: true });
    send({ type: "HOME" });
    notify("Guided demo", "Start selection, look at an app, then SSVEP picks the action", "signal");
    await step(900);

    settings.patch("stimulus", { enabled: true });
    await gazeAtTarget("files", 700);
    await step(350);
    // Looking alone selects nothing. Switch selecting on, then rest on a tile.
    await gazeAtTarget("shell.select", 900);
    await step(useSettings.getState().view.selectStartMs + 500);
    await gazeAtTarget("brain", 1100);
    await step(useSettings.getState().view.dwellMs + 600);

    // The tile is selected: the island says the flashing is starting, then its actions flicker.
    await step(useSettings.getState().bci.flashWaitMs + 1800);
    // Slot 1, at the top of the screen, is "Open" for the tile being looked at.
    detectSsvep(slotId(1), 0.93);
    await step(2800);

    settings.patch("stimulus", { enabled: false });
    await step(400);
    // Out again by the eyes alone: a long look at Home, on the left edge.
    await gazeAtTarget("shell.home", 900);
    await step(useSettings.getState().view.selectStartMs + 700);
    // In case the stare did not hold.
    send({ type: "HOME" });
    await step(1100);

    notify("Same commands, any source", "Now driven by plain MOVE and SELECT commands", "info");
    for (const command of [
      { type: "MOVE_RIGHT" },
      { type: "MOVE_UP" },
      { type: "MOVE_LEFT" },
      { type: "SELECT" },
    ] satisfies BrainCommand[]) {
      send(command);
      await step(520);
    }
    await step(2200);
    send({ type: "HOME" });
    await step(600);
    clearGaze();
    notify("Demo finished", undefined, "success");
  } catch {
    /* cancelled */
  } finally {
    if (alive()) {
      useSettings.getState().patch("stimulus", { enabled: false });
      runToken++;
    }
  }
}
