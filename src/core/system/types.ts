import type { StoredApp } from "../apps/types";

export type Platform = "windows" | "macos" | "linux" | "web" | "unknown";

export interface SystemInfo {
  platform: Platform;
  arch: string;
  osVersion: string;
  hostname: string;
  username: string;
  displayName: string;
  appVersion: string;
}

export interface BatteryInfo {
  /** 0-1 */
  level: number;
  charging: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  /** Milliseconds since the Unix epoch. */
  modified: number | null;
}

export interface DirectoryListing {
  path: string;
  parent: string | null;
  entries: FileEntry[];
  /** True when the listing is sample data rather than the real disk. */
  mock?: boolean;
}

/** What the native eye tracker is doing. `unavailable` = no desktop shell. */
export type GazeTrackerState = "off" | "starting" | "tracking" | "no-face" | "uncalibrated" | "error" | "unavailable";

export interface GazeStatus {
  state: GazeTrackerState;
  camera: string | null;
  fps: number;
  error: string | null;
  /** The current calibration's measured error in physical pixels; `null` without one. */
  accuracy: number | null;
  /** How far slow corrections have moved the gaze point since calibration, physical px. */
  drift?: [number, number];
}

/** What the tracker measured in one frame, before any calibration. */
export interface GazeFeatures {
  /** Iris offset from the eye's centre, along and across the eye, in eye widths. Image-left eye. */
  irisL: [number, number];
  irisR: [number, number];
  /** The same offsets for the pupil measured from the pixels. */
  pupilL: [number, number];
  pupilR: [number, number];
  /** The gaze network's direction: sideways and upward parts of a unit vector. */
  gaze: [number, number];
  /** The face gaze network's yaw and pitch, radians, relative to the camera. */
  faceGaze: [number, number];
  /** Where the head is in the frame (x, y) and how large, as fractions of its width. */
  face: [number, number, number];
  yaw: number;
  pitch: number;
  /** Lid gap / eye width. */
  openness: number;
  score: number;
}

export interface GazeCamera {
  id: string;
  name: string;
}

/** The webview's content area on the desktop, in physical screen pixels. */
export interface GazeViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GazePointQuality {
  /** Usable frames collected at the dot. */
  samples: number;
  /** False when too few to use; the dot is left out of the fit. */
  ok: boolean;
  spread: number;
}

export interface GazeCalibrationResult {
  points: { x: number; y: number; validation: boolean; error: number }[];
  /** Mean error on the fitted dots, in screen pixels. */
  fitError: number;
  /** Mean error on the dots held back from the fit; `null` if there were none. */
  validationError: number | null;
  /** The terms cross-validation chose, e.g. "linear + head". */
  model: string;
  /** How far the raw gaze point shakes while the eye rests on a dot, px RMS. */
  jitter: number;
}

export interface PageBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Height of the app's own page; the window may be taller by a title bar. */
  viewport: number;
}

/** How the boxes BrainOS draws around links on a page look. */
export interface LinkMark {
  /** Looked at, being selected (the ring closes in over `dwellMs`), or selected. */
  state: "look" | "dwell" | "selected";
  dwellMs: number;
  /** For links to choose between: the colour and arrow of each one's slot, in order. */
  tags: { color: string; arrow: string }[];
}

/**
 * Everything BrainOS asks of the host machine.
 *
 * React components use this interface only; the desktop implementation
 * forwards to Tauri commands, the web implementation degrades gracefully.
 * Methods that cannot work on a platform resolve to `null`/`false` instead
 * of throwing.
 */
export interface SystemBridge {
  /** True when running inside the desktop shell. */
  readonly native: boolean;
  getPlatform(): Promise<Platform>;
  getSystemInfo(): Promise<SystemInfo>;
  getBattery(): Promise<BatteryInfo | null>;
  isOnline(): boolean;
  /** Opens an application, optionally with arguments. It outlives BrainOS. */
  launchApp(name: string, args?: string[]): Promise<boolean>;
  /**
   * Sends one JSON message to a program listening on a local TCP port and
   * resolves with its JSON reply, or null when it cannot be reached (always
   * the case in a browser, which cannot open raw sockets).
   */
  localRequest(port: number, payload: string, timeoutMs?: number): Promise<string | null>;
  openFile(path: string): Promise<boolean>;
  openUrl(url: string): Promise<boolean>;
  listDirectory(path?: string): Promise<DirectoryListing>;
  // ---- notes; addressed by file name, confined to the notes folder ----
  /** Absolute path of the notes folder, or "" where there is no disk (a browser). */
  notesDir(): Promise<string>;
  /** File names of the notes, e.g. `note-1.board.json`. */
  listNotes(): Promise<string[]>;
  /** The file's text, or null when it is not there or cannot be read. */
  readNote(name: string): Promise<string | null>;
  /** Resolves to whether it was written. */
  writeNote(name: string, content: string): Promise<boolean>;
  deleteNote(name: string): Promise<boolean>;
  /**
   * Starts a long-running helper program (e.g. a coding-agent server) that
   * lives as long as BrainOS does. Resolves to whether it was started; the
   * host only allows programs it knows about.
   */
  startService(id: string, program: string, args: string[]): Promise<boolean>;
  stopService(id: string): Promise<void>;
  /**
   * Starts the SSVEP decoder that ships with BrainOS, judging `windowSeconds`
   * of signal at a time. Resolves to an error message, or null once started.
   */
  decoderStart(windowSeconds: number): Promise<string | null>;
  decoderStop(): Promise<void>;
  /** Null while the decoder runs; otherwise why it does not, in its own words. */
  decoderStatus(): Promise<string | null>;
  setFullscreen(fullscreen: boolean): Promise<void>;
  /**
   * Holds the BrainOS window above every other while another program opens
   * its own; letting go takes the keyboard back too.
   */
  keepOnTop(on: boolean): Promise<void>;
  isFullscreen(): Promise<boolean>;
  quit(): Promise<void>;

  // ---- installed apps; the host only keeps them, see `core/apps` ----
  /** Resolves to whether the app was stored. */
  appsSave(app: StoredApp, bundle: string): Promise<boolean>;
  appsList(): Promise<StoredApp[]>;
  /** The app's bundle, or `null` when it cannot be read. */
  appsRead(id: string): Promise<string | null>;
  /** Resolves to whether the app was removed. */
  appsRemove(id: string): Promise<boolean>;

  // ---- the Browser's page: a web view of its own, which any site opens in ----
  /**
   * Puts the page view at `bounds` (window pixels) showing `url`. With
   * `navigate` false it is only shown again, wherever it had got to.
   * Resolves to false where there is no such view (a browser preview).
   */
  browserShow(url: string, bounds: PageBounds, navigate: boolean): Promise<boolean>;
  browserPlace(bounds: PageBounds): Promise<void>;
  browserHide(): Promise<void>;
  browserRun(action: "back" | "forward" | "reload" | "up" | "down"): Promise<void>;
  /**
   * What can be pressed on the visible part of the page, as JSON text (see
   * `modules/browser/links.ts`). Page content: data, never instructions.
   */
  browserLinks(): Promise<string>;
  /**
   * Presses the first of `indexes`, or draws a box around all of them on the
   * page, counted in the last list. `href` must still match for a press, so
   * a page that changed meanwhile is left alone. `mark` is how the boxes
   * look; marking nothing removes them.
   */
  browserLink(indexes: number[], action: "open" | "mark", href?: string, mark?: LinkMark): Promise<void>;
  /** The top YouTube video for a search, as JSON text `{id, title, channel}`; null when there is none to give. */
  browserYoutube(query: string): Promise<string | null>;
  /** Told when the page starts and finishes loading, and where it ended up. Returns the unsubscribe. */
  onBrowserPage(handler: (page: { url: string; loading: boolean }) => void): () => void;

  // ---- suggestions; the key stays in the OS keychain, never in the webview ----
  /** Resolves to an error message, or `null` once the key is stored. */
  suggestKeySet(key: string): Promise<string | null>;
  suggestKeyClear(): Promise<void>;
  suggestKeyPresent(): Promise<boolean>;
  /** The model's answer as JSON text, or `null` when it cannot be asked. */
  suggest(instructions: string, situation: string): Promise<string | null>;

  // ---- native eye tracking; samples arrive as events, see `core/gaze` ----
  gazeListCameras(): Promise<GazeCamera[]>;
  /** Resolves to an error message, or `null` once the camera is starting. */
  gazeStart(camera: string): Promise<string | null>;
  gazeStop(): Promise<void>;
  gazeStatus(): Promise<GazeStatus>;
  /** Raw per-frame features, `null` while no face is seen. Returns the unsubscribe. */
  onGazeFeatures(handler: (features: GazeFeatures | null) => void): () => void;
  /** Starts a calibration run; `null` when tracking is not running. */
  gazeCalibrationBegin(): Promise<GazeViewport | null>;
  /** Collects for `durationMs` while the user looks at a screen pixel, then resolves. */
  gazeCalibrationPoint(
    x: number,
    y: number,
    validation: boolean,
    durationMs: number,
    /** The head step: the dot is held while the head turns. */
    head: boolean,
  ): Promise<GazePointQuality | null>;
  /** Fits, applies and saves the calibration. */
  gazeCalibrationFinish(): Promise<GazeCalibrationResult | { error: string }>;
  gazeCalibrationClear(): Promise<void>;
  /**
   * Tells the tracker the user just chose the target centred here (viewport
   * fractions), so it can correct drift. Resolves to whether it was used.
   */
  gazeConfirmLook(x: number, y: number): Promise<boolean>;
  /**
   * The user stared at the target covering this rectangle (viewport
   * fractions) until it was chosen. Resolves to whether the tracker used it.
   */
  gazeConfirmStare(x: number, y: number, width: number, height: number): Promise<boolean>;
  /**
   * The user is being shown a dot at this viewport point. Resolves to true
   * once their eyes rested on it and the calibration was shifted to match.
   */
  gazeRecentre(x: number, y: number): Promise<boolean>;
}
