import { SLOT_COUNT, slotId } from "../context/types";

/**
 * SSVEP layout. The four contextual actions are listed, with their names, in
 * a row at the bottom of the screen: that row is for reading. Each action
 * also has a marker at one compass point of the screen, in the action's
 * colour: that marker is for looking at. It flickers at its own frequency,
 * and looking at it makes the visual cortex oscillate at that frequency,
 * which is what the decoder picks up. Keeping the markers as far apart as
 * the screen allows keeps them out of each other's way in peripheral vision,
 * and keeping the names off them means nobody has to read a flickering label.
 *
 * Slot 1 is north, then west, south, east.
 */
export const COMPASS = ["N", "W", "S", "E"] as const;
export type Compass = (typeof COMPASS)[number];

/**
 * A common four-class set: inside the band where the response is strongest,
 * far enough apart to tell from one another, and none is the double of
 * another, so a harmonic of one is never mistaken for a different slot.
 */
export const DEFAULT_FREQUENCIES: readonly number[] = [8, 10, 12, 15];

export const MIN_FREQUENCY = 6;
export const MAX_FREQUENCY = 20;

/** How far a reported frequency may be from a slot's and still mean that slot, in Hz. */
export const FREQUENCY_TOLERANCE = 0.5;

/** Colour of each slot, shared by its entry in the row and its marker. */
export const SLOT_COLORS: readonly string[] = ["#0a84ff", "#ffd60a", "#30d158", "#ff375f"];

/** Which way to look for each slot. */
export const SLOT_ARROWS: readonly string[] = ["↑", "←", "↓", "→"];

const STIMULUS_PREFIX = "context-stimulus-";

/** Focus-target id of the marker that flickers for a slot (1-based position). */
export function stimulusId(position: number): string {
  return `${STIMULUS_PREFIX}${position}`;
}

export function isStimulusId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(STIMULUS_PREFIX));
}

/**
 * The rest between choosing an option and the flicker for the options it
 * opened: long enough for the eyes to leave the marker they were on, and for
 * a decoder not to read the last answer into the new question.
 */
export const RESUME_COOLDOWN_MS = 1000;

export interface ArmingInput {
  /** What the actions apply to. */
  entityId: string | null;
  now: number;
}

/**
 * Decides when the markers flicker.
 *
 *  1. Nothing flickers until the eyes have selected something on purpose
 *     (see the selection mode).
 *  2. After a selection there is a pause for reading the actions. A marker
 *     that flickered at once would pull the eyes off the row before the
 *     user knew which colour they wanted.
 *  3. Then the markers flicker until an action is chosen.
 *
 * Choosing an action, or the selection changing by other means, ends it:
 * every choice starts with a new selection. The exception is a choice that
 * opens more options for the same selection (More, a confirmation, a menu):
 * the markers rest for a moment and flicker again, without being announced.
 */
export class Arming {
  private armed = false;
  /** Resumed for further options: the wait is a rest, not something to announce. */
  private quiet = false;
  /** What was selected when the markers were armed. */
  private forEntity: string | null = null;
  private startsAt = 0;

  /**
   * The eyes selected something. `entityId` is what the actions now apply
   * to; `readMs` is how long to leave for reading them first.
   */
  select(entityId: string | null, now: number, readMs = 0): void {
    this.armed = true;
    this.quiet = false;
    this.forEntity = entityId;
    this.startsAt = now + Math.max(0, readMs);
  }

  /** The choice just made opened more options for the same selection. */
  resume(entityId: string | null, now: number, cooldownMs = RESUME_COOLDOWN_MS): void {
    this.select(entityId, now, cooldownMs);
    this.quiet = true;
  }

  /** Whether the markers should be flickering right now. */
  update({ entityId, now }: ArmingInput): boolean {
    // The selection changed under it: these are another thing's actions now.
    if (this.armed && entityId !== this.forEntity) this.armed = false;
    return this.armed && now >= this.startsAt;
  }

  /** True during the pause for reading, before the flicker starts. */
  reading(now: number): boolean {
    return this.armed && now < this.startsAt;
  }

  /** True while the wait should be announced: after a selection, not before further options. */
  announcing(now: number): boolean {
    return this.reading(now) && !this.quiet;
  }

  /** An action was chosen, or the screen changed. */
  cancel(): void {
    this.armed = false;
  }

  /** When the flicker is due to start, while it is still waiting; else null. */
  startsAfter(now: number): number | null {
    return this.reading(now) ? this.startsAt : null;
  }
}

/** Compass point of an action slot (1-based position). */
export function compassOf(position: number): Compass | null {
  return COMPASS[position - 1] ?? null;
}

/** Slot position (1-based) for "N", "w", 3, "3"…, or null. */
export function positionOf(value: unknown): number | null {
  if (typeof value === "string") {
    const index = COMPASS.indexOf(value.trim().toUpperCase() as Compass);
    if (index >= 0) return index + 1;
    if (!/^\d+$/.test(value.trim())) return null;
  }
  const position = Number(value);
  return Number.isInteger(position) && position >= 1 && position <= SLOT_COUNT ? position : null;
}

/**
 * Which slot flickers at (about) this frequency. The nearest slot wins, and
 * only within the tolerance: a frequency between two slots means neither.
 */
export function slotForFrequency(frequency: number, frequencies: readonly number[]): number | null {
  let best: number | null = null;
  let distance = FREQUENCY_TOLERANCE;
  frequencies.slice(0, SLOT_COUNT).forEach((candidate, index) => {
    const gap = Math.abs(candidate - frequency);
    if (gap <= distance && (best === null || gap < distance)) {
      best = index + 1;
      distance = gap;
    }
  });
  return best;
}

/** Focus-target id of the slot a detection at this frequency points at. */
export function targetForFrequency(frequency: number, frequencies: readonly number[]): string | null {
  const position = slotForFrequency(frequency, frequencies);
  return position === null ? null : slotId(position);
}

/**
 * Brightness of a stimulus `elapsedMs` after onset, from 0 (off) to 1.
 *
 * Sampling a sine at whatever moment a frame is drawn, instead of switching
 * on and off every N frames, is what lets any frequency be shown on any
 * display: the frequency no longer has to divide the refresh rate.
 */
export function flickerLevel(frequency: number, elapsedMs: number): number {
  return 0.5 * (1 - Math.cos((2 * Math.PI * frequency * elapsedMs) / 1000));
}

/** Frequencies a decoder cannot tell apart, or that sit on each other's harmonics. */
export function frequencyProblems(frequencies: readonly number[]): string[] {
  const problems: string[] = [];
  for (let a = 0; a < frequencies.length; a++) {
    for (let b = a + 1; b < frequencies.length; b++) {
      const [low, high] = [frequencies[a], frequencies[b]].sort((x, y) => x - y);
      const pair = `${COMPASS[a]} and ${COMPASS[b]}`;
      if (high - low < 2 * FREQUENCY_TOLERANCE) problems.push(`${pair} are too close to tell apart`);
      else if (Math.abs(high - 2 * low) < FREQUENCY_TOLERANCE) problems.push(`${pair}: one is double the other`);
    }
  }
  return problems;
}
