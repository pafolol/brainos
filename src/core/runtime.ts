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
import { useAgentStore, useNotesAgentStore, useSceneAgentStore } from "../stores/agentStore";
import { aim } from "../stores/aimStore";
import { useSceneStore } from "../stores/sceneStore";
import { notify } from "../stores/notificationStore";
import { DEFAULT_AGENT_MODEL, useSettings, type GazeSteadiness } from "../stores/settingsStore";
import { useShell } from "../stores/shellStore";
import { useTelemetry } from "../stores/telemetryStore";
import { AgentController } from "./agent/AgentController";
import { MockCodingAgent } from "./agent/MockCodingAgent";
import { OpenCodeAgent } from "./agent/opencode/OpenCodeAgent";
import type { CodingAgent } from "./agent/types";
import { bootCalibration } from "./boot";
import { ContextEngine } from "./context/ContextEngine";
import { contextRegistry } from "./context/ContextRegistry";
import { isSlotId, slotPosition } from "./context/types";
import { focusManager } from "./focus/FocusManager";
import { useFocusStore } from "./focus/focusStore";
import { CONTROL_ACTION } from "./focus/types";
import { DEFAULT_SNAP_PX, snapRadius } from "./gaze/calibrationPlan";
import { NativeGazeAdapter } from "./gaze/NativeGazeAdapter";
import { KeyboardAdapter } from "./input/adapters/KeyboardAdapter";
import { MouseAdapter } from "./input/adapters/MouseAdapter";
import type { CommandEvent } from "./input/commands";
import { inputEngine } from "./input/InputEngine";
import { IntentEngine } from "./intent/IntentEngine";
import { KeyboardPolicy } from "./intent/policies";
import type { Interaction } from "./intent/types";
import { moduleRegistry } from "./modules/registry";
import { NotesStore } from "./notes/NotesStore";
import { BLENDER_MCP_PORT, BlenderBridge } from "./scene/BlenderBridge";
import { MockSceneBridge } from "./scene/MockSceneBridge";
import { SceneController } from "./scene/SceneController";
import { routeCommand } from "./shell/commandRouter";
import { sound } from "./sound/SoundManager";
import { StimulusController } from "./stimulus/StimulusController";
import { Arming, RESUME_COOLDOWN_MS, isStimulusId, stimulusId } from "./stimulus/ssvep";
import { GazeSelection } from "./focus/selection";
import { cancelSelection, startSelection, useSelection } from "../stores/selectionStore";
import { receiveCalibration, receiveDecoderStatus, useSsvepCalibration } from "../stores/ssvepCalibrationStore";
import type { BrainSignal } from "./intent/types";
import { system } from "./system";
import { noteChosen } from "./suggest";
import { receiveEeg } from "./waves";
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
 * How much of the previous gaze point each new sample keeps. Normal is about
 * 150 ms of lag at camera rate, which takes out what shake the tracker's own
 * fixation filter leaves after a good calibration. A rough calibration
 * leaves more, and a user who finds the point jumpy can trade lag for calm:
 * steady is about 250 ms, steadier about 450 ms.
 */
const GAZE_SMOOTHING: Record<GazeSteadiness, number> = { normal: 0.8, steady: 0.88, steadier: 0.93 };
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
  // The first thing chosen ends the home screen's explanation of how to choose.
  onExecuted: (action) => {
    noteChosen(action.label);
    if (!useSettings.getState().introduced) useSettings.getState().set({ introduced: true });
  },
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
      ssvepThreshold: bci.threshold,
      requireGazeAgreement: bci.requireGaze,
      gazeEnabled: eyeTracking.enabled,
      gazeSmoothing: GAZE_SMOOTHING[eyeTracking.steadiness],
      gazeMinConfidence: GAZE_MIN_CONFIDENCE,
    };
  },
  getFocusedId: () => focusManager.focusedId,
  getGazeTargetId: () => useFocusStore.getState().gazeTargetId,
  targetExists: (id) => focusManager.has(id) && focusManager.get(id)?.scope === focusManager.scope,
  targetAt: (x, y) => focusManager.targetAt(x, y, gazeSnap()),
  setGaze: (point, targetId) => focusManager.setGaze(point, targetId),
  // A pointer standing in for the eyes is never off: only real trackers are corrected.
  adjust: (point) => {
    const { keyboard, eyeTracking } = useSettings.getState();
    return keyboard.learnAim && eyeTracking.source !== "pointer" ? aim.apply(point) : point;
  },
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

/**
 * What the assistants are run with. The model is never left to the agent's
 * own default: on a machine where that one is not set up, every task would
 * fail as "model not available".
 */
const agentPreferences = () => {
  const { agent } = useSettings.getState();
  return { ...agent, model: agent.model || DEFAULT_AGENT_MODEL };
};

/** Builds the agent the settings ask for. Each module gets its own instance. */
function createAgent(): CodingAgent {
  const { agent } = useSettings.getState();
  if (agent.backend === "mock") return new MockCodingAgent({ notes: { read: system.readNote, write: system.writeNote } });
  return new OpenCodeAgent({
    baseUrl: agent.serverUrl,
    projectsRoot: agent.projectsRoot,
    startServer: () =>
      system.startService("opencode", "opencode", ["serve", "--port", agentPort(agent.serverUrl), "--hostname", "127.0.0.1"]),
  });
}

const reportProblem = (title: string, detail?: string) => notify(title, detail, "warning");

/** The Code module's link to whichever coding agent is configured. */
export const agentController = new AgentController({
  createAgent,
  getView: () => useAgentStore.getState(),
  setView: (patch) => useAgentStore.setState(patch),
  getPreferences: agentPreferences,
  report: reportProblem,
});

/**
 * The 3D module's agent: the same kind of agent in its own session, given
 * the Blender MCP tools. It does the work in Blender; BrainOS tells it what
 * the user has selected.
 */
export const sceneAgentController = new AgentController({
  createAgent,
  getView: () => useSceneAgentStore.getState(),
  setView: (patch) => useSceneAgentStore.setState(patch),
  getPreferences: agentPreferences,
  report: reportProblem,
  workspace: (projectsRoot) => ({ name: "Blender", path: projectsRoot }),
  toolServers: [{ name: "blender", command: ["uvx", "blender-mcp"] }],
});

/** BrainOS's own view of the Blender scene: what is in it, and where on screen. */
export const sceneController = new SceneController({
  createBridge: () =>
    system.native
      ? new BlenderBridge(
          (payload, timeoutMs) => system.localRequest(BLENDER_MCP_PORT, payload, timeoutMs),
          (args) => system.launchApp("blender", args),
        )
      : new MockSceneBridge(),
  getView: () => useSceneStore.getState(),
  setView: (patch) => useSceneStore.setState(patch),
  report: reportProblem,
});

/** The notes on disk; the Notes module's only way to them. */
export const notesStore = new NotesStore(system, reportProblem);

/** Where the notes are on disk; known once the Notes agent has connected. */
let notesFolder = "";

/**
 * The Notes module's agent: the same kind of agent in its own session,
 * working in the notes folder. It edits board files; BrainOS reads them back.
 */
export const notesAgentController = new AgentController({
  createAgent,
  getView: () => useNotesAgentStore.getState(),
  setView: (patch) => useNotesAgentStore.setState(patch),
  getPreferences: agentPreferences,
  report: reportProblem,
  // A browser has no notes folder; there only the mock agent can reach the notes.
  workspace: (projectsRoot) => ({ name: "Notes", path: notesFolder || projectsRoot }),
});

/** Connects the Notes agent, once it is known which folder it works in. */
export async function connectNotesAgent(): Promise<void> {
  notesFolder = await system.notesDir();
  await notesAgentController.connect();
}

/**
 * Samples animation frames for a while and reports how smooth they were.
 * A diagnostic for the real window, where a test browser's numbers do not apply.
 */
function measurePerformance(durationMs: number): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const stamps: number[] = [];
    const started = performance.now();
    const tick = (now: number) => {
      stamps.push(now);
      if (now - started < durationMs) requestAnimationFrame(tick);
      else {
        const gaps = stamps.slice(1).map((stamp, index) => stamp - stamps[index]).sort((a, b) => a - b);
        const total = gaps.reduce((sum, gap) => sum + gap, 0);
        resolve({
          frames: gaps.length,
          fps: gaps.length ? Math.round((gaps.length * 1000) / total) : 0,
          medianFrameMs: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0),
          worstFrameMs: Math.round(gaps[gaps.length - 1] ?? 0),
          visible: document.visibilityState,
        });
      }
    };
    requestAnimationFrame(tick);
    // A hidden window gets no frames at all; still answer.
    setTimeout(() => resolve({ frames: stamps.length, fps: 0, visible: document.visibilityState, note: "no frames" }), durationMs + 2000);
  });
}

/** The tracker's latest raw reading, for diagnosing it from outside; null with no face in view. */
let latestGazeFeatures: unknown = null;
if (isTauri()) system.onGazeFeatures((features) => (latestGazeFeatures = features));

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

/** How long selecting waits for the eyes to settle on something, in ms. */
const SELECTION_TIMEOUT_MS = 15000;

/** Whether resting the eyes on this target, while selecting, selects it. */
function selectableByGaze(id: string | null): id is string {
  if (!id || isStimulusId(id)) return false;
  // The action row counts: selecting it lights the markers for its actions.
  if (isSlotId(id)) return true;
  return !focusManager.get(id)?.actions.includes(CONTROL_ACTION);
}

/** A detection that only names a frequency is about whatever flickers at it right now. */
function resolveSsvep(signal: BrainSignal): BrainSignal {
  if (signal.kind !== "ssvep" || signal.target || signal.frequency === undefined) return signal;
  const target = stimulus.targetAt(signal.frequency);
  return target ? { ...signal, target } : signal;
}

export const externalAdapter = new ExternalCommandAdapter({
  transport: isTauri()
    ? new TauriSocketTransport()
    : new RelaySocketTransport(`ws://127.0.0.1:${DEFAULT_SOCKET_PORT}`),
  onSignal: (signal) => intentEngine.signal(resolveSsvep(signal)),
  onCalibration: receiveCalibration,
  onEeg: receiveEeg,
  onDecoderStatus: receiveDecoderStatus,
  measurePerformance,
  // Simulated hardware: resolve a target to coordinates, then feed ordinary
  // gaze samples through the Intent Engine like a real tracker would.
  // Looking only selects while selecting is switched on, so the aid does that too.
  onSimulateGaze: (targetId) => {
    if (selectableByGaze(targetId)) startSelection();
    void import("./demo/demoDirector").then((demo) => demo.gazeAtTarget(targetId, 500));
  },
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
      // What is flickering, for a decoder that connects mid-flicker.
      stimulus: stimulus.status(),
      // The eye tracker's own account of itself: state, camera, frame rate.
      gaze: { ...useTelemetry.getState().gaze, features: latestGazeFeatures },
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
 * it. `SELECT` acts on the focused target; an `ACTIVATE` counts only when an
 * SSVEP detection caused it, since a number key says nothing about the eyes.
 * An SSVEP comes from staring at the action's marker, not at its entry in
 * the row, so the marker is where the eyes were, and for long enough to
 * weigh more than a selection does.
 */
function confirmLook(event: CommandEvent): void {
  if (!nativeGaze) return;
  const { command, source } = event;
  if (command.type === "ACTIVATE" && source === "ssvep") {
    // Seconds of staring at the marker, anywhere along it: worth more than
    // a click, and it says "on the marker", not "at its centre".
    const marker = focusManager.getRect(stimulusId(slotPosition(command.target) ?? 0));
    if (marker) {
      nativeGaze.confirmStare({
        left: marker.left / window.innerWidth,
        top: marker.top / window.innerHeight,
        width: marker.width / window.innerWidth,
        height: marker.height / window.innerHeight,
      });
    }
    return;
  }
  const id = command.type === "SELECT" ? focusManager.focusedId : null;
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

  // The keyboard adapter always runs, to hear F8; it gates itself. The mouse runs in debug mode only.
  inputEngine.setEnabled("keyboard", true);
  inputEngine.setEnabled("mouse", useShell.getState().debug);
  inputEngine.setEnabled("external", settings.inputs.external);

  sound.configure(settings.sound);
  stimulus.configure(settings.stimulus);

  window.removeEventListener("pointermove", followPointer);
  if (settings.eyeTracking.enabled && settings.eyeTracking.followPointer) {
    window.addEventListener("pointermove", followPointer);
  }
  nativeGaze?.sync(settings.eyeTracking);
  syncDecoder();
  if (!settings.eyeTracking.enabled) intentEngine.clearGaze();
}

/** How long the decoder gets to fail at once (no Python, a missing package) before it counts as started. */
const DECODER_STARTUP_MS = 2500;
/** The decoder as last asked for: off, or the window it was started with. */
let decoderRunning: number | null = null;

/** Starts, restarts or stops BrainOS's own decoder to match the settings. */
function syncDecoder(): void {
  if (!system.native) return;
  const { decoder, decoderWindow } = useSettings.getState().bci;
  const wanted = decoder ? decoderWindow : null;
  if (wanted === decoderRunning) return;
  decoderRunning = wanted;
  if (wanted === null) {
    void system.decoderStop();
    return;
  }
  const failed = (reason: string) => {
    // Only if this is still the start being waited on.
    if (decoderRunning !== wanted) return;
    decoderRunning = null;
    useSettings.getState().patch("bci", { decoder: false });
    notify("The decoder did not start", reason, "warning");
  };
  void system.decoderStart(wanted).then((error) => {
    if (error) return failed(error);
    setTimeout(() => {
      if (decoderRunning !== wanted) return;
      void system.decoderStatus().then((stopped) => stopped && failed(stopped));
    }, DECODER_STARTUP_MS);
  });
}

let started = false;

/** Starts BrainOS. Safe to call more than once. */
export function startBrainOS(): void {
  if (started) return;
  started = true;

  inputEngine.attach(
    new KeyboardAdapter({
      // Calibrating is the one thing the eyes cannot do for themselves yet:
      // each dot is confirmed with a key, and the result screens are left with one.
      allowed: () =>
        useShell.getState().debug || useShell.getState().calibrating || useSsvepCalibration.getState().open,
      isTextEntryActive: () => focusManager.focusedAcceptsText(),
    }),
    false,
  );
  inputEngine.attach(new MouseAdapter({ onHover: (id) => focusManager.setHovered(id) }), false);
  inputEngine.attach(externalAdapter, false);

  // A pointer moving over targets focuses them. That stands in for the eyes
  // wandering, and must select no more than the eyes do.
  let focusMovedByPointer = false;
  inputEngine.subscribe((event) => {
    useTelemetry.getState().recordCommand(event);
    // Before routing: activating a target can replace the screen it is on.
    confirmLook(event);
    focusMovedByPointer = event.source === "mouse" && event.command.type === "FOCUS";
    routeCommand(event);
    focusMovedByPointer = false;
  });

  intentEngine.subscribe((record) => {
    useTelemetry.getState().recordIntent(record);
    const target = record.signal.kind === "ssvep" ? record.signal.target : undefined;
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
    // A decoder can weigh an SSVEP against where BrainOS sees the eyes. A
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

  // The markers flicker only once the eyes have selected something on purpose.
  const arming = new Arming();
  /** The options on offer, as far as choosing among them goes. */
  const optionsOf = () => {
    const { context, page, confirming } = contextEngine.getState();
    return `${context?.id ?? ""}|${page}|${confirming}`;
  };
  /** The options that were on offer when the markers were last armed. */
  let armedOptions = "";
  /** A choice just made by SSVEP, until it is known whether it opened more options. */
  let followUp: { entityId: string | null; options: string; until: number } | null = null;
  /** How long after a choice new options still count as opened by it. */
  const FOLLOW_UP_MS = 3000;
  const selection = new GazeSelection({ dwellMs: useSettings.getState().view.dwellMs, timeoutMs: SELECTION_TIMEOUT_MS });
  let selectionTimer: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | null = null;
  /**
   * Some things are selected for one reason only, so they are simply done,
   * with no actions to offer and nothing to flicker: a text field is selected
   * to write in it, which opens its keyboard, and on the home screen a tile
   * is selected to open its app.
   */
  const direct = (id: string | null): boolean => {
    if (!id || isSlotId(id)) return false;
    const field = focusManager.get(id)?.actions.includes("text") ?? false;
    return field || useShell.getState().activeModuleId === null;
  };
  const updateSelection = () => {
    const focus = useFocusStore.getState();
    const attention = focus.gazeTargetId ?? focus.hoveredId;
    const now = Date.now();
    const { dwellMs, stareSelectMs } = useSettings.getState().view;
    // Two ways to select with the eyes. Start selection switches selecting
    // on, and then a short rest on something selects it. Without it, a long
    // stare does: eyes pass over things all the time, but they do not stay
    // on one for seconds unless it is meant.
    const switchedOn = useSelection.getState().active;
    const wait = switchedOn ? dwellMs : stareSelectMs;
    selection.configure({ dwellMs: wait, timeoutMs: switchedOn ? SELECTION_TIMEOUT_MS : Infinity });
    // A stare selects things, not the action row, and not what is selected
    // already: its actions are on offer, and reading them is not asking again.
    // What is simply done when selected (see `direct`) has no such state to repeat.
    const staring =
      !isSlotId(attention) && (attention !== contextEngine.getState().entityId || direct(attention));
    const eligible = selectableByGaze(attention) && (switchedOn || staring);
    const step = selection.update(switchedOn || stareSelectMs > 0, eligible ? attention : null, now);

    // Show the wait on the thing itself, so the user sees it coming.
    const element = step.candidate ? (focusManager.get(step.candidate)?.element ?? null) : null;
    if (element !== marked) {
      marked?.removeAttribute("data-select-candidate");
      element?.style.setProperty("--select-dwell", `${wait}ms`);
      element?.setAttribute("data-select-candidate", "true");
      marked = element;
    }
    document.documentElement.toggleAttribute("data-selecting", useSelection.getState().active);

    if (step.selected) {
      const picked = step.selected;
      cancelSelection();
      if (direct(picked)) {
        inputEngine.dispatch({ type: "FOCUS", target: picked }, "gaze");
        inputEngine.dispatch({ type: "SELECT" }, "gaze");
        sound.play("select");
      } else {
        // The row stands for the actions as they are; anything else becomes the entity.
        if (!isSlotId(picked)) contextEngine.setEntity(picked);
        // Resting the eyes on something until it is selected is a look at it:
        // a free calibration point, as long as it was the eyes and not a pointer.
        const rect = focus.gazeTargetId === picked ? focusManager.getRect(picked) : null;
        if (rect) {
          nativeGaze?.confirmLook({
            x: (rect.left + rect.width / 2) / window.innerWidth,
            y: (rect.top + rect.height / 2) / window.innerHeight,
          });
        }
        // The flashing is announced, and waits, before anything flickers.
        const { bci, stimulus: flicker } = useSettings.getState();
        arming.select(contextEngine.getState().entityId, now, bci.flashWaitMs);
        armedOptions = optionsOf();
        followUp = null;
        if (flicker.enabled) document.documentElement.style.setProperty("--read-ms", `${bci.flashWaitMs}ms`);
        sound.play("select");
        updateArming();
      }
    } else if (step.expired) {
      cancelSelection();
    } else if (useSelection.getState().candidate !== step.candidate) {
      useSelection.setState({ candidate: step.candidate });
    }

    clearTimeout(selectionTimer);
    const next = selection.nextCheck();
    if (next !== null && Number.isFinite(next)) {
      selectionTimer = setTimeout(updateSelection, Math.max(0, next - Date.now()) + 10);
    }
  };
  useFocusStore.subscribe(updateSelection);
  useSelection.subscribe(updateSelection);

  let armTimer: ReturnType<typeof setTimeout> | undefined;
  const updateArming = () => {
    const now = Date.now();
    stimulus.setArmed(arming.update({ entityId: contextEngine.getState().entityId, now }));
    // Shown on the row as a bar that runs out when the flicker starts.
    const flickers = useSettings.getState().stimulus.enabled;
    document.documentElement.toggleAttribute("data-reading", arming.reading(now) && flickers);
    // Said in the island too, but only after a selection: further options just rest.
    // And only when there is something to choose: nothing flickers for a thing with no actions.
    const soon = arming.announcing(now) && flickers && contextEngine.getState().slots.some((slot) => slot.action);
    if (useSelection.getState().flashSoon !== soon) useSelection.setState({ flashSoon: soon });
    clearTimeout(armTimer);
    const starts = arming.startsAfter(now);
    if (starts !== null) armTimer = setTimeout(updateArming, starts - now + 10);
  };
  // A choice that opens more options for the same selection (More, a
  // confirmation, a menu) flickers again after a rest, with nothing to
  // announce: the user is already choosing.
  const resumeForFurtherOptions = () => {
    if (!followUp) return;
    const state = contextEngine.getState();
    const now = Date.now();
    if (now > followUp.until || state.entityId !== followUp.entityId) {
      followUp = null;
      return;
    }
    // Still running, nothing on offer, or the same options as were chosen from.
    if (state.runningActionId || !state.context || optionsOf() === followUp.options) return;
    followUp = null;
    arming.resume(state.entityId, now, RESUME_COOLDOWN_MS);
    armedOptions = optionsOf();
    document.documentElement.style.setProperty("--read-ms", `${RESUME_COOLDOWN_MS}ms`);
  };
  contextEngine.subscribe(() => {
    resumeForFurtherOptions();
    updateArming();
  });
  intentEngine.subscribe((record) => {
    if (record.signal.kind !== "ssvep" || !record.decision.accepted) return;
    followUp = { entityId: contextEngine.getState().entityId, options: armedOptions, until: Date.now() + FOLLOW_UP_MS };
    arming.cancel();
    // The options may already have changed by the time the choice is reported.
    resumeForFurtherOptions();
    updateArming();
  });

  useFocusStore.subscribe((state, previous) => {
    if (state.focusedId !== previous.focusedId) externalAdapter.publish({ event: "focus", target: state.focusedId });

    // Focus moved by a key, a controller or a command nominates the entity
    // that actions apply to. The eyes (and a pointer standing in for them)
    // do not: they select only through the selection mode.
    if (state.scope !== previous.scope) {
      contextEngine.setScope(state.scope, useShell.getState().activeModuleId);
      cancelSelection();
      arming.cancel();
      updateArming();
    }
    // A control (scroll, zoom, the status island) is like an action slot:
    // attention on it must not change what the actions apply to.
    const nominee = (id: string | null) => (id && focusManager.get(id)?.actions.includes(CONTROL_ACTION) ? null : id);
    if (state.focusedId !== previous.focusedId && !focusMovedByPointer) {
      contextEngine.considerEntity(nominee(state.focusedId));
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
    if (!changed) return;
    if (useAgentStore.getState().availability !== null) void agentController.connect();
    if (useSceneAgentStore.getState().availability !== null) void sceneAgentController.connect();
    if (useNotesAgentStore.getState().availability !== null) void connectNotesAgent();
  });
  // The aim was learned for one tracker and one calibration.
  useSettings.subscribe((state, previous) => {
    if (state.eyeTracking.source !== previous.eyeTracking.source) aim.reset();
  });
  useTelemetry.subscribe((state, previous) => {
    if (state.gaze.accuracy !== previous.gaze.accuracy) aim.reset();
  });
  useShell.subscribe((state, previous) => {
    if (state.activeModuleId !== previous.activeModuleId) {
      externalAdapter.publish({ event: "module", active: state.activeModuleId });
    }
    // Debug mode is what lets the mouse in (and, inside its adapter, the keyboard).
    if (state.debug !== previous.debug) {
      inputEngine.setEnabled("mouse", state.debug);
      document.documentElement.toggleAttribute("data-debug", state.debug);
    }
  });

  if (!system.native) void system.gazeStatus().then((gaze) => useTelemetry.setState({ gaze }));

  useSettings.subscribe(applySettings);
  applySettings();

  void system.isFullscreen().then((fullscreen) => useShell.setState({ fullscreen }));

  // The desktop app starts with its eye tracker and decoder on, and calibrates both.
  if (system.native) {
    void bootCalibration((frequencies) => externalAdapter.publish({ event: "calibration", state: "query", frequencies }));
  }
  document.addEventListener("fullscreenchange", () => {
    if (!system.native) useShell.setState({ fullscreen: Boolean(document.fullscreenElement) });
  });
}
