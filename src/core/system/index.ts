import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { mockDirectory } from "./mockFiles";
import type {
  BatteryInfo,
  DirectoryListing,
  GazeCalibrationResult,
  GazeCamera,
  GazeFeatures,
  GazePointQuality,
  GazeStatus,
  GazeViewport,
  Platform,
  SystemBridge,
  SystemInfo,
} from "./types";
import type { StoredApp } from "../apps/types";

export type * from "./types";

/** Runs a native command, falling back instead of throwing. */
async function native<T>(command: string, args: Record<string, unknown> | undefined, fallback: T): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    console.warn(`[system] ${command} failed`, error);
    return fallback;
  }
}

async function succeeded(command: string, args: Record<string, unknown>): Promise<boolean> {
  try {
    await invoke(command, args);
    return true;
  } catch (error) {
    console.warn(`[system] ${command} failed`, error);
    return false;
  }
}

/** What every note file is called: `<name>.board.json`. */
export const NOTE_SUFFIX = ".board.json";
/** Browser preview: notes live in localStorage under this prefix. */
const WEB_NOTE_PREFIX = "brainos.note.";

const GAZE_OFF: GazeStatus = { state: "off", camera: null, fps: 0, error: null, accuracy: null };
const GAZE_UNAVAILABLE: GazeStatus = { state: "unavailable", camera: null, fps: 0, error: null, accuracy: null };

const UNKNOWN_INFO: SystemInfo = {
  platform: "unknown",
  arch: "",
  osVersion: "",
  hostname: "localhost",
  username: "guest",
  displayName: "Guest",
  appVersion: "0.1.0",
};

/** Desktop: React -> this bridge -> Tauri commands -> Rust -> Windows/macOS. */
const tauriSystem: SystemBridge = {
  native: true,
  getPlatform: () => native<Platform>("get_platform", undefined, "unknown"),
  getSystemInfo: () => native<SystemInfo>("get_system_info", undefined, UNKNOWN_INFO),
  getBattery: () => native<BatteryInfo | null>("get_battery", undefined, null),
  isOnline: () => navigator.onLine,
  launchApp: (name, args) => succeeded("launch_app", { app: name, args: args ?? null }),
  localRequest: async (port, payload, timeoutMs) => {
    try {
      return await invoke<string>("local_request", { port, payload, timeoutMs: timeoutMs ?? null });
    } catch {
      return null; // not reachable is an expected state, not an error
    }
  },
  openFile: (path) => succeeded("open_path", { path }),
  openUrl: (url) => succeeded("open_url", { url }),
  listDirectory: async (path) => {
    try {
      return await invoke<DirectoryListing>("list_dir", { path: path ?? null });
    } catch (error) {
      console.warn("[system] list_dir failed", error);
      return mockDirectory();
    }
  },
  notesDir: () => native<string>("notes_dir", undefined, ""),
  listNotes: async () => {
    const dir = await native<string>("notes_dir", undefined, "");
    if (!dir) return [];
    const listing = await native<DirectoryListing | null>("list_dir", { path: dir }, null);
    return (listing?.entries ?? []).filter((entry) => !entry.isDir && entry.name.endsWith(NOTE_SUFFIX)).map((entry) => entry.name);
  },
  readNote: (name) => native<string | null>("notes_read", { name }, null),
  writeNote: (name, content) => succeeded("notes_write", { name, content }),
  deleteNote: (name) => succeeded("notes_delete", { name }),
  startService: (id, program, args) => succeeded("service_start", { id, program, args }),
  decoderStart: (windowSeconds) =>
    invoke("decoder_start", { windowSeconds }).then(
      () => null,
      (error) => String(error),
    ),
  decoderStop: async () => {
    await succeeded("decoder_stop", {});
  },
  decoderStatus: () => native<string | null>("decoder_status", undefined, "The decoder could not be asked"),
  stopService: async (id) => {
    await succeeded("service_stop", { id });
  },
  keepOnTop: async (on) => {
    await succeeded("keep_on_top", { on });
  },
  setFullscreen: async (fullscreen) => {
    await succeeded("set_fullscreen", { fullscreen });
  },
  isFullscreen: () => native<boolean>("is_fullscreen", undefined, false),
  quit: async () => {
    await succeeded("quit", {});
  },
  appsSave: (app, bundle) => succeeded("apps_save", { entry: app, bundle }),
  appsList: () => native<StoredApp[]>("apps_list", undefined, []),
  appsRead: (id) => native<string | null>("apps_read", { id }, null),
  appsRemove: (id) => succeeded("apps_remove", { id }),
  browserShow: (url, bounds, navigate) => succeeded("browser_show", { url, bounds, navigate }),
  browserPlace: async (bounds) => {
    await succeeded("browser_place", { bounds });
  },
  browserHide: async () => {
    await succeeded("browser_hide", {});
  },
  browserRun: async (action) => {
    await succeeded("browser_run", { action });
  },
  browserYoutube: (query) => native<string | null>("browser_youtube", { query }, null),
  browserLinks: () => native<string>("browser_links", undefined, "[]"),
  browserLink: async (indexes, action, href, mark) => {
    await succeeded("browser_link", { indexes, action, href: href ?? "", mark: mark ?? null });
  },
  onBrowserPage: (handler) => {
    // `listen` resolves later; an unsubscribe that comes first must still win.
    let off: (() => void) | undefined;
    let cancelled = false;
    void listen<{ url: string; loading: boolean }>("brainos://browser-page", (event) => handler(event.payload)).then(
      (unlisten) => {
        if (cancelled) unlisten();
        else off = unlisten;
      },
    );
    return () => {
      cancelled = true;
      off?.();
    };
  },
  suggestKeySet: (key) =>
    invoke("suggest_key_set", { key }).then(
      () => null,
      (error) => String(error),
    ),
  suggestKeyClear: async () => {
    await succeeded("suggest_key_clear", {});
  },
  suggestKeyPresent: () => native<boolean>("suggest_key_present", undefined, false),
  suggest: (instructions, situation) => native<string | null>("suggest", { instructions, situation }, null),
  gazeListCameras: () => native<GazeCamera[]>("gaze_list_cameras", undefined, []),
  gazeStart: (camera) =>
    invoke("gaze_start", { camera }).then(
      () => null,
      (error) => String(error),
    ),
  gazeStop: async () => {
    await succeeded("gaze_stop", {});
  },
  gazeStatus: () => native<GazeStatus>("gaze_status", undefined, GAZE_OFF),
  onGazeFeatures: (handler) => {
    // `listen` resolves later; an unsubscribe that comes first must still win.
    let off: (() => void) | undefined;
    let cancelled = false;
    void listen<GazeFeatures | null>("brainos://gaze-features", (event) => handler(event.payload)).then((unlisten) => {
      if (cancelled) unlisten();
      else off = unlisten;
    });
    return () => {
      cancelled = true;
      off?.();
    };
  },
  gazeCalibrationBegin: () => native<GazeViewport | null>("gaze_calibration_begin", undefined, null),
  gazeCalibrationPoint: (x, y, validation, durationMs, head) =>
    native<GazePointQuality | null>("gaze_calibration_point", { x, y, validation, durationMs, head }, null),
  gazeCalibrationFinish: () =>
    invoke<GazeCalibrationResult>("gaze_calibration_finish").catch((error) => ({ error: String(error) })),
  gazeCalibrationClear: async () => {
    await succeeded("gaze_calibration_clear", {});
  },
  gazeConfirmLook: (x, y) => native<boolean>("gaze_confirm_look", { x, y }, false),
  gazeConfirmStare: (x, y, width, height) => native<boolean>("gaze_confirm_stare", { x, y, width, height }, false),
  gazeRecentre: (x, y) => native<boolean>("gaze_recentre", { x, y }, false),
};

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

function detectWebPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return "windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macos";
  if (/Linux/i.test(ua)) return "linux";
  return "web";
}

/** Browser preview: installed apps last until the page is reloaded. */
const sessionApps = new Map<string, { app: StoredApp; bundle: string }>();

/** Browser: enough to develop and demo the shell without the desktop app. */
const webSystem: SystemBridge = {
  native: false,
  getPlatform: async () => detectWebPlatform(),
  getSystemInfo: async () => ({
    ...UNKNOWN_INFO,
    platform: detectWebPlatform(),
    hostname: location.hostname || "localhost",
    osVersion: "Browser preview",
  }),
  getBattery: async () => {
    const getBattery = (navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }).getBattery;
    if (!getBattery) return null;
    try {
      const battery = await getBattery.call(navigator);
      return { level: battery.level, charging: battery.charging };
    } catch {
      return null;
    }
  },
  isOnline: () => navigator.onLine,
  launchApp: async () => false,
  localRequest: async () => null,
  openFile: async () => false,
  openUrl: async (url) => {
    window.open(url, "_blank", "noopener");
    return true;
  },
  listDirectory: async (path) => mockDirectory(path),
  notesDir: async () => "",
  listNotes: async () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(WEB_NOTE_PREFIX))
      .map((key) => key.slice(WEB_NOTE_PREFIX.length))
      .sort(),
  readNote: async (name) => localStorage.getItem(WEB_NOTE_PREFIX + name),
  writeNote: async (name, content) => {
    try {
      localStorage.setItem(WEB_NOTE_PREFIX + name, content);
      return true;
    } catch {
      return false; // storage is full or switched off
    }
  },
  deleteNote: async (name) => {
    localStorage.removeItem(WEB_NOTE_PREFIX + name);
    return true;
  },
  // A browser cannot spawn processes; the agent server must already be running.
  startService: async () => false,
  stopService: async () => undefined,
  decoderStart: async () => "Running the decoder needs the desktop app",
  decoderStop: async () => undefined,
  decoderStatus: async () => "Running the decoder needs the desktop app",
  keepOnTop: async () => undefined,
  setFullscreen: async (fullscreen) => {
    try {
      if (fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen();
      else if (!fullscreen && document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* fullscreen needs a user gesture; ignore when refused */
    }
  },
  isFullscreen: async () => Boolean(document.fullscreenElement),
  quit: async () => undefined,
  appsSave: async (app, bundle) => {
    sessionApps.set(app.manifest.id, { app, bundle });
    return true;
  },
  appsList: async () => [...sessionApps.values()].map((entry) => entry.app),
  appsRead: async (id) => sessionApps.get(id)?.bundle ?? null,
  appsRemove: async (id) => {
    sessionApps.delete(id);
    return true;
  },
  // The camera and the models live in the desktop shell only.
  browserShow: async () => false,
  browserPlace: async () => undefined,
  browserHide: async () => undefined,
  browserRun: async () => undefined,
  browserYoutube: async () => null,
  browserLinks: async () => "[]",
  browserLink: async () => undefined,
  onBrowserPage: () => () => undefined,
  suggestKeySet: async () => "Suggestions need the desktop app",
  suggestKeyClear: async () => undefined,
  suggestKeyPresent: async () => false,
  suggest: async () => null,
  gazeListCameras: async () => [],
  gazeStart: async () => "Webcam eye tracking needs the desktop app",
  gazeStop: async () => undefined,
  gazeStatus: async () => GAZE_UNAVAILABLE,
  onGazeFeatures: () => () => undefined,
  gazeCalibrationBegin: async () => null,
  gazeCalibrationPoint: async () => null,
  gazeCalibrationFinish: async () => ({ error: "Webcam eye tracking needs the desktop app" }),
  gazeCalibrationClear: async () => undefined,
  gazeConfirmLook: async () => false,
  gazeConfirmStare: async () => false,
  gazeRecentre: async () => false,
};

export const system: SystemBridge = isTauri() ? tauriSystem : webSystem;
