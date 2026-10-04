/**
 * Composition root: builds the singletons and wires them together.
 *
 *   adapters ─┐
 *             ├─> InputEngine ─> commandRouter ─> focus / shell / modules
 *   signals ──> IntentEngine ┘
 *
 * Nothing here renders. React reads the resulting state from the stores.
 */
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useAgentStore } from "../stores/agentStore";
import { notify } from "../stores/notificationStore";
import { useSettings } from "../stores/settingsStore";
import { useShell } from "../stores/shellStore";
import { useTelemetry } from "../stores/telemetryStore";
import { AgentController } from "./agent/AgentController";
import { MockCodingAgent } from "./agent/MockCodingAgent";
import { OpenCodeAgent } from "./agent/opencode/OpenCodeAgent";
import { ContextEngine } from "./context/ContextEngine";
import { contextRegistry } from "./context/ContextRegistry";
import { isSlotId, slotPosition } from "./context/types";
import { focusManager } from "./focus/FocusManager";
import { useFocusStore } from "./focus/focusStore";
import { DEFAULT_SNAP_PX, snapRadius } from "./gaze/calibrationPlan";
import { NativeGazeAdapter } from "./gaze/NativeGazeAdapter";
import { GamepadAdapter } from "./input/adapters/GamepadAdapter";
import { KeyboardAdapter } from "./input/adapters/KeyboardAdapter";
import { MouseAdapter } from "./input/adapters/MouseAdapter";
import type { CommandEvent } from "./input/commands";
import { inputEngine } from "./input/InputEngine";
import { IntentEngine } from "./intent/IntentEngine";
import { KeyboardPolicy } from "./intent/policies";
import type { Interaction } from "./intent/types";
import { moduleRegistry } from "./modules/registry";
import { routeCommand } from "./shell/commandRouter";
import { sound } from "./sound/SoundManager";
import { StimulusController } from "./stimulus/StimulusController";
import { system } from "./system";
import { ExternalCommandAdapter } from "./websocket/ExternalCommandAdapter";
import { RelaySocketTransport } from "./websocket/RelaySocketTransport";
import { TauriSocketTransport } from "./websocket/TauriSocketTransport";
import { DEFAULT_SOCKET_PORT } from "./websocket/transport";

/**
 * Gaze snaps to a target when it lands this close to one (px). The webcam
 * tracker knows how accurate its calibration is and reaches that far; other
 * sources keep the default.
 */
/**
 * How much of the previous gaze point each new sample keeps: about 150 ms of
 * lag at camera rate, which takes out what shake the tracker's own fixation
 * filter leaves. Fixed, not a setting: the right value follows from the
 * tracker's noise, which the calibration measures, not from taste.
 */
const GAZE_SMOOTHING = 0.8;
/**
 * Samples a tracker is less sure of than this are dropped. The webcam
 * tracker reports blinks and part-closed lids at 0.1 or less and everything
 * usable above 0.6, so the exact value matters little.
 */
const GAZE_MIN_CONFIDENCE = 0.5;

function gazeSnap(): number {
  if (useSettings.getState().eyeTracking.source !== "webcam") return DEFAULT_SNAP_PX;
  return snapRadius(useTelemetry.getState().gaze.accuracy, window.devicePixelRatio);
}
/** Gaze is forgotten when no sample arrives for this long. */
const GAZE_TIMEOUT_MS = 1500;
/** External clients are told where BrainOS's own tracker points this often. */
const GAZE_PUBLISH_MS = 100;

/** Tracks the selected entity and the actions on offer for it. */
export const contextEngine = new ContextEngine({
  registry: contextRegistry,
  onError: (action, error) =>
    notify(`"${action.label}" failed`, error instanceof Error ? error.message : String(error), "warning"),
});

/** Which interaction a signal's target belongs to; this picks the intent policy. */
function interactionFor(targetId: string): Interaction {
  if (isSlotId(targetId)) {
    const state = contextEngine.getState();
    const position = slotPosition(targetId) ?? 0;
    const action = state.slots[position - 1]?.action ?? null;
    return {
      mode: state.confirming ? "confirmation" : "context-menu",
      slot: {
        position,
        label: action?.label ?? null,
        disabled: action?.disabled ?? false,
        entityLabel: state.context?.label,
      },
    };
  }
  if (targetId.startsWith(KeyboardPolicy.PREFIX)) return { mode: "keyboard" };
  return { mode: "navigation" };
}

export const intentEngine = new IntentEngine({
  dispatch: inputEngine.dispatch,
  getConfig: () => {
    const { bci, eyeTracking } = useSettings.getState();
    return {
      bciEnabled: bci.enabled,
      p300Threshold: bci.threshold,
      requireGazeAgreement: bci.requireGaze,
      gazeEnabled: eyeTracking.enabled,
      gazeSmoothing: GAZE_SMOOTHING,
      gazeMinConfidence: GAZE_MIN_CONFIDENCE,
    };
  },
  getFocusedId: () => focusManager.focusedId,
  getGazeTargetId: () => useFocusStore.getState().gazeTargetId,
  targetExists: (id) => focusManager.has(id) && focusManager.get(id)?.scope === focusManager.scope,
  targetAt: (x, y) => focusManager.targetAt(x, y, gazeSnap()),
  setGaze: (point, targetId) => focusManager.setGaze(point, targetId),
  getInteraction: interactionFor,
});

/** Port of the agent server BrainOS starts when none is running. */
function agentPort(serverUrl: string): string {
  try {
    return new URL(serverUrl).port || "4096";
  } catch {
    return "4096";
  }
}

/** The Code module's link to whichever coding agent is configured. */
export const agentController = new AgentController({
  createAgent: () => {
    const { agent } = useSettings.getState();
    if (agent.backend === "mock") return new MockCodingAgent();
    return new OpenCodeAgent({
      baseUrl: agent.serverUrl,
      projectsRoot: agent.projectsRoot,
      startServer: () =>
        system.startService("opencode", "opencode", ["serve", "--port", agentPort(agent.serverUrl), "--hostname", "127.0.0.1"]),
    });
  },
  getView: () => useAgentStore.getState(),
  setView: (patch) => useAgentStore.setState(patch),
  getPreferences: () => useSettings.getState().agent,
  report: (title, detail) => notify(title, detail, "warning"),
});

/** What external controllers are told about the current context. */
function contextSnapshot() {
  const state = contextEngine.getState();
  return {
    id: state.context?.id ?? null,
    label: state.context?.label ?? null,
    entity: state.entityId,
    confirming: state.confirming,
    slots: state.slots.map((slot) => ({ id: slot.id, action: slot.action?.id ?? null, label: slot.action?.label ?? null })),
  };
}

export const stimulus = new StimulusController(focusManager);

export const externalAdapter = new ExternalCommandAdapter({
  transport: isTauri()
    ? new TauriSocketTransport()
    : new RelaySocketTransport(`ws://127.0.0.1:${DEFAULT_SOCKET_PORT}`),
  onSignal: (signal) => intentEngine.signal(signal),
  // Simulated hardware: resolve a target to coordinates, then feed ordinary
  // gaze samples through the Intent Engine like a real tracker would.
  onSimulateGaze: (targetId) => void import("./demo/demoDirector").then((demo) => demo.gazeAtTarget(targetId, 500)),
  onStatus: (status) => {
    const previous = useTelemetry.getState().socket;
    useTelemetry.setState({ socket: status });
    if (status.clients > previous.clients) notify("Controller connected", status.endpoint, "success");
    else if (status.clients < previous.clients) notify("Controller disconnected", undefined, "warning");
  },
  getState: () => {
    const focus = useFocusStore.getState();
    return {
      activeModule: useShell.getState().activeModuleId,
      scope: focus.scope,
      focused: focus.focusedId,
      gazeTarget: focus.gazeTargetId,
      targets: focusManager.snapshot(),
      context: contextSnapshot(),
      modules: moduleRegistry.list().map((m) => m.id),
    };
  },
});

/** The webcam tracker lives in the desktop shell; a browser has none. */
const nativeGaze = isTauri()
  ? new NativeGazeAdapter({
      listen: (event, handler) => listen(event, (message) => handler(message.payload as never)),
      bridge: system,
      onSignal: (signal) => intentEngine.signal(signal),
      onStatus: (gaze) => useTelemetry.setState({ gaze }),
    })
  : null;

/**
 * Implicit recalibration: whatever the user just chose, they were looking at
 * it. `SELECT` acts on the focused target; an `ACTIVATE` counts only when a
 * P300 caused it, since a number key says nothing about the eyes.
 */
function confirmLook(event: CommandEvent): void {
  if (!nativeGaze) return;
  const { command, source } = event;
  const id =
    command.type === "SELECT" ? focusManager.focusedId : command.type === "ACTIVATE" && source === "p300" ? command.target : null;
  const rect = id ? focusManager.getRect(id) : null;
  if (!rect) return;
  nativeGaze.confirmLook({
    x: (rect.left + rect.width / 2) / window.innerWidth,
    y: (rect.top + rect.height / 2) / window.innerHeight,
  });
}

function followPointer(event: PointerEvent): void {
  intentEngine.signal({
    kind: "gaze",
    x: event.clientX / window.innerWidth,
    y: event.clientY / window.innerHeight,
    confidence: 0.96,
  });
}

function applySettings(): void {
  const settings = useSettings.getState();
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.motion = settings.animations;
  root.dataset.dev = String(settings.developerMode);

  inputEngine.setEnabled("keyboard", settings.inputs.keyboard);
  inputEngine.setEnabled("mouse", settings.inputs.mouse);
  inputEngine.setEnabled("controller", settings.inputs.controller);
  inputEngine.setEnabled("external", settings.inputs.external);

  sound.configure(settings.sound);
  stimulus.configure(settings.stimulus);

  window.removeEventListener("pointermove", followPointer);
  if (settings.eyeTracking.enabled && settings.eyeTracking.followPointer) {
    window.addEventListener("pointermove", followPointer);
  }
  nativeGaze?.sync(settings.eyeTracking);
  if (!settings.eyeTracking.enabled) intentEngine.clearGaze();
}

let started = false;

/** Starts BrainOS. Safe to call more than once. */
export function startBrainOS(): void {
  if (started) return;
  started = true;

  inputEngine.attach(new KeyboardAdapter({ isTextEntryActive: () => focusManager.focusedAcceptsText() }), false);
  inputEngine.attach(new MouseAdapter({ onHover: (id) => focusManager.setHovered(id) }), false);
  inputEngine.attach(new GamepadAdapter(), false);
  inputEngine.attach(externalAdapter, false);

  inputEngine.subscribe((event) => {
    useTelemetry.getState().recordCommand(event);
    // Before routing: activating a target can replace the screen it is on.
    confirmLook(event);
    routeCommand(event);
  });

  intentEngine.subscribe((record) => {
    useTelemetry.getState().recordIntent(record);
    const target = record.signal.kind === "p300" ? record.signal.target : undefined;
    externalAdapter.publish({
      event: "intent",
      accepted: record.decision.accepted,
      reason: record.decision.reason,
      confidence: record.decision.confidence,
      target,
      mode: record.decision.mode,
    });
    if (record.decision.accepted) sound.play("detect");
  });

  // Gaze arrives at tracker rate; observers only need to know it is alive.
  // A tracker that goes quiet must not leave a stale gaze target behind.
  let lastGazeMark = 0;
  let lastGazePublish = 0;
  let gazeTimeout: ReturnType<typeof setTimeout> | undefined;
  intentEngine.onGaze((timestamp) => {
    clearTimeout(gazeTimeout);
    gazeTimeout = setTimeout(() => intentEngine.clearGaze(), GAZE_TIMEOUT_MS);
    // A decoder can weigh a P300 against where BrainOS sees the eyes. A
    // tracker that is itself a client already knows; don't echo it back.
    if (timestamp - lastGazePublish >= GAZE_PUBLISH_MS && useSettings.getState().eyeTracking.source !== "external") {
      lastGazePublish = timestamp;
      const { gazePoint, gazeTargetId } = useFocusStore.getState();
      if (gazePoint) {
        externalAdapter.publish({
          event: "gaze",
          x: gazePoint.x / window.innerWidth,
          y: gazePoint.y / window.innerHeight,
          confidence: gazePoint.confidence,
          target: gazeTargetId,
        });
      }
    }
    if (timestamp - lastGazeMark < 250) return;
    lastGazeMark = timestamp;
    useTelemetry.setState((s) => ({
      gazeSeenAt: timestamp,
      sourceActivity: { ...s.sourceActivity, gaze: timestamp },
    }));
  });

  stimulus.subscribe((event) => externalAdapter.publish({ event: "stimulus", ...event }));

  useFocusStore.subscribe((state, previous) => {
    if (state.focusedId !== previous.focusedId) externalAdapter.publish({ event: "focus", target: state.focusedId });

    // Focus and gaze both nominate the entity that actions apply to.
    if (state.scope !== previous.scope) contextEngine.setScope(state.scope, useShell.getState().activeModuleId);
    if (state.focusedId !== previous.focusedId) contextEngine.considerEntity(state.focusedId);
    if (state.gazeTargetId !== previous.gazeTargetId && state.gazeTargetId) {
      contextEngine.considerEntity(state.gazeTargetId);
    }
  });

  let lastContext = "";
  contextEngine.subscribe(() => {
    const snapshot = contextSnapshot();
    const key = JSON.stringify(snapshot);
    if (key === lastContext) return;
    lastContext = key;
    externalAdapter.publish({ event: "context", ...snapshot });
  });

  // Changing the agent backend or its address means a different agent.
  useSettings.subscribe((state, previous) => {
    const changed =
      state.agent.backend !== previous.agent.backend ||
      state.agent.serverUrl !== previous.agent.serverUrl ||
      state.agent.projectsRoot !== previous.agent.projectsRoot;
    if (changed && useAgentStore.getState().availability !== null) void agentController.connect();
  });
  useShell.subscribe((state, previous) => {
    if (state.activeModuleId !== previous.activeModuleId) {
      externalAdapter.publish({ event: "module", active: state.activeModuleId });
    }
  });

  if (!system.native) void system.gazeStatus().then((gaze) => useTelemetry.setState({ gaze }));

  useSettings.subscribe(applySettings);
  applySettings();

  void system.isFullscreen().then((fullscreen) => useShell.setState({ fullscreen }));
  document.addEventListener("fullscreenchange", () => {
    if (!system.native) useShell.setState({ fullscreen: Boolean(document.fullscreenElement) });
  });
}
