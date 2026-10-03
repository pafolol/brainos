export type SoundEvent = "navigate" | "select" | "back" | "open" | "close" | "notification" | "detect" | "bump";

interface Tone {
  /** Hz; a second value glides to it. */
  frequency: [number, number?];
  durationMs: number;
  type: OscillatorType;
  gain: number;
  delayMs?: number;
}

/**
 * Placeholder sounds, synthesised so the app ships without audio assets.
 * To use recorded sounds, map events to files in `samples` instead.
 */
const SYNTH: Record<SoundEvent, Tone[]> = {
  navigate: [{ frequency: [620, 760], durationMs: 45, type: "sine", gain: 0.12 }],
  select: [
    { frequency: [520], durationMs: 70, type: "triangle", gain: 0.18 },
    { frequency: [780], durationMs: 110, type: "triangle", gain: 0.16, delayMs: 55 },
  ],
  back: [{ frequency: [460, 300], durationMs: 110, type: "sine", gain: 0.16 }],
  open: [
    { frequency: [330, 660], durationMs: 220, type: "sine", gain: 0.16 },
    { frequency: [990], durationMs: 180, type: "sine", gain: 0.07, delayMs: 120 },
  ],
  close: [{ frequency: [660, 300], durationMs: 200, type: "sine", gain: 0.14 }],
  notification: [
    { frequency: [880], durationMs: 90, type: "sine", gain: 0.14 },
    { frequency: [1175], durationMs: 160, type: "sine", gain: 0.12, delayMs: 100 },
  ],
  detect: [
    { frequency: [392], durationMs: 90, type: "triangle", gain: 0.16 },
    { frequency: [523], durationMs: 90, type: "triangle", gain: 0.16, delayMs: 80 },
    { frequency: [784], durationMs: 220, type: "triangle", gain: 0.16, delayMs: 160 },
  ],
  bump: [{ frequency: [140, 110], durationMs: 70, type: "sine", gain: 0.14 }],
};

export class SoundManager {
  private context: AudioContext | null = null;
  private muted = false;
  private volume = 0.5;
  /** Optional recorded replacements: event -> audio file URL. */
  samples: Partial<Record<SoundEvent, string>> = {};

  configure(options: { muted: boolean; volume: number }): void {
    this.muted = options.muted;
    this.volume = Math.min(1, Math.max(0, options.volume));
  }

  play(event: SoundEvent): void {
    if (this.muted || this.volume === 0) return;
    const sample = this.samples[event];
    if (sample) {
      const audio = new Audio(sample);
      audio.volume = this.volume;
      void audio.play().catch(() => undefined);
      return;
    }
    const context = this.ensureContext();
    if (!context) return;
    for (const tone of SYNTH[event]) this.synth(context, tone);
  }

  private ensureContext(): AudioContext | null {
    try {
      this.context ??= new AudioContext();
      // Browsers keep audio suspended until the first user gesture.
      if (this.context.state === "suspended") void this.context.resume().catch(() => undefined);
      return this.context;
    } catch {
      return null;
    }
  }

  private synth(context: AudioContext, tone: Tone): void {
    const start = context.currentTime + (tone.delayMs ?? 0) / 1000;
    const end = start + tone.durationMs / 1000;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const [from, to] = tone.frequency;

    oscillator.type = tone.type;
    oscillator.frequency.setValueAtTime(from, start);
    if (to) oscillator.frequency.exponentialRampToValueAtTime(to, end);

    const peak = tone.gain * this.volume;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  }
}

export const sound = new SoundManager();
