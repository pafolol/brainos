import { Bot, Brain, Cable, Eye, LayoutGrid, Palette, Search, Sparkles, Volume2, Wrench } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ChoiceRow, FocusButton, SectionTitle, StepperRow, TextTarget, ToggleRow } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { describeGaze } from "../../core/gaze/status";
import type { GazeSource } from "../../core/gaze/types";
import { useFocusStore } from "../../core/focus/focusStore";
import { inputEngine } from "../../core/input/InputEngine";
import { useModules } from "../../core/modules/registry";
import { refreshSuggestionKey } from "../../core/suggest";
import { COMPASS, MAX_FREQUENCY, MIN_FREQUENCY, frequencyProblems } from "../../core/stimulus/ssvep";
import { system, type GazeCamera, type SystemInfo } from "../../core/system";
import { useSuggestions } from "../../hooks/useSuggestions";
import { useAgentStore } from "../../stores/agentStore";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  useSettings,
  type AgentBackend,
  type AnimationLevel,
  type GazeSteadiness,
  type ThemeName,
} from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { signalNow, useSsvepCalibration, type CalibrationOutcome } from "../../stores/ssvepCalibrationStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { GazeLiveView } from "./GazeLiveView";
import { SECTION_LIST, sectionsMatching, type SectionId } from "./sections";
import { settingsMoves, settingsSituation } from "./situation";

const ICONS: Record<SectionId, ReactNode> = {
  appearance: <Palette />,
  home: <LayoutGrid />,
  sound: <Volume2 />,
  input: <Cable />,
  bci: <Brain />,
  eye: <Eye />,
  agent: <Bot />,
  developer: <Wrench />,
};

const SECTIONS = SECTION_LIST.map((section) => ({ id: section.id, label: section.label, icon: ICONS[section.id] }));

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const percent = (value: number) => `${Math.round(value * 100)}%`;

const TAB_PREFIX = "settings.tab.";

/**
 * Moving between tabs opens them straight away: one fewer selection per
 * visit. Arriving from the settings on the right always lands on the open
 * section's tab, so stepping left never switches section by accident.
 */
function useTabFocus(section: SectionId, setSection: (id: SectionId) => void) {
  useEffect(
    () =>
      useFocusStore.subscribe((state, previous) => {
        const id = state.focusedId;
        if (id === previous.focusedId || !id?.startsWith(TAB_PREFIX)) return;
        const tab = id.slice(TAB_PREFIX.length) as SectionId;
        if (tab === section) return;
        if (previous.focusedId?.startsWith(TAB_PREFIX)) setSection(tab);
        else focusManager.focus(`${TAB_PREFIX}${section}`);
      }),
    [section, setSection],
  );
}

function SectionTab({
  id,
  label,
  icon,
  active,
  onOpen,
  priority,
}: {
  id: SectionId;
  label: string;
  icon: ReactNode;
  active: boolean;
  onOpen: () => void;
  priority: number;
}) {
  return (
    <Focusable id={`${TAB_PREFIX}${id}`} priority={priority} active={active} onSelect={onOpen} className="fx-ring row">
      <span className="[&>svg]:size-[1.3rem]">{icon}</span>
      <span className="text-[1.1rem] font-semibold">{label}</span>
    </Focusable>
  );
}

function Appearance() {
  const theme = useSettings((s) => s.theme);
  const animations = useSettings((s) => s.animations);
  const fullscreen = useShell((s) => s.fullscreen);
  const { set } = useSettings.getState();
  return (
    <>
      <ChoiceRow<ThemeName>
        id="settings.theme"
        label="Accent colour"
        description="Colour of the current choice, the caret and progress"
        value={theme}
        options={[
          { value: "ion", label: "Blue" },
          { value: "aurora", label: "Teal" },
          { value: "ember", label: "Orange" },
        ]}
        onChange={(value) => set({ theme: value })}
      />
      <ChoiceRow<AnimationLevel>
        id="settings.animations"
        label="Animations"
        description="Reduced keeps state changes and drops the travel"
        value={animations}
        options={[
          { value: "full", label: "Full" },
          { value: "reduced", label: "Reduced" },
        ]}
        onChange={(value) => set({ animations: value })}
      />
      <ToggleRow
        id="settings.fullscreen"
        label="Fullscreen"
        description="Borderless, covering the desktop. F11 toggles it from anywhere."
        value={fullscreen}
        onChange={() => inputEngine.dispatch({ type: "SYSTEM", action: "toggle-fullscreen" }, "system")}
      />
    </>
  );
}

function Sound() {
  const sound = useSettings((s) => s.sound);
  const { patch } = useSettings.getState();
  return (
    <>
      <ToggleRow
        id="settings.mute"
        label="Mute"
        description="Silence navigation and notification sounds"
        value={sound.muted}
        onChange={(muted) => patch("sound", { muted })}
      />
      <StepperRow
        id="settings.volume"
        label="Volume"
        value={percent(sound.volume)}
        onDecrease={() => patch("sound", { volume: clamp(sound.volume - 0.1, 0, 1) })}
        onIncrease={() => patch("sound", { volume: clamp(sound.volume + 0.1, 0, 1) })}
      />
    </>
  );
}

function Input() {
  const inputs = useSettings((s) => s.inputs);
  const socket = useTelemetry((s) => s.socket);
  const { patch } = useSettings.getState();
  return (
    <>
      <p className="px-4 pb-2 text-[0.98rem] leading-relaxed text-muted">
        BrainOS is driven by the eyes and the decoder. The keyboard and the mouse work only in debug mode: press F8 to
        start or stop it.
      </p>
      <ToggleRow
        id="settings.input.external"
        label="External commands"
        description={
          socket.endpoint
            ? `${socket.state === "connected" ? `${socket.clients} connected` : socket.state} at ${socket.endpoint}`
            : "Accept commands from other programs on this computer"
        }
        value={inputs.external}
        onChange={(external) => patch("inputs", { external })}
      />
    </>
  );
}

const COMPASS_NAME = { N: "Top", W: "Left", S: "Bottom", E: "Right" } as const;

/** What the calibration row says: how the last run went, or what a run is. */
function describeSsvepCalibration(outcomes: CalibrationOutcome[], decoders: number): string {
  if (outcomes.length) return outcomes.map((outcome) => `${outcome.label}: ${outcome.result.message}`).join(" · ");
  if (decoders === 0) return "Switch the decoder on first";
  return "Look at each flickering key in turn, for every frequency BrainOS uses. About four minutes.";
}

function Bci() {
  const bci = useSettings((s) => s.bci);
  const outcomes = useSsvepCalibration((s) => s.outcomes);
  const decoders = useTelemetry((s) => s.socket.clients);
  // Reported about once a second, so this row follows the headset as it comes and goes.
  const signal = useSsvepCalibration((s) => s.signal);
  const arriving = signalNow(signal);
  const stimulus = useSettings((s) => s.stimulus);
  const { patch } = useSettings.getState();
  const problems = frequencyProblems(stimulus.frequencies);
  const setFrequency = (index: number, delta: number) =>
    patch("stimulus", {
      frequencies: stimulus.frequencies.map((value, at) =>
        at === index ? clamp(value + delta, MIN_FREQUENCY, MAX_FREQUENCY) : value,
      ),
    });
  return (
    <>
      <ToggleRow
        id="settings.bci.enabled"
        label="BCI input"
        description="Let SSVEP detections choose actions"
        value={bci.enabled}
        onChange={(enabled) => patch("bci", { enabled })}
      />
      <ToggleRow
        id="settings.bci.decoder"
        label="SSVEP decoder"
        description={
          !system.native
            ? "Runs with the desktop app. Here, start it yourself: python tools/eeg/ssvep_decoder.py"
            : bci.decoder
              ? decoders > 0
                ? arriving === false
                  ? "Running, but no signal from the headset: check it is on and streaming"
                  : arriving
                    ? `Running: receiving the headset's signal, ${signal?.samplesPerSecond ?? 0} samples a second`
                    : "Running: reading the headset's stream and watching what flickers"
                : "Starting…"
              : "Reads the headset's stream and detects what you look at. Needs Python with websockets, numpy and scipy."
        }
        value={bci.decoder}
        onChange={(decoder) => patch("bci", { decoder })}
      />
      {bci.decoder && (
        <StepperRow
          id="settings.bci.window"
          label="Signal judged per look"
          description="Longer is surer and slower. Calibrate again after changing it."
          value={`${bci.decoderWindow.toFixed(1)} s`}
          onDecrease={() => patch("bci", { decoderWindow: clamp(bci.decoderWindow - 0.5, 1, 8) })}
          onIncrease={() => patch("bci", { decoderWindow: clamp(bci.decoderWindow + 0.5, 1, 8) })}
        />
      )}
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">SSVEP calibration</span>
          <span className="block text-[0.92rem] text-muted">{describeSsvepCalibration(outcomes, decoders)}</span>
        </span>
        <FocusButton
          id="settings.bci.calibrate"
          label="Calibrate"
          disabled={!bci.enabled}
          onSelect={() => useSsvepCalibration.setState({ open: true })}
          className="!min-h-[2.8rem]"
        />
      </div>
      <StepperRow
        id="settings.bci.threshold"
        label="Confidence needed"
        description="Weaker detections are ignored"
        value={percent(bci.threshold)}
        onDecrease={() => patch("bci", { threshold: clamp(bci.threshold - 0.05, 0.1, 0.99) })}
        onIncrease={() => patch("bci", { threshold: clamp(bci.threshold + 0.05, 0.1, 0.99) })}
      />
      <ToggleRow
        id="settings.bci.gaze"
        label="Require gaze agreement"
        description="Applies to detections on things other than the four actions"
        value={bci.requireGaze}
        onChange={(requireGaze) => patch("bci", { requireGaze })}
      />
      <StepperRow
        id="settings.bci.read"
        label="Wait before flashing"
        description="After you select something, a message says the flashing is starting and the options wait this long before they flicker"
        value={`${(bci.flashWaitMs / 1000).toFixed(1)} s`}
        onDecrease={() => patch("bci", { flashWaitMs: clamp(bci.flashWaitMs - 500, 0, 10000) })}
        onIncrease={() => patch("bci", { flashWaitMs: clamp(bci.flashWaitMs + 500, 0, 10000) })}
      />
      <ToggleRow
        id="settings.stimulus.enabled"
        label="Flicker the actions"
        description="Each of the four actions flickers at its own rate. Not for anyone sensitive to flashing light."
        value={stimulus.enabled}
        onChange={(enabled) => patch("stimulus", { enabled })}
      />
      {COMPASS.map((point, index) => (
        <StepperRow
          key={point}
          id={`settings.stimulus.frequency.${point}`}
          label={`${COMPASS_NAME[point]} action`}
          description={index === 0 && problems.length ? problems.join(". ") : undefined}
          value={`${stimulus.frequencies[index]} Hz`}
          onDecrease={() => setFrequency(index, -0.5)}
          onIncrease={() => setFrequency(index, 0.5)}
        />
      ))}
      <StepperRow
        id="settings.stimulus.depth"
        label="Flicker strength"
        description="Stronger is easier to detect and harder on the eyes"
        value={percent(stimulus.depth)}
        onDecrease={() => patch("stimulus", { depth: clamp(stimulus.depth - 0.05, 0.2, 1) })}
        onIncrease={() => patch("stimulus", { depth: clamp(stimulus.depth + 0.05, 0.2, 1) })}
      />
    </>
  );
}

/** The camera rows: which one, and what the tracker is doing with it. */
function WebcamRows({ camera }: { camera: string }) {
  const status = useTelemetry((s) => s.gaze);
  const [cameras, setCameras] = useState<GazeCamera[]>([]);
  const { patch } = useSettings.getState();

  useEffect(() => {
    void system.gazeListCameras().then(setCameras);
  }, []);

  const running = status.state === "tracking" || status.state === "no-face" || status.state === "uncalibrated";
  // An empty setting means "the first camera".
  const index = Math.max(0, cameras.findIndex((c) => c.id === camera));
  const step = (by: number) => {
    if (cameras.length === 0) return;
    patch("eyeTracking", { camera: cameras[(index + by + cameras.length) % cameras.length].id });
  };

  return (
    <>
      <StepperRow
        id="settings.eye.camera"
        label="Camera"
        description="Recalibrate after changing it"
        value={cameras[index]?.name ?? "none"}
        onDecrease={() => step(-1)}
        onIncrease={() => step(1)}
      />
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">Calibration</span>
          <span className="block text-[0.92rem] text-muted">{describeGaze(status).detail}</span>
        </span>
        <FocusButton
          id="settings.eye.calibrate"
          label="Calibrate"
          disabled={!running}
          onSelect={() => useShell.setState({ calibrating: true })}
          className="!min-h-[2.8rem]"
        />
      </div>
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">Re-centre</span>
          <span className="block text-[0.92rem] text-muted">
            Look at one dot to line the gaze point up again. Nothing to press.
          </span>
        </span>
        <FocusButton
          id="settings.eye.recentre"
          label="Re-centre"
          disabled={status.state !== "tracking"}
          onSelect={() => useShell.setState({ recentring: true })}
          className="!min-h-[2.8rem]"
        />
      </div>
      {running && <GazeLiveView />}
    </>
  );
}

function EyeTracking() {
  const eye = useSettings((s) => s.eyeTracking);
  const view = useSettings((s) => s.view);
  const { patch } = useSettings.getState();
  return (
    <>
      <ToggleRow
        id="settings.eye.enabled"
        label="Eye tracking"
        description="Use gaze to know where you are looking. Looking never selects."
        value={eye.enabled}
        onChange={(enabled) => patch("eyeTracking", { enabled })}
      />
      <ChoiceRow<GazeSource>
        id="settings.eye.source"
        label="Source"
        description="A webcam, a tracker in another program, or the pointer as a simulator"
        value={eye.source}
        options={[
          { value: "webcam", label: "Webcam" },
          { value: "external", label: "External" },
          { value: "pointer", label: "Pointer" },
        ]}
        onChange={(source) => patch("eyeTracking", { source })}
      />
      {eye.source === "webcam" && <WebcamRows camera={eye.camera} />}
      <ToggleRow
        id="settings.eye.point"
        label="Show gaze point"
        description="Draw a marker where BrainOS thinks you are looking"
        value={eye.showPoint}
        onChange={(showPoint) => patch("eyeTracking", { showPoint })}
      />
      <ChoiceRow<GazeSteadiness>
        id="settings.eye.steadiness"
        label="Pointer steadiness"
        description="Steadier shakes less but follows your eyes a little later"
        value={eye.steadiness}
        options={[
          { value: "normal", label: "Normal" },
          { value: "steady", label: "Steady" },
          { value: "steadier", label: "Steadier" },
        ]}
        onChange={(steadiness) => patch("eyeTracking", { steadiness })}
      />
      <div className="mt-5 px-4 text-[1.02rem] font-semibold text-muted">Looking to select and scroll</div>
      <StepperRow
        id="settings.view.select-start"
        label="Stare at Start selection for"
        description="How long you must look at Start selection before selecting switches on"
        value={`${(view.selectStartMs / 1000).toFixed(1)} s`}
        onDecrease={() => patch("view", { selectStartMs: clamp(view.selectStartMs - 250, 500, 6000) })}
        onIncrease={() => patch("view", { selectStartMs: clamp(view.selectStartMs + 250, 500, 6000) })}
      />
      <StepperRow
        id="settings.view.stare-select"
        label="Select by staring"
        description="Look at one thing this long and it is selected, without Start selection first. Off leaves Start selection as the only way."
        value={view.stareSelectMs > 0 ? `${(view.stareSelectMs / 1000).toFixed(1)} s` : "Off"}
        onDecrease={() => patch("view", { stareSelectMs: clamp(view.stareSelectMs - 500, 0, 15000) })}
        onIncrease={() => patch("view", { stareSelectMs: clamp(view.stareSelectMs + 500, 0, 15000) })}
      />
      <StepperRow
        id="settings.view.dwell"
        label="Wait before something is selected or starts"
        description="How long you must look at a thing to select it, or at scroll or zoom before it moves. Longer is safer."
        value={`${(view.dwellMs / 1000).toFixed(1)} s`}
        onDecrease={() => patch("view", { dwellMs: clamp(view.dwellMs - 100, 300, 3000) })}
        onIncrease={() => patch("view", { dwellMs: clamp(view.dwellMs + 100, 300, 3000) })}
      />
      <StepperRow
        id="settings.view.tolerance"
        label="Keep going when you glance away"
        description="A running control carries on this long with your eyes elsewhere, then stops. 0 stops at once."
        value={`${(view.toleranceMs / 1000).toFixed(1)} s`}
        onDecrease={() => patch("view", { toleranceMs: clamp(view.toleranceMs - 100, 0, 3000) })}
        onIncrease={() => patch("view", { toleranceMs: clamp(view.toleranceMs + 100, 0, 3000) })}
      />
      <StepperRow
        id="settings.view.zoom"
        label="Zoom a page opens at"
        description="Smaller shows more of the page at once"
        value={percent(view.defaultZoom)}
        onDecrease={() => patch("view", { defaultZoom: clamp(Math.round((view.defaultZoom - 0.1) * 10) / 10, MIN_ZOOM, MAX_ZOOM) })}
        onIncrease={() => patch("view", { defaultZoom: clamp(Math.round((view.defaultZoom + 0.1) * 10) / 10, MIN_ZOOM, MAX_ZOOM) })}
      />
      <StepperRow
        id="settings.view.speed"
        label="Scroll speed"
        description="How fast the page moves while you keep looking"
        value={`${view.scrollSpeed} px/s`}
        onDecrease={() => patch("view", { scrollSpeed: clamp(view.scrollSpeed - 100, 100, 5000) })}
        onIncrease={() => patch("view", { scrollSpeed: clamp(view.scrollSpeed + 100, 100, 5000) })}
      />
      <StepperRow
        id="settings.view.step"
        label="Scroll step"
        description="How far one press moves (click or Enter on the control)"
        value={`${view.scrollStep} px`}
        onDecrease={() => patch("view", { scrollStep: clamp(view.scrollStep - 50, 50, 2000) })}
        onIncrease={() => patch("view", { scrollStep: clamp(view.scrollStep + 50, 50, 2000) })}
      />
    </>
  );
}

function Agent() {
  const agent = useSettings((s) => s.agent);
  const availability = useAgentStore((s) => s.availability);
  const root = useAgentStore((s) => s.projectsRoot);
  const { patch } = useSettings.getState();
  return (
    <>
      <ChoiceRow<AgentBackend>
        id="settings.agent.backend"
        label="Agent"
        description={availability ? availability.detail : "Connects when you open Code"}
        value={agent.backend}
        options={[
          { value: "opencode", label: "OpenCode" },
          { value: "mock", label: "Mock" },
        ]}
        onChange={(backend) => patch("agent", { backend })}
      />
      <ToggleRow
        id="settings.agent.ask"
        label="Ask before running commands"
        description="The agent waits for Allow or Reject before each shell command. Applies to new sessions."
        value={agent.askBeforeCommands}
        onChange={(askBeforeCommands) => patch("agent", { askBeforeCommands })}
      />
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">Model</span>
          <span className="block text-[0.92rem] text-muted">Chosen in Code, with the Model button</span>
        </span>
        <span className="font-mono text-[0.98rem] text-text">{agent.model || "agent default"}</span>
      </div>
      <div className="row !items-start justify-between gap-6 !py-3">
        <span className="flex-none">
          <span className="block text-[1.1rem] font-semibold text-text">Projects folder</span>
          <span className="block text-[0.92rem] text-muted">Each sub-folder is a project. Empty uses {root || "~/BrainOS/projects"}.</span>
        </span>
        <TextTarget
          id="settings.agent.root"
          value={agent.projectsRoot}
          onChange={(next) => patch("agent", { projectsRoot: typeof next === "function" ? next(useSettings.getState().agent.projectsRoot) : next })}
          label="Projects folder"
          placeholder="default"
          mono
          className="w-[26rem]"
        />
      </div>
      <Suggestions />
    </>
  );
}

/** How far one press of the stepper moves the daily allowance. */
const CAP_STEP = 250;

function Suggestions() {
  const suggestions = useSettings((s) => s.suggestions);
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { patch } = useSettings.getState();

  useEffect(() => {
    void refreshSuggestionKey().then(setSaved);
  }, []);

  const save = async () => {
    const failure = await system.suggestKeySet(key);
    setError(failure);
    if (failure) return;
    setKey("");
    setSaved(await refreshSuggestionKey());
    patch("suggestions", { enabled: true });
  };
  const remove = async () => {
    await system.suggestKeyClear();
    setSaved(await refreshSuggestionKey());
    patch("suggestions", { enabled: false });
  };

  return (
    <>
      <SectionTitle>Suggestions</SectionTitle>
      <div className="row !items-start justify-between gap-6 !py-3">
        <span className="flex-none">
          <span className="block text-[1.1rem] font-semibold text-text">OpenAI key</span>
          <span className="block text-[0.92rem] text-muted">
            {error ?? (saved ? "Saved in this computer's keychain" : "Kept in this computer's keychain, never in BrainOS")}
          </span>
        </span>
        <span className="flex items-center gap-3">
          <TextTarget
            id="settings.suggest.key"
            value={key}
            onChange={setKey}
            onSubmit={() => void save()}
            submitLabel="Save"
            label="OpenAI key"
            placeholder={saved ? "replace the saved key" : "sk-…"}
            mono
            className="w-[20rem]"
          />
          <FocusButton id="settings.suggest.save" label="Save" disabled={!key.trim()} onSelect={() => void save()} className="!min-h-[2.8rem]" />
          <FocusButton id="settings.suggest.remove" label="Remove" disabled={!saved} onSelect={() => void remove()} className="!min-h-[2.8rem]" />
        </span>
      </div>
      <ToggleRow
        id="settings.suggest.enabled"
        label="Suggest what to do next"
        description="Sends a short description of what is on screen (file names, addresses, the page or scene) to OpenAI."
        value={suggestions.enabled && saved}
        onChange={(enabled) => patch("suggestions", { enabled })}
      />
      <StepperRow
        id="settings.suggest.cap"
        label="Requests per day"
        description="Suggestions stop for the day once this many have been asked for"
        value={String(suggestions.dailyCap)}
        onDecrease={() => patch("suggestions", { dailyCap: Math.max(CAP_STEP, suggestions.dailyCap - CAP_STEP) })}
        onIncrease={() => patch("suggestions", { dailyCap: suggestions.dailyCap + CAP_STEP })}
      />
    </>
  );
}

function Developer() {
  const developerMode = useSettings((s) => s.developerMode);
  const demoConsole = useShell((s) => s.demoConsoleOpen);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const { set, reset } = useSettings.getState();

  useEffect(() => {
    void system.getSystemInfo().then(setInfo);
  }, []);

  return (
    <>
      <ToggleRow
        id="settings.dev.overlay"
        label="Developer overlay"
        description="Live pipeline readout and gaze indicator. F1 toggles it."
        value={developerMode}
        onChange={(value) => set({ developerMode: value })}
      />
      <ToggleRow
        id="settings.dev.console"
        label="Demo console"
        description="Floating panel of manual triggers. F2 toggles it."
        value={demoConsole}
        onChange={(value) => useShell.setState({ demoConsoleOpen: value })}
      />
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">Restore defaults</span>
          <span className="block text-[0.92rem] text-muted">Reset every setting on this page and the others</span>
        </span>
        <FocusButton id="settings.dev.reset" label="Reset" onSelect={reset} className="!min-h-[2.8rem]" />
      </div>
      {info && (
        <div className="mt-4 rounded-2xl bg-panel-strong px-5 py-4 font-mono text-[0.95rem] leading-relaxed text-muted">
          BrainOS {info.appVersion} on {info.platform} {info.arch}
          <br />
          {info.osVersion || "unknown OS"}, {info.username}@{info.hostname}
          <br />
          {system.native ? "Desktop shell (Tauri)" : "Browser preview; native features fall back"}
        </div>
      )}
    </>
  );
}

/** How the launcher is laid out, and the apps kept off it. */
function HomeLayout() {
  const home = useSettings((s) => s.home);
  const modules = useModules();
  const { patch } = useSettings.getState();
  const hidden = modules.filter((module) => home.hidden.includes(module.id));
  return (
    <>
      <ChoiceRow<string>
        id="settings.home.columns"
        label="Apps in a row"
        description="Automatic keeps two rows. More in a row makes each app smaller."
        value={String(home.columns)}
        options={[
          { value: "0", label: "Automatic" },
          { value: "3", label: "3" },
          { value: "4", label: "4" },
          { value: "5", label: "5" },
          { value: "6", label: "6" },
        ]}
        onChange={(value) => patch("home", { columns: Number(value) })}
      />
      <div className="row justify-between !py-3">
        <span>
          <span className="block text-[1.1rem] font-semibold text-text">Order</span>
          <span className="block text-[0.92rem] text-muted">
            On the home screen, look at an app and choose Move, then the app whose place it should take.
          </span>
        </span>
        <FocusButton
          id="settings.home.reset"
          label="Put back the original order"
          disabled={!home.order.length}
          onSelect={() => patch("home", { order: [] })}
          className="!min-h-[2.8rem]"
        />
      </div>
      <div className="mt-4 px-4">
        <SectionTitle>Hidden apps</SectionTitle>
        {hidden.length ? (
          <div className="flex flex-wrap gap-3">
            {hidden.map((module) => (
              <FocusButton
                key={module.id}
                id={`settings.home.show.${module.id}`}
                label={`Show ${module.name}`}
                onSelect={() => patch("home", { hidden: home.hidden.filter((id) => id !== module.id) })}
              />
            ))}
          </div>
        ) : (
          <p className="text-[1.02rem] text-muted">
            None. To hide an app, look at it on the home screen and choose Hide.
          </p>
        )}
      </div>
    </>
  );
}

const PANELS: Record<SectionId, () => ReactNode> = {
  appearance: Appearance,
  home: HomeLayout,
  sound: Sound,
  input: Input,
  bci: Bci,
  eye: EyeTracking,
  agent: Agent,
  developer: Developer,
};

export default function SettingsApp() {
  const [section, setSection] = useState<SectionId>("appearance");
  const [query, setQuery] = useState("");
  useTabFocus(section, setSection);
  const found = sectionsMatching(query);
  // No section fits: say so, and leave every tab where it was.
  const tabs = found.length ? SECTIONS.filter((item) => found.includes(item.id)) : SECTIONS;
  const first = found[0];
  // The first section that fits is opened, unless the one on show fits too.
  useEffect(() => {
    if (query.trim() && first && !found.includes(section)) setSection(first);
    // Only a change of the words moves the section; choosing a tab afterwards must stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const Panel = PANELS[section];
  const current = SECTIONS.find((s) => s.id === section);

  // What stands out about the set-up, so a suggestion can point at what needs attention.
  const eyeTracking = useSettings((s) => s.eyeTracking);
  const gaze = useTelemetry((s) => describeGaze(s.gaze).label);
  const bci = useSettings((s) => s.bci);
  const decoders = useTelemetry((s) => s.socket.clients);
  const muted = useSettings((s) => s.sound.muted);
  const agentReady = useAgentStore((s) => s.availability?.available);
  const hiddenApps = useSettings((s) => s.home.hidden.length);
  const ideas = useSuggestions({
    text: settingsSituation({
      section,
      eyeTracking: !eyeTracking.enabled ? "off" : eyeTracking.source === "webcam" ? `webcam, ${gaze}` : `${eyeTracking.source} tracker`,
      bci: !bci.enabled ? "off" : decoders > 0 ? "on, a decoder is connected" : bci.decoder ? "on, the decoder is starting" : "on, but no decoder is connected",
      sound: muted ? "muted" : "on",
      agent: agentReady === undefined ? "not checked yet" : agentReady ? "available" : "not available",
      hiddenApps,
    }),
    moves: settingsMoves(section, setSection),
  });

  return (
    <div className="mx-auto grid h-full w-[92rem] max-w-full grid-cols-[22rem_minmax(0,1fr)] gap-[1.4rem]">
      <nav className="panel flex flex-col gap-1.5 p-4">
        <TextTarget
          id="settings.search"
          value={query}
          onChange={setQuery}
          placeholder="Search"
          prefix={<Search className="size-5" />}
          className="mb-2"
        />
        {ideas.map((idea, index) => (
          <FocusButton
            key={`${idea.label}-${index}`}
            id={`settings.suggest.${index}`}
            label={idea.label}
            icon={<Sparkles />}
            onSelect={idea.run}
            className="!justify-start !whitespace-normal !text-left !text-[0.95rem]"
          />
        ))}
        {query.trim() && !found.length && <p className="px-3 pb-2 text-[0.95rem] text-muted">Nothing matches “{query.trim()}”</p>}
        {tabs.map((item, index) => (
          <SectionTab
            key={item.id}
            {...item}
            active={item.id === section}
            priority={index === 0 ? 1 : 0}
            onOpen={() => setSection(item.id)}
          />
        ))}
      </nav>
      <section className="panel scroll-y min-h-0 p-6">
        <h1 className="mb-4 px-4 font-display text-[1.7rem] font-semibold">{current?.label}</h1>
        <div className="flex flex-col gap-1">
          <Panel />
        </div>
      </section>
    </div>
  );
}
