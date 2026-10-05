/**
 * The live signal, kept only to be drawn: the EEG a decoder passes on.
 * Nothing here decides anything; BrainOS still acts on a decoder's
 * detections, never on this.
 *
 * Plain ring buffers rather than a store: they change tens of times a second
 * and are read by a canvas on its own animation frames.
 */

/** Seconds of signal kept, which is what a strip shows from edge to edge. */
export const WAVE_SECONDS = 3;

/** One signal over the last few seconds, oldest first. */
export class Trace {
  private values: Float32Array;
  private next = 0;
  private count = 0;

  constructor(
    readonly name: string,
    capacity: number,
  ) {
    this.values = new Float32Array(Math.max(1, capacity));
  }

  push(value: number): void {
    this.values[this.next] = value;
    this.next = (this.next + 1) % this.values.length;
    this.count = Math.min(this.count + 1, this.values.length);
  }

  get capacity(): number {
    return this.values.length;
  }

  /** The values held, oldest first. */
  read(): number[] {
    const out: number[] = [];
    const start = (this.next - this.count + this.values.length) % this.values.length;
    for (let i = 0; i < this.count; i++) out.push(this.values[(start + i) % this.values.length]);
    return out;
  }
}

/** A group of signals drawn together, and when it last heard anything. */
export interface Waves {
  traces: Trace[];
  /** `performance.now()` of the last sample, 0 if none yet. */
  heardAt: number;
}

export const eegWaves: Waves = { traces: [], heardAt: 0 };

/** A decoder never needs to send more than this; anything larger is not what it claims to be. */
const MAX_CHANNELS = 16;
const MAX_SAMPLES = 500;
const MAX_RATE = 1000;

/**
 * A stretch of EEG from a decoder, for drawing:
 *   { "eeg": { "rate": 50, "channels": ["Pz", "PO7", "Oz", "PO8"], "samples": [[µV, µV, µV, µV], …] } }
 * Rows are moments in time, oldest first, one value per channel.
 */
export function receiveEeg(message: Record<string, unknown>): void {
  const eeg = message.eeg as { rate?: unknown; channels?: unknown; samples?: unknown } | null;
  if (typeof eeg !== "object" || eeg === null) return;
  const { rate, channels, samples } = eeg;
  if (typeof rate !== "number" || !(rate > 0 && rate <= MAX_RATE)) return;
  if (!Array.isArray(channels) || channels.length === 0 || channels.length > MAX_CHANNELS) return;
  if (!Array.isArray(samples) || samples.length > MAX_SAMPLES) return;

  const names = channels.map((name) => String(name).slice(0, 12));
  const capacity = Math.round(rate * WAVE_SECONDS);
  const same =
    eegWaves.traces.length === names.length &&
    eegWaves.traces.every((trace, i) => trace.name === names[i] && trace.capacity === capacity);
  if (!same) eegWaves.traces = names.map((name) => new Trace(name, capacity));

  for (const row of samples) {
    if (!Array.isArray(row) || row.length !== names.length) continue;
    row.forEach((value, i) => eegWaves.traces[i].push(typeof value === "number" && Number.isFinite(value) ? value : 0));
  }
  eegWaves.heardAt = performance.now();
}
