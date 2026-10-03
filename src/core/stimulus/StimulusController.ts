import type { FocusManager } from "../focus/FocusManager";
import type { Rect } from "../focus/types";

export type StimulusSequence = "sequential" | "random" | "rows-columns";

export interface StimulusConfig {
  enabled: boolean;
  intervalMs: number;
  durationMs: number;
  sequence: StimulusSequence;
  /** `actions` flashes only the contextual action slots: the P300 control surface. */
  targets?: "all" | "actions";
}

/** One flash: which targets lit up, and exactly when. */
export interface StimulusEvent {
  targets: string[];
  /** Wall-clock milliseconds (Unix epoch) of the frame the flash appeared on. */
  onset: number;
  durationMs: number;
  /** Position within the current pass over the targets. */
  index: number;
}

export type StimulusListener = (event: StimulusEvent) => void;

function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Groups targets into visual rows or columns by clustering their centres. */
function cluster(items: { id: string; rect: Rect }[], axis: "row" | "column"): string[][] {
  const centre = (r: Rect) => (axis === "row" ? r.top + r.height / 2 : r.left + r.width / 2);
  const extent = (r: Rect) => (axis === "row" ? r.height : r.width);
  const sorted = [...items].sort((a, b) => centre(a.rect) - centre(b.rect));
  const groups: { at: number; ids: string[] }[] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(centre(item.rect) - last.at) < extent(item.rect) / 2) last.ids.push(item.id);
    else groups.push({ at: centre(item.rect), ids: [item.id] });
  }
  return groups.map((g) => g.ids);
}

/**
 * P300 stimulus simulator: flashes the focus targets of the active scope in
 * a configurable sequence. Flashing never changes focus or selection.
 *
 * Each onset is applied inside `requestAnimationFrame` and reported with its
 * timestamp, which is what a real decoder needs to cut EEG epochs.
 */
export class StimulusController {
  private config: StimulusConfig = { enabled: false, intervalMs: 320, durationMs: 120, sequence: "random" };
  private listeners = new Set<StimulusListener>();
  private queue: string[][] = [];
  private index = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private offTimer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private lit: string[] = [];

  constructor(private focus: FocusManager) {}

  configure(config: StimulusConfig): void {
    const wasEnabled = this.config.enabled;
    const sequenceChanged = config.sequence !== this.config.sequence || config.targets !== this.config.targets;
    this.config = config;
    if (sequenceChanged) this.queue = [];
    if (config.enabled && !wasEnabled) this.schedule(0);
    if (!config.enabled && wasEnabled) this.halt();
  }

  subscribe(listener: StimulusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Flashes specific targets once, outside the running sequence. */
  flashOnce(targets: string[], durationMs = this.config.durationMs): void {
    this.frame = requestAnimationFrame(() => this.light(targets, durationMs, -1));
  }

  stop(): void {
    this.config = { ...this.config, enabled: false };
    this.halt();
  }

  private halt(): void {
    clearTimeout(this.timer);
    clearTimeout(this.offTimer);
    cancelAnimationFrame(this.frame);
    this.dim();
    this.queue = [];
    this.index = 0;
  }

  private schedule(delayMs: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.frame = requestAnimationFrame(this.step);
    }, delayMs);
  }

  private step = (): void => {
    if (!this.config.enabled) return;
    if (this.queue.length === 0) {
      this.queue = this.plan();
      this.index = 0;
    }
    // The scope may have changed since the plan was made; drop stale targets.
    const next = this.queue.shift()?.filter((id) => this.focus.has(id)) ?? [];
    if (next.length > 0) this.light(next, this.config.durationMs, this.index++);
    this.schedule(Math.max(this.config.intervalMs, 40));
  };

  private plan(): string[][] {
    const items = this.focus
      .snapshot()
      .filter(({ actions }) => this.config.targets !== "actions" || actions.includes("context-action"))
      .map(({ id, rect }) => ({ id, rect }));
    if (items.length === 0) return [];
    switch (this.config.sequence) {
      case "sequential": {
        // Reading order: top to bottom, then left to right.
        const rows = cluster(items, "row");
        const byLeft = new Map(items.map((i) => [i.id, i.rect.left]));
        return rows.flatMap((row) =>
          [...row].sort((a, b) => (byLeft.get(a) ?? 0) - (byLeft.get(b) ?? 0)).map((id) => [id]),
        );
      }
      case "rows-columns":
        return shuffle([...cluster(items, "row"), ...cluster(items, "column")]);
      case "random":
      default: {
        const order = shuffle(items.map((i) => [i.id]));
        // Avoid flashing the same target twice in a row across passes.
        if (order.length > 1 && this.lit.length === 1 && order[0][0] === this.lit[0]) order.push(order.shift()!);
        return order;
      }
    }
  }

  private light(targets: string[], durationMs: number, index: number): void {
    this.dim();
    this.lit = targets;
    for (const id of targets) this.focus.setStimulus(id, true);
    const event: StimulusEvent = {
      targets,
      onset: performance.timeOrigin + performance.now(),
      durationMs,
      index,
    };
    for (const listener of [...this.listeners]) listener(event);
    clearTimeout(this.offTimer);
    this.offTimer = setTimeout(() => this.dim(), durationMs);
  }

  private dim(): void {
    // `lit` is kept after dimming so the next plan can avoid a repeat.
    for (const id of this.lit) this.focus.setStimulus(id, false);
  }
}
