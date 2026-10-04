import { useSyncExternalStore } from "react";
import {
  clearGaze,
  detectSsvep,
  gazeAtTarget,
  isGuidedDemoRunning,
  randomTarget,
  runGuidedDemo,
  stopGuidedDemo,
} from "../core/demo/demoDirector";
import { isSlotId, slotId } from "../core/context/types";
import { focusManager } from "../core/focus/FocusManager";
import { useFocusStore } from "../core/focus/focusStore";
import { inputEngine } from "../core/input/InputEngine";
import type { BrainCommand } from "../core/input/commands";
import { useModules } from "../core/modules/registry";
import { COMPASS } from "../core/stimulus/ssvep";
import { notify } from "../stores/notificationStore";
import { startSelection } from "../stores/selectionStore";
import { useSettings } from "../stores/settingsStore";
import { useShell } from "../stores/shellStore";

export interface DemoControl {
  id: string;
  label: string;
  run: () => void;
  /** Lit when the thing it controls is currently on / chosen. */
  active?: boolean;
}

export interface DemoGroup {
  id: string;
  title: string;
  /** Current values for the group, shown beside the title. */
  note?: string;
  controls: DemoControl[];
}

const send = (command: BrainCommand) => () => inputEngine.dispatch(command, "demo");

function detect(target: string | null, confidence: number): void {
  if (target) detectSsvep(target, confidence);
  else notify("Nothing to detect", "Look at a target first, or use a random one", "warning");
}

/** Entities are everything that is not an action slot. */
function entityTargets(): string[] {
  return focusManager
    .targetsInScope()
    .map((target) => target.id)
    .filter((id) => !isSlotId(id));
}

let entityCursor = -1;
/** Simulated gaze steps through the entities on screen, one per press. */
function lookAtNextEntity(): void {
  const entities = entityTargets();
  if (entities.length === 0) return;
  entityCursor = (entityCursor + 1) % entities.length;
  // Stands in for staring at Start selection, then resting on the entity.
  startSelection();
  void gazeAtTarget(entities[entityCursor], 450);
}

async function sweepGaze(): Promise<void> {
  for (const target of focusManager.targetsInScope().slice(0, 12)) {
    await gazeAtTarget(target.id, 420);
    await new Promise((resolve) => setTimeout(resolve, 140));
  }
}

// The guided demo flips between running and stopped; poll-free subscription.
const demoListeners = new Set<() => void>();
function subscribeDemo(listener: () => void) {
  demoListeners.add(listener);
  return () => {
    demoListeners.delete(listener);
  };
}
function toggleGuidedDemo(): void {
  const done = () => demoListeners.forEach((l) => l());
  if (isGuidedDemoRunning()) stopGuidedDemo();
  else void runGuidedDemo().finally(done);
  done();
}

/**
 * Every manual trigger for demonstrating BrainOS without hardware, as data.
 * The Demo module renders these as focus targets; the floating console
 * renders the same list as plain mouse buttons.
 */
export function useDemoControls(): DemoGroup[] {
  const modules = useModules();
  const stimulus = useSettings((s) => s.stimulus);
  const eyeTracking = useSettings((s) => s.eyeTracking);
  const developerMode = useSettings((s) => s.developerMode);
  const muted = useSettings((s) => s.sound.muted);
  const requireGaze = useSettings((s) => s.bci.requireGaze);
  const fullscreen = useShell((s) => s.fullscreen);
  const guided = useSyncExternalStore(subscribeDemo, isGuidedDemoRunning);
  const { patch } = useSettings.getState();

  const depth = (delta: number) => () =>
    patch("stimulus", { depth: Math.min(1, Math.max(0.2, Math.round((stimulus.depth + delta) * 100) / 100)) });

  return [
    {
      id: "move",
      title: "Commands",
      controls: [
        { id: "left", label: "← Left", run: send({ type: "MOVE_LEFT" }) },
        { id: "up", label: "↑ Up", run: send({ type: "MOVE_UP" }) },
        { id: "down", label: "↓ Down", run: send({ type: "MOVE_DOWN" }) },
        { id: "right", label: "→ Right", run: send({ type: "MOVE_RIGHT" }) },
        { id: "select", label: "Select", run: send({ type: "SELECT" }) },
        { id: "back", label: "Back", run: send({ type: "BACK" }) },
        { id: "home", label: "Home", run: send({ type: "HOME" }) },
      ],
    },
    {
      id: "apps",
      title: "Apps",
      controls: [
        ...modules.map((module) => ({
          id: `open-${module.id}`,
          label: `Open ${module.name}`,
          run: send({ type: "OPEN", target: module.id }),
        })),
        { id: "close", label: "Close app", run: send({ type: "CLOSE" }) },
      ],
    },
    {
      id: "ssvep",
      title: "SSVEP",
      note: COMPASS.map((point, index) => `${point} ${stimulus.frequencies[index]} Hz`).join(", "),
      controls: [
        {
          id: "flicker",
          label: stimulus.enabled ? "Stop flicker" : "Flicker actions",
          active: stimulus.enabled,
          run: () => patch("stimulus", { enabled: !stimulus.enabled }),
        },
        { id: "depth-less", label: "Flicker softer", run: depth(-0.1) },
        { id: "depth-more", label: "Flicker stronger", run: depth(0.1) },
        {
          id: "detect-gaze",
          label: "Detect on gazed target",
          run: () => detect(useFocusStore.getState().gazeTargetId, 0.92),
        },
        { id: "detect-random", label: "Detect on random target", run: () => detect(randomTarget(), 0.88) },
        {
          id: "detect-weak",
          label: "Weak detection",
          run: () => detect(useFocusStore.getState().gazeTargetId ?? randomTarget(), 0.35),
        },
        {
          id: "require-gaze",
          label: "Require gaze agreement",
          active: requireGaze,
          run: () => patch("bci", { requireGaze: !requireGaze }),
        },
      ],
    },
    {
      // The hybrid flow, exactly as hardware will drive it: gaze picks the
      // entity, an SSVEP at a slot's frequency picks the action. Both go through the
      // Intent Engine; nothing here calls an action directly.
      id: "context",
      title: "Context actions",
      note: "gaze picks the entity, SSVEP picks the action",
      controls: [
        { id: "start-selection", label: "Start selection", run: startSelection },
        { id: "look-next", label: "Select → next entity", run: lookAtNextEntity },
        ...COMPASS.map((point, index) => ({
          id: `ssvep-slot-${index + 1}`,
          label: `SSVEP ${stimulus.frequencies[index]} Hz → ${point}`,
          run: () => detect(slotId(index + 1), 0.92),
        })),
        { id: "ssvep-slot-weak", label: "Weak SSVEP → N", run: () => detect(slotId(1), 0.35) },
      ],
    },
    {
      id: "gaze",
      title: "Gaze",
      controls: [
        {
          id: "follow",
          label: "Gaze follows pointer",
          active: eyeTracking.followPointer,
          run: () => patch("eyeTracking", { enabled: true, followPointer: !eyeTracking.followPointer }),
        },
        { id: "sweep", label: "Sweep across targets", run: () => void sweepGaze() },
        {
          id: "look-random",
          label: "Look at random target",
          run: () => {
            const target = randomTarget();
            if (target) void gazeAtTarget(target, 700);
          },
        },
        { id: "clear", label: "Clear gaze", run: clearGaze },
      ],
    },
    {
      id: "shell",
      title: "Shell",
      controls: [
        { id: "guided", label: guided ? "Stop guided demo" : "Run guided demo", active: guided, run: toggleGuidedDemo },
        {
          id: "notify",
          label: "Send notification",
          run: () => notify("Calibration complete", "Decoder accuracy 94% over 40 trials", "signal"),
        },
        {
          id: "dev",
          label: "Developer overlay",
          active: developerMode,
          run: send({ type: "SYSTEM", action: "toggle-dev-overlay" }),
        },
        { id: "mute", label: "Mute sound", active: muted, run: send({ type: "SYSTEM", action: "toggle-mute" }) },
        {
          id: "fullscreen",
          label: "Fullscreen",
          active: fullscreen,
          run: send({ type: "SYSTEM", action: "toggle-fullscreen" }),
        },
      ],
    },
  ];
}
