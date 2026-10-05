import { SLOT_COUNT, slotId } from "../context/types";
import type { FocusManager } from "../focus/FocusManager";
import { COMPASS, DEFAULT_FREQUENCIES, FREQUENCY_TOLERANCE, flickerLevel, stimulusId } from "./ssvep";

export interface StimulusConfig {
  enabled: boolean;
  /** Flicker frequency of each action slot in Hz, in slot order (N, W, S, E). */
  frequencies: number[];
  /** How strongly the slots flicker, from 0 (not at all) to 1 (full contrast). */
  depth: number;
}

export interface StimulusTarget {
  /** What this stimulus stands for: an action slot, or a target a screen presents. */
  id: string;
  /** Where it is: a slot's compass point, or the number of a presented target. */
  position: string;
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
 * A screen that is itself operated by SSVEP (the keyboard) presents its own
 * targets instead: those flicker for as long as they are presented, whatever
 * the setting, and the markers wait.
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
  private presented: StimulusTarget[] | null = null;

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

  /**
   * Flickers these focus targets, each at its frequency, in place of the
   * action markers; null hands the flicker back to the markers. Presenting
   * again restarts the flicker, with a new onset.
   */
  present(targets: StimulusTarget[] | null): void {
    const wasRunning = this.running;
    this.presented = targets;
    if (this.running) this.start();
    else if (wasRunning) this.halt();
  }

  get running(): boolean {
    return this.presented !== null || (this.config.enabled && this.armed);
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
    if (this.presented) return this.presented;
    return COMPASS.slice(0, SLOT_COUNT).map((position, index) => ({
      id: slotId(index + 1),
      position,
      frequency: this.config.frequencies[index] ?? DEFAULT_FREQUENCIES[index],
    }));
  }

  /**
   * The target flickering at (about) this frequency right now. The nearest
   * wins, and only within the tolerance: a frequency between two means neither.
   */
  targetAt(frequency: number): string | null {
    let best: string | null = null;
    let distance = FREQUENCY_TOLERANCE;
    for (const target of this.targets()) {
      const gap = Math.abs(target.frequency - frequency);
      if (gap <= distance && (best === null || gap < distance)) {
        best = target.id;
        distance = gap;
      }
    }
    return best;
  }

  /** What a decoder that has just connected needs to know. */
  status(): StimulusEvent {
    return { active: this.running, onset: this.onset, targets: this.targets(), refreshHz: this.refreshHz };
  }

  stop(): void {
    const wasRunning = this.running;
    this.config = { ...this.config, enabled: false };
    if (wasRunning) this.halt();
  }

  private start(): void {
    cancelAnimationFrame(this.frame);
    // Whatever flickered before may not be among the targets now.
    this.focus.clearStimulus();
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

    const own = this.presented !== null;
    this.targets().forEach((target, index) => {
      const lit = this.focus.has(target.id) && !this.focus.get(target.id)?.disabled;
      this.focus.setStimulus(
        // An action flickers on its marker; a presented target flickers itself.
        own ? target.id : stimulusId(index + 1),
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
    const event: StimulusEvent = { ...this.status(), active };
    for (const listener of [...this.listeners]) listener(event);
  }
}
