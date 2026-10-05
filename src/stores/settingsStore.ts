import { create } from "zustand";
import { persist } from "zustand/middleware";

import { reconcileEyeSource, type GazeSource } from "../core/gaze/types";
import type { SsvepTargets } from "../core/keyboard/ssvepKeys";
import type { StimulusConfig } from "../core/stimulus/StimulusController";
import { DEFAULT_FREQUENCIES } from "../core/stimulus/ssvep";

export type ThemeName = "ion" | "aurora" | "ember";
export type AnimationLevel = "full" | "reduced";
export type AgentBackend = "opencode" | "mock";
export type GazeSteadiness = "normal" | "steady" | "steadier";

export interface Settings {
  theme: ThemeName;
  animations: AnimationLevel;
  sound: { muted: boolean; volume: number };
  /** The keyboard and the mouse are not settings: they work in debug mode (F8) only. */
  inputs: { external: boolean };
  bci: {
    enabled: boolean;
    /** Minimum SSVEP confidence that counts as intent. */
    threshold: number;
    /** Only accept a detection on a target the user is also looking at. */
    requireGaze: boolean;
    /** Wait between selecting something and its actions starting to flicker, in ms. It is announced. */
    flashWaitMs: number;
    /** Run the SSVEP decoder that ships with BrainOS, from start-up on. */
    decoder: boolean;
    /** Seconds of signal the decoder judges: longer is surer and slower. */
    decoderWindow: number;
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
    /**
     * How much the gaze point is smoothed: steadier shakes less and follows
     * the eyes later. See GAZE_SMOOTHING in the runtime.
     */
    steadiness: GazeSteadiness;
  };
  stimulus: StimulusConfig;
  /** How the look-to-operate controls (scroll, zoom) feel. */
  view: {
    /** Page pixels per second while a scroll control is held. */
    scrollSpeed: number;
    /** Page pixels for one discrete scroll step. */
    scrollStep: number;
    /** How long attention must rest on a control before it starts, in ms. */
    dwellMs: number;
    /** How long attention may wander off before a running control stops, in ms. */
    toleranceMs: number;
    /** How long "Start selection" must be stared at before selecting switches on, in ms. */
    selectStartMs: number;
    /**
     * How long the eyes must rest on one thing for it to be selected with
     * nothing switched on first, in ms. 0 turns that off, leaving Start
     * selection as the only way.
     */
    stareSelectMs: number;
    /** Zoom a page opens at, as a ratio (1 = 100%). */
    defaultZoom: number;
  };
  /** The on-screen keyboard: flickering cells chosen by SSVEP, predicted words by resting the eyes. */
  keyboard: {
    /** How long the eyes must rest on a key to press it, in ms. */
    dwellMs: number;
    /** How long they may slip off it without losing the wait, in ms. */
    toleranceMs: number;
    /**
     * Learn how the eyes' aim is off from the keys they press and keep, and
     * correct the gaze everywhere for it (`core/gaze/aim.ts`).
     */
    learnAim: boolean;
    /** SSVEP keys: how many flicker at once. Fewer are easier to tell apart; more type faster. */
    ssvepTargets: SsvepTargets;
  };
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
  /** Suggestions of what to do next, from a model asked with the user's own key. */
  suggestions: {
    enabled: boolean;
    /** Most requests in one day; a ceiling on what the key can be charged. */
    dailyCap: number;
  };
  /** How the home screen is laid out. */
  home: {
    /** Module ids in the order the user arranged them; apps not listed follow. */
    order: string[];
    /** Module ids kept off the home screen. */
    hidden: string[];
    /** Tiles in a row; 0 lets the screen decide. */
    columns: number;
  };
  /** Shows the developer overlay and the gaze indicator. */
  developerMode: boolean;
  /** The home screen has explained how things are picked and chosen, and something was. */
  introduced: boolean;
}

/**
 * The model the assistant uses unless the user picks another: the balanced
 * tier, on its fast service, through the ChatGPT-account provider. Small,
 * well-described tasks do not need the flagship, waiting is the cost that
 * matters most here, and OpenCode Go models need a subscription of their own.
 */
export const DEFAULT_AGENT_MODEL = "openai/gpt-5.6-terra-fast";

/** How far a previewed page can be zoomed out and in. */
export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 3;

export const DEFAULT_SETTINGS: Settings = {
  theme: "ion",
  animations: "full",
  sound: { muted: false, volume: 0.5 },
  inputs: { external: true },
  bci: { enabled: true, threshold: 0.6, requireGaze: false, flashWaitMs: 1500, decoder: false, decoderWindow: 4 },
  eyeTracking: {
    enabled: true,
    source: "external",
    camera: "",
    followPointer: false,
    showPoint: false,
    steadiness: "normal",
  },
  stimulus: { enabled: false, frequencies: [...DEFAULT_FREQUENCIES], depth: 0.85 },
  view: { scrollSpeed: 800, scrollStep: 350, dwellMs: 900, toleranceMs: 700, selectStartMs: 3000, stareSelectMs: 5000, defaultZoom: MIN_ZOOM },
  keyboard: { dwellMs: 1000, toleranceMs: 300, learnAim: true, ssvepTargets: 4 },
  agent: {
    backend: "opencode",
    model: DEFAULT_AGENT_MODEL,
    askBeforeCommands: false,
    projectsRoot: "",
    serverUrl: "http://127.0.0.1:4096",
  },
  suggestions: { enabled: false, dailyCap: 1000 },
  home: { order: [], hidden: [], columns: 0 },
  developerMode: false,
  introduced: false,
};

type Section =
  | "sound"
  | "inputs"
  | "bci"
  | "eyeTracking"
  | "stimulus"
  | "agent"
  | "view"
  | "keyboard"
  | "suggestions"
  | "home";

interface SettingsStore extends Settings {
  set: (patch: Partial<Pick<Settings, "theme" | "animations" | "developerMode" | "introduced">>) => void;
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
      version: 7,
      // v3, v5 and v7 changed the model everyone starts on (now Terra, fast).
      // Existing installs move to it once, whatever they had; a choice made
      // afterwards is kept.
      // v4 replaced the P300 flash settings with SSVEP flicker frequencies.
      // v6 replaced pinning with an order for every tile; pinned apps stay in front.
      migrate: (persisted, version) => {
        const saved = (persisted ?? {}) as Partial<Settings> & { pinned?: string[] };
        if (version < 6) {
          saved.home = { order: saved.pinned ?? [], hidden: [], columns: 0 };
          delete saved.pinned;
        }
        if (version < 7 && saved.agent) saved.agent = { ...saved.agent, model: DEFAULT_AGENT_MODEL };
        if (version < 4) delete saved.stimulus;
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
          // Every start is on the default model, whatever was saved: a model
          // that stopped answering (a subscription that lapsed, a provider
          // that changed) must not leave the assistant unavailable with no
          // hands-free way to pick another. A model picked in the picker
          // lasts until the app is closed.
          agent: { ...current.agent, ...saved.agent, model: DEFAULT_AGENT_MODEL },
          view: { ...current.view, ...saved.view },
          home: { ...current.home, ...saved.home },
          keyboard: { ...current.keyboard, ...saved.keyboard },
          suggestions: { ...current.suggestions, ...saved.suggestions },
        };
      },
    },
  ),
);
