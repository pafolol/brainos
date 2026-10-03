import { useSyncExternalStore } from "react";
import {
  clearGaze,
  detectP300,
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
import type { StimulusSequence } from "../core/stimulus/StimulusController";
import { notify } from "../stores/notificationStore";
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

const SEQUENCES: { value: StimulusSequence; label: string }[] = [
  { value: "sequential", label: "In order" },
  { value: "random", label: "Random" },
  { value: "rows-columns", label: "Rows + columns" },
];

function detect(target: string | null, confidence: number): void {
  if (target) detectP300(target, confidence);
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

  const interval = (delta: number) => () =>
    patch("stimulus", { intervalMs: Math.min(1500, Math.max(80, stimulus.intervalMs + delta)) });
  const duration = (delta: number) => () =>
    patch("stimulus", { durationMs: Math.min(600, Math.max(30, stimulus.durationMs + delta)) });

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
      id: "p300",
      title: "P300",
      note: `every ${stimulus.intervalMs} ms, lit ${stimulus.durationMs} ms`,
      controls: [
        {
          id: "flash",
          label: stimulus.enabled ? "Stop flashing" : "Flash targets",
          active: stimulus.enabled,
          run: () => patch("stimulus", { enabled: !stimulus.enabled }),
        },
        ...SEQUENCES.map((sequence) => ({
          id: `seq-${sequence.value}`,
          label: sequence.label,
          active: stimulus.sequence === sequence.value,
          run: () => patch("stimulus", { sequence: sequence.value }),
        })),
        { id: "interval-less", label: "Interval −", run: interval(-40) },
        { id: "interval-more", label: "Interval +", run: interval(40) },
        { id: "duration-less", label: "Flash −", run: duration(-20) },
        { id: "duration-more", label: "Flash +", run: duration(20) },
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
      // entity, a P300 on a slot picks the action. Both go through the
      // Intent Engine; nothing here calls an action directly.
      id: "context",
      title: "Context actions",
      note: "gaze picks the entity, P300 picks the action",
      controls: [
        { id: "look-next", label: "Gaze → next entity", run: lookAtNextEntity },
        ...[1, 2, 3, 4].map((position) => ({
          id: `p300-slot-${position}`,
          label: `P300 → action ${position}`,
          run: () => detect(slotId(position), 0.92),
        })),
        { id: "p300-slot-weak", label: "Weak P300 → action 1", run: () => detect(slotId(1), 0.35) },
        {
          id: "flash-actions",
          label: "Flash actions only",
          active: stimulus.targets === "actions",
          run: () => patch("stimulus", { targets: stimulus.targets === "actions" ? "all" : "actions" }),
        },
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
