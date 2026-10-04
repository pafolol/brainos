import { SLOT_COUNT, slotId } from "../context/types";
import type { FocusManager } from "../focus/FocusManager";
import { COMPASS, DEFAULT_FREQUENCIES, flickerLevel, stimulusId, type Compass } from "./ssvep";

export interface StimulusConfig {
  enabled: boolean;
  /** Flicker frequency of each action slot in Hz, in slot order (N, W, S, E). */
  frequencies: number[];
  /** How strongly the slots flicker, from 0 (not at all) to 1 (full contrast). */
  depth: number;
}

export interface StimulusTarget {
  /** The action slot this stimulus stands for. */
  id: string;
  position: Compass;
  frequency: number;
}

/** Sent when the flicker starts, stops or changes: what a decoder needs to know. */
export interface StimulusEvent {
  active: boolean;
  /**
   * Wall-clock milliseconds (Unix epoch) of the frame the flicker started on.
   * Every slot's phase is zero at that moment.
   */
  onset: number;
  targets: StimulusTarget[];
  /** Measured refresh rate of the display, or 0 while still unknown. */
  refreshHz: number;
}

export type StimulusListener = (event: StimulusEvent) => void;

/** Frames timed before the refresh rate is reported. */
const REFRESH_SAMPLE = 40;

/**
 * SSVEP stimulus: flickers the marker of each contextual action, each at
 * its own frequency. Nothing else flickers, and flickering never changes
 * focus or selection.
 *
 * It runs only while it is both switched on and armed. Arming is the
 * caller's decision (the eyes have chosen something to act on); until then
 * the screen is still.
 *
 * Brightness is recomputed on every animation frame from the time since
 * onset, so the frequencies hold on any display. The marker of a slot with
 * no action in it stays dark: there is nothing there to choose.
 */
export class StimulusController {
  private config: StimulusConfig = { enabled: false, frequencies: [...DEFAULT_FREQUENCIES], depth: 0.85 };
  private listeners = new Set<StimulusListener>();
  private frame = 0;
  private startedAt = 0;
  private onset = 0;
  private frames = 0;
  private refreshHz = 0;
  private armed = false;

  constructor(private focus: FocusManager) {}

  configure(config: StimulusConfig): void {
    const wasRunning = this.running;
    const changed = config.frequencies.join() !== this.config.frequencies.join();
    this.config = config;
    this.apply(wasRunning, changed);
  }

  /** Lets the flicker run (or stops it) without touching the user's setting. */
  setArmed(armed: boolean): void {
    if (armed === this.armed) return;
    const wasRunning = this.running;
    this.armed = armed;
    this.apply(wasRunning, false);
  }

  get running(): boolean {
    return this.config.enabled && this.armed;
  }

  private apply(wasRunning: boolean, changed: boolean): void {
    if (this.running && (!wasRunning || changed)) this.start();
    else if (!this.running && wasRunning) this.halt();
  }

  subscribe(listener: StimulusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** What flickers, and at what rate. */
  targets(): StimulusTarget[] {
    return COMPASS.slice(0, SLOT_COUNT).map((position, index) => ({
      id: slotId(index + 1),
      position,
      frequency: this.config.frequencies[index] ?? DEFAULT_FREQUENCIES[index],
    }));
  }

  stop(): void {
    const wasRunning = this.running;
    this.config = { ...this.config, enabled: false };
    if (wasRunning) this.halt();
  }

  private start(): void {
    cancelAnimationFrame(this.frame);
    this.frames = 0;
    this.refreshHz = 0;
    this.frame = requestAnimationFrame((now) => {
      this.startedAt = now;
      this.onset = performance.timeOrigin + now;
      this.emit(true);
      this.step(now);
    });
  }

  private halt(): void {
    cancelAnimationFrame(this.frame);
    this.focus.clearStimulus();
    this.emit(false);
  }

  private step = (now: number): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.step);
    const elapsed = now - this.startedAt;

    this.targets().forEach((target, index) => {
      const lit = this.focus.has(target.id) && !this.focus.get(target.id)?.disabled;
      this.focus.setStimulus(
        stimulusId(index + 1),
        lit,
        lit ? this.config.depth * flickerLevel(target.frequency, elapsed) : 0,
      );
    });

    // Tell the decoder what the display can actually do, once it is known.
    if (++this.frames === REFRESH_SAMPLE && elapsed > 0) {
      this.refreshHz = Math.round(((REFRESH_SAMPLE - 1) * 1000) / elapsed);
      this.emit(true);
    }
  };

  private emit(active: boolean): void {
    const event: StimulusEvent = { active, onset: this.onset, targets: this.targets(), refreshHz: this.refreshHz };
    for (const listener of [...this.listeners]) listener(event);
  }
}
