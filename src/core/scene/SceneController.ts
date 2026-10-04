import type { SceneAvailability, SceneBridge, SceneObject, SceneSnapshot } from "./types";

export interface SceneView {
  bridgeName: string;
  /** null until the first connection attempt has finished. */
  availability: SceneAvailability | null;
  connecting: boolean;
  snapshot: SceneSnapshot | null;
  /** Tasks that can be undone / redone as whole steps. */
  undoable: number;
  redoable: number;
}

export const EMPTY_SCENE: SceneView = {
  bridgeName: "",
  availability: null,
  connecting: false,
  snapshot: null,
  undoable: 0,
  redoable: 0,
};

export interface SceneControllerOptions {
  createBridge: () => SceneBridge;
  getView: () => SceneView;
  setView: (patch: Partial<SceneView>) => void;
  report?: (title: string, detail?: string) => void;
  /** How long to wait for the tool to come up after launching it. */
  launchTimeoutMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Keeps BrainOS's picture of the scene current and brackets each agent task
 * with undo checkpoints, so "Undo" takes back the whole task however many
 * operations the agent performed.
 */
export class SceneController {
  private bridge: SceneBridge | null = null;
  private refreshing = false;
  /** Whether the state before the first task has been recorded. */
  private baselined = false;

  constructor(private options: SceneControllerOptions) {}

  private get view(): SceneView {
    return this.options.getView();
  }

  async connect(): Promise<SceneAvailability> {
    this.bridge ??= this.options.createBridge();
    this.options.setView({ bridgeName: this.bridge.name, connecting: true });
    const availability = await this.bridge.connect().catch((error) => ({ available: false, detail: message(error) }));
    // A new connection may be a new instance of the tool: its undo history is not ours.
    if (availability.available && !this.view.availability?.available) {
      this.baselined = false;
      this.options.setView({ undoable: 0, redoable: 0 });
    }
    this.options.setView({ availability, connecting: false });
    if (availability.available) await this.refresh();
    else this.options.setView({ snapshot: null });
    return availability;
  }

  /** Starts the tool and waits for it to become reachable. */
  async launch(): Promise<boolean> {
    this.bridge ??= this.options.createBridge();
    if (!(await this.bridge.launch().catch(() => false))) {
      this.options.report?.(`Could not open ${this.bridge.name}`, "It may not be installed, or this is the browser preview.");
      return false;
    }
    this.options.setView({ connecting: true });
    const deadline = Date.now() + (this.options.launchTimeoutMs ?? 40_000);
    while (Date.now() < deadline) {
      await sleep(1500);
      if ((await this.bridge.connect().catch(() => null))?.available) break;
    }
    return (await this.connect()).available;
  }

  /** Re-reads the scene. Overlapping calls collapse into one. */
  async refresh(): Promise<void> {
    if (!this.bridge || this.refreshing || !this.view.availability?.available) return;
    this.refreshing = true;
    try {
      this.options.setView({ snapshot: await this.bridge.snapshot() });
    } catch (error) {
      // The tool went away (closed, or its bridge stopped).
      this.options.setView({ availability: { available: false, detail: message(error) }, snapshot: null });
    } finally {
      this.refreshing = false;
    }
  }

  object(name: string | null): SceneObject | null {
    return this.view.snapshot?.objects.find((object) => object.name === name) ?? null;
  }

  /** Makes an object the selection in the tool, so the tool and BrainOS agree. */
  async select(name: string): Promise<void> {
    if (!this.bridge || !this.object(name)) return;
    await this.bridge.select(name).catch(() => undefined);
    await this.refresh();
  }

  /** Call before handing a task to the agent. */
  async beginTask(): Promise<void> {
    if (!this.bridge || this.baselined) return;
    // One baseline is enough: every later task ends with its own checkpoint.
    await this.bridge.checkpoint("BrainOS: before task").catch(() => undefined);
    this.baselined = true;
  }

  /** Call when the agent's turn has ended, however it ended. */
  async endTask(): Promise<void> {
    if (!this.bridge) return;
    await this.bridge.checkpoint("BrainOS: after task").catch(() => undefined);
    this.options.setView({ undoable: this.view.undoable + 1, redoable: 0 });
    await this.refresh();
  }

  async undo(): Promise<void> {
    if (!this.bridge || this.view.undoable === 0) return;
    try {
      await this.bridge.undo();
      this.options.setView({ undoable: this.view.undoable - 1, redoable: this.view.redoable + 1 });
    } catch (error) {
      this.options.report?.("Could not undo", message(error));
    }
    await this.refresh();
  }

  async redo(): Promise<void> {
    if (!this.bridge || this.view.redoable === 0) return;
    try {
      await this.bridge.redo();
      this.options.setView({ undoable: this.view.undoable + 1, redoable: this.view.redoable - 1 });
    } catch (error) {
      this.options.report?.("Could not redo", message(error));
    }
    await this.refresh();
  }
}
