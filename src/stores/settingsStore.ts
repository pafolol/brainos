import { create } from "zustand";
import { persist } from "zustand/middleware";

import { reconcileEyeSource, type GazeSource } from "../core/gaze/types";
import type { StimulusConfig } from "../core/stimulus/StimulusController";

export type ThemeName = "ion" | "aurora" | "ember";
export type AnimationLevel = "full" | "reduced";
export type AgentBackend = "opencode" | "mock";

export interface Settings {
  theme: ThemeName;
  animations: AnimationLevel;
  sound: { muted: boolean; volume: number };
  inputs: { keyboard: boolean; mouse: boolean; controller: boolean; external: boolean };
  bci: {
    enabled: boolean;
    /** Minimum P300 confidence that counts as intent. */
    threshold: number;
    /** Only accept a P300 when the user is also looking at that target. */
    requireGaze: boolean;
  };
  eyeTracking: {
    enabled: boolean;
    /** Where samples come from. External trackers are accepted whatever this says. */
    source: GazeSource;
    /** Camera id for the webcam source; empty picks the first camera. */
    camera: string;
    /** Simulator: treat the pointer as the gaze point. Mirrors `source === "pointer"`. */
    followPointer: boolean;
    /** Draw the gaze point on screen (developer mode shows it regardless). */
    showPoint: boolean;
    /** 0 = raw, towards 1 = heavier smoothing. */
    smoothing: number;
    minConfidence: number;
  };
  stimulus: StimulusConfig;
  agent: {
    /** Which coding agent the Code module drives. */
    backend: AgentBackend;
    /** `provider/model`; empty uses the agent's own default. */
    model: string;
    /** Have the agent ask before it runs shell commands. */
    askBeforeCommands: boolean;
    /** Folder whose sub-folders are projects; empty means `~/BrainOS/projects`. */
    projectsRoot: string;
    serverUrl: string;
  };
  /** Module ids the user pinned; they come first on the home screen. */
  pinned: string[];
  /** Shows the developer overlay and the gaze indicator. */
  developerMode: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "ion",
  animations: "full",
  sound: { muted: false, volume: 0.5 },
  inputs: { keyboard: true, mouse: true, controller: true, external: true },
  bci: { enabled: true, threshold: 0.6, requireGaze: false },
  eyeTracking: { enabled: true, source: "external", camera: "", followPointer: false, showPoint: false, smoothing: 0.7, minConfidence: 0.7 },
  stimulus: { enabled: false, intervalMs: 320, durationMs: 120, sequence: "random", targets: "all" },
  agent: {
    backend: "opencode",
    model: "",
    askBeforeCommands: false,
    projectsRoot: "",
    serverUrl: "http://127.0.0.1:4096",
  },
  pinned: [],
  developerMode: false,
};

type Section = "sound" | "inputs" | "bci" | "eyeTracking" | "stimulus" | "agent";

interface SettingsStore extends Settings {
  set: (patch: Partial<Pick<Settings, "theme" | "animations" | "developerMode" | "pinned">>) => void;
  /** Shallow-merges into one nested section. */
  patch: <K extends Section>(section: K, patch: Partial<Settings[K]>) => void;
  reset: () => void;
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (patch) => set(patch),
      patch: (section, patch) =>
        set((state) => {
          const next = { ...state[section], ...patch };
          if (section !== "eyeTracking") return { [section]: next } as Partial<SettingsStore>;
          return { eyeTracking: reconcileEyeSource(state.eyeTracking, next as Settings["eyeTracking"]) };
        }),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: "brainos.settings",
      version: 2,
      // Version 1's defaults let a shaky webcam point through almost raw;
      // anyone still on them gets the steadier ones, a chosen value stays.
      migrate: (persisted, version) => {
        const saved = persisted as Partial<Settings>;
        const eye = saved?.eyeTracking;
        if (version < 2 && eye) {
          if (eye.smoothing === 0.5) eye.smoothing = 0.7;
          if (eye.minConfidence === 0.3) eye.minConfidence = 0.7;
        }
        return saved;
      },
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<Settings>;
        return {
          ...current,
          ...saved,
          sound: { ...current.sound, ...saved.sound },
          inputs: { ...current.inputs, ...saved.inputs },
          bci: { ...current.bci, ...saved.bci },
          // Simulators never resume on their own after a restart; a real
          // camera does. Settings saved before `source` existed had only the
          // pointer flag, and land on the external source like everyone else.
          eyeTracking: {
            ...current.eyeTracking,
            ...saved.eyeTracking,
            source: saved.eyeTracking?.source === "webcam" ? "webcam" : "external",
            followPointer: false,
          },
          stimulus: { ...current.stimulus, ...saved.stimulus, enabled: false },
          agent: { ...current.agent, ...saved.agent },
        };
      },
    },
  ),
);
