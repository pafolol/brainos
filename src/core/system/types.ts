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
  /**
   * Starts a long-running helper program (e.g. a coding-agent server) that
   * lives as long as BrainOS does. Resolves to whether it was started; the
   * host only allows programs it knows about.
   */
  startService(id: string, program: string, args: string[]): Promise<boolean>;
  stopService(id: string): Promise<void>;
  setFullscreen(fullscreen: boolean): Promise<void>;
  isFullscreen(): Promise<boolean>;
  quit(): Promise<void>;
}
