import { Bot, Brain, Eye, Gamepad2, Palette, Volume2, Wrench } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ChoiceRow, FocusButton, StepperRow, TextTarget, ToggleRow } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { describeGaze } from "../../core/gaze/status";
import type { GazeSource } from "../../core/gaze/types";
import { useFocusStore } from "../../core/focus/focusStore";
import { inputEngine } from "../../core/input/InputEngine";
import type { StimulusSequence } from "../../core/stimulus/StimulusController";
import { system, type GazeCamera, type SystemInfo } from "../../core/system";
import { useAgentStore } from "../../stores/agentStore";
import { useSettings, type AgentBackend, type AnimationLevel, type ThemeName } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { GazeLiveView } from "./GazeLiveView";

type SectionId = "appearance" | "sound" | "input" | "bci" | "eye" | "agent" | "developer";

const SECTIONS: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: "appearance", label: "Appearance", icon: <Palette /> },
  { id: "sound", label: "Sound", icon: <Volume2 /> },
  { id: "input", label: "Input methods", icon: <Gamepad2 /> },
  { id: "bci", label: "BCI", icon: <Brain /> },
  { id: "eye", label: "Eye tracking", icon: <Eye /> },
  { id: "agent", label: "Coding agent", icon: <Bot /> },
  { id: "developer", label: "Developer", icon: <Wrench /> },
];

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
        label="Theme"
        description="Colour of focus and ambient light"
        value={theme}
        options={[
          { value: "ion", label: "Ion" },
          { value: "aurora", label: "Aurora" },
          { value: "ember", label: "Ember" },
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
      <ToggleRow
        id="settings.input.keyboard"
        label="Keyboard"
        description="Arrows move, Enter selects, Esc goes back, Home goes home"
        value={inputs.keyboard}
        onChange={(keyboard) => patch("inputs", { keyboard })}
      />
      <ToggleRow
        id="settings.input.mouse"
        label="Mouse"
        description="Pointing focuses, clicking selects, right-click goes back"
        value={inputs.mouse}
        onChange={(mouse) => patch("inputs", { mouse })}
      />
      <ToggleRow
        id="settings.input.controller"
        label="Game controller"
        description="D-pad or stick moves, A selects, B goes back"
        value={inputs.controller}
        onChange={(controller) => patch("inputs", { controller })}
      />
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

function Bci() {
  const bci = useSettings((s) => s.bci);
  const stimulus = useSettings((s) => s.stimulus);
  const { patch } = useSettings.getState();
  return (
    <>
      <ToggleRow
        id="settings.bci.enabled"
        label="BCI input"
        description="Let P300 detections select targets"
        value={bci.enabled}
        onChange={(enabled) => patch("bci", { enabled })}
      />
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
        description="Only select what you are also looking at"
        value={bci.requireGaze}
        onChange={(requireGaze) => patch("bci", { requireGaze })}
      />
      <ToggleRow
        id="settings.stimulus.enabled"
        label="Flash targets"
        description="Run the P300 stimulus on whatever screen is showing"
        value={stimulus.enabled}
        onChange={(enabled) => patch("stimulus", { enabled })}
      />
      <ChoiceRow<StimulusSequence>
        id="settings.stimulus.sequence"
        label="Flash order"
        value={stimulus.sequence}
        options={[
          { value: "sequential", label: "In order" },
          { value: "random", label: "Random" },
          { value: "rows-columns", label: "Rows + columns" },
        ]}
        onChange={(sequence) => patch("stimulus", { sequence })}
      />
      <StepperRow
        id="settings.stimulus.interval"
        label="Time between flashes"
        value={`${stimulus.intervalMs} ms`}
        onDecrease={() => patch("stimulus", { intervalMs: clamp(stimulus.intervalMs - 40, 80, 1500) })}
        onIncrease={() => patch("stimulus", { intervalMs: clamp(stimulus.intervalMs + 40, 80, 1500) })}
      />
      <StepperRow
        id="settings.stimulus.duration"
        label="Flash length"
        value={`${stimulus.durationMs} ms`}
        onDecrease={() => patch("stimulus", { durationMs: clamp(stimulus.durationMs - 20, 30, 600) })}
        onIncrease={() => patch("stimulus", { durationMs: clamp(stimulus.durationMs + 20, 30, 600) })}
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
      {running && <GazeLiveView />}
    </>
  );
}

function EyeTracking() {
  const eye = useSettings((s) => s.eyeTracking);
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
      <StepperRow
        id="settings.eye.smoothing"
        label="Smoothing"
        description="Higher is steadier but slower to follow"
        value={percent(eye.smoothing)}
        onDecrease={() => patch("eyeTracking", { smoothing: clamp(eye.smoothing - 0.1, 0, 0.9) })}
        onIncrease={() => patch("eyeTracking", { smoothing: clamp(eye.smoothing + 0.1, 0, 0.9) })}
      />
      <StepperRow
        id="settings.eye.confidence"
        label="Minimum confidence"
        description="Samples below this are discarded"
        value={percent(eye.minConfidence)}
        onDecrease={() => patch("eyeTracking", { minConfidence: clamp(eye.minConfidence - 0.1, 0, 0.9) })}
        onIncrease={() => patch("eyeTracking", { minConfidence: clamp(eye.minConfidence + 0.1, 0, 0.9) })}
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
          placeholder="default"
          mono
          className="w-[26rem]"
        />
      </div>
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

const PANELS: Record<SectionId, () => ReactNode> = {
  appearance: Appearance,
  sound: Sound,
  input: Input,
  bci: Bci,
  eye: EyeTracking,
  agent: Agent,
  developer: Developer,
};

export default function SettingsApp() {
  const [section, setSection] = useState<SectionId>("appearance");
  useTabFocus(section, setSection);
  const Panel = PANELS[section];
  const current = SECTIONS.find((s) => s.id === section);

  return (
    <div className="mx-auto grid h-full w-[92rem] max-w-full grid-cols-[19rem_minmax(0,1fr)] gap-[1.4rem]">
      <nav className="panel flex flex-col gap-1.5 p-4">
        {SECTIONS.map((item, index) => (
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
        <h1 className="mb-4 px-4 font-display text-[1.7rem] font-light">{current?.label}</h1>
        <div className="flex flex-col gap-1">
          <Panel />
        </div>
      </section>
    </div>
  );
}
