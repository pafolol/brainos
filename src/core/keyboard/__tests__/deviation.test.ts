import { describe, expect, it } from "vitest";
import { pickTarget, type Candidate } from "../../focus/spatial";
import { AimCorrection } from "../../gaze/aim";
import { DwellKey } from "../dwellKey";
import { SPACE_ID, compactLayout, groupId, groupOf, keyId, largeLayout, placeKeys, type KeySize } from "../layout";

/**
 * Typing with eyes whose aim is off.
 *
 * A simulated user looks at the centre of each key in turn, and the tracker
 * reports where they look plus:
 *
 *   - a constant offset (`biasPx`): an eye that turns (strabismus), or a
 *     calibration that has slid since it was made;
 *   - a slow wander (`wanderPx`, correlated over a few hundred ms), what is
 *     left after the tracker's own fixation filter;
 *   - a little white jitter.
 *
 * The samples then go through what BrainOS does with real ones: the aim
 * correction (`AimCorrection`, learning from kept presses), the Intent
 * Engine's smoothing, the hit-test (`pickTarget`) and each key's dwell. The keys are where the page puts
 * them in the Keyboard module at 1920x1080 (`placeKeys`, checked against the
 * page to the pixel).
 */

/** The keyboard's area in the Keyboard module at 1920x1080, measured on the page. */
const AREA = { left: 77, top: 293, width: 1766, height: 605 };
const REM = 16;
const FRAME_MS = 1000 / 60;
const SAMPLE_MS = 1000 / 30;
/** The Intent Engine's fixed smoothing. */
const SMOOTHING = 0.8;
/** Snap radius for trackers without a measured accuracy. */
const SNAP_PX = 24;
const DWELL = { dwellMs: 1000, toleranceMs: 300 };
/** The Aim screen: how long the dot is shown, and how much of the start is left out. */
const AIM_MS = 2000;
const AIM_SETTLE_MS = 500;
/** Give up on a key the eyes cannot get to fire. */
const TIMEOUT_MS = 8000;

const PHRASE = "hola tengo hambre quiero agua por favor necesito ayuda gracias";

interface Condition {
  biasPx: number;
  wanderPx: number;
}

interface Setup {
  size: KeySize;
  /** Learn the aim from kept presses (`AimCorrection`). */
  learnAim: boolean;
  /** Aim first: stare at one point for 2 s before typing. */
  aimFirst?: boolean;
}

/** Deterministic randomness, so the numbers are the same on every run. */
function random(seed: number) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}

/** The keys to look at, in order, to type one character. */
function pathFor(char: string, size: KeySize): string[] {
  if (char === " ") return [SPACE_ID];
  const id = keyId(char);
  if (size === "compact") return [id];
  return [groupId(groupOf(id, "letters") ?? 0), id];
}

function candidatesFor(size: KeySize, openGroup: number | null): Candidate[] {
  const layout = size === "large" ? largeLayout("letters", openGroup, true) : compactLayout("letters", true);
  return placeKeys(layout, AREA, REM).map(({ spec, rect }) => ({ id: spec.id, rect }));
}

interface Result {
  accuracy: number;
  secondsPerChar: number;
}

function simulate(setup: Setup, condition: Condition, seed = 1): Result {
  const rng = random(seed);
  // The offset points one way for the whole session, as a turned eye does.
  const angle = rng.uniform() * 2 * Math.PI;
  const bias = { x: Math.cos(angle) * condition.biasPx, y: Math.sin(angle) * condition.biasPx * 0.5 };
  const wander = { x: 0, y: 0 };
  const keep = Math.exp(-SAMPLE_MS / 250);
  /** One sample from the tracker, for an eye looking at `aim`. */
  const sample = (aim: { x: number; y: number }) => {
    wander.x = wander.x * keep + Math.sqrt(1 - keep * keep) * condition.wanderPx * rng.normal();
    wander.y = wander.y * keep + Math.sqrt(1 - keep * keep) * condition.wanderPx * rng.normal();
    return { x: aim.x + bias.x + wander.x + rng.normal() * 4, y: aim.y + bias.y + wander.y + rng.normal() * 4 };
  };

  const dwells = new Map<string, DwellKey>();
  const aimCorrection = new AimCorrection();
  let smoothed: { x: number; y: number } | null = null;
  let gazeTarget: string | null = null;
  let now = 0;
  let nextSample = 0;

  if (setup.aimFirst) {
    // As the Aim screen does: a dot in the middle, the first half second
    // (the eyes getting there) left out, the rest averaged.
    const dot = { x: AREA.left + AREA.width / 2, y: AREA.top + AREA.height / 2 };
    const seen = { x: 0, y: 0 };
    let n = 0;
    for (let t = 0; t < AIM_MS; t += SAMPLE_MS) {
      const raw = sample({ x: dot.x + rng.normal() * 8, y: dot.y + rng.normal() * 8 });
      if (t < AIM_SETTLE_MS) continue;
      seen.x += raw.x;
      seen.y += raw.y;
      n++;
    }
    aimCorrection.aimAt({ x: seen.x / n, y: seen.y / n }, dot);
    now += AIM_MS;
  }

  let correct = 0;
  let typed = 0;
  let correctMs = 0;

  for (const char of PHRASE) {
    const path = pathFor(char, setup.size);
    let openGroup: number | null = null;
    let ok = true;
    const started = now;

    for (const intended of path) {
      let candidates = candidatesFor(setup.size, openGroup);
      const rect = candidates.find((c) => c.id === intended)?.rect;
      if (!rect) throw new Error(`no key ${intended}`);
      // Where the user aims: the key's centre, give or take their own scatter.
      const aim = {
        x: rect.left + rect.width / 2 + rng.normal() * 8,
        y: rect.top + rect.height / 2 + rng.normal() * 8,
      };

      let pressed: string | null = null;
      // Where the gaze rested on each key while it filled, for learning the aim.
      const rested = new Map<string, { x: number; y: number; n: number }>();
      const deadline = now + TIMEOUT_MS;
      while (pressed === null && now < deadline) {
        now += FRAME_MS;
        if (now >= nextSample) {
          nextSample += SAMPLE_MS;
          const raw = sample(aim);
          const corrected = setup.learnAim ? aimCorrection.apply(raw) : raw;
          smoothed = smoothed
            ? {
                x: smoothed.x * SMOOTHING + corrected.x * (1 - SMOOTHING),
                y: smoothed.y * SMOOTHING + corrected.y * (1 - SMOOTHING),
              }
            : corrected;
          gazeTarget = pickTarget(candidates, smoothed.x, smoothed.y, SNAP_PX);
          if (gazeTarget) {
            const sum = rested.get(gazeTarget) ?? { x: 0, y: 0, n: 0 };
            rested.set(gazeTarget, { x: sum.x + smoothed.x, y: sum.y + smoothed.y, n: sum.n + 1 });
          }
        }
        for (const { id } of candidates) {
          let dwell = dwells.get(id);
          if (!dwell) {
            if (id !== gazeTarget) continue;
            dwell = new DwellKey(DWELL);
            dwells.set(id, dwell);
          }
          const step = dwell.update(id === gazeTarget, now);
          if (step.pressed && pressed === null) pressed = id;
          if (!step.tracking) dwells.delete(id);
        }
      }

      if (pressed !== intended) {
        ok = false;
        break;
      }
      // Kept: the user meant this key and looked at its centre.
      const sum = rested.get(pressed);
      if (setup.learnAim && sum && sum.n > 0) {
        aimCorrection.learn(
          { x: sum.x / sum.n, y: sum.y / sum.n },
          { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        );
      }
      // Opening a group swaps the tiles; the dwells of the old ones end.
      if (pressed.startsWith("keyboard.group.")) {
        openGroup = Number(pressed.slice("keyboard.group.".length)) - 1;
        candidates = candidatesFor(setup.size, openGroup);
        dwells.clear();
      }
    }

    typed++;
    if (ok) {
      correct++;
      correctMs += now - started;
    }
    // A wrong key, or none: the next character starts from the groups again.
    dwells.clear();
  }

  return { accuracy: correct / typed, secondsPerChar: correct ? correctMs / correct / 1000 : Infinity };
}

/** Several sessions, each with its own direction of offset. */
function average(setup: Setup, condition: Condition, sessions = 6): Result {
  const results = Array.from({ length: sessions }, (_, i) => simulate(setup, condition, i + 1));
  const correct = results.filter((r) => Number.isFinite(r.secondsPerChar));
  return {
    accuracy: results.reduce((sum, r) => sum + r.accuracy, 0) / results.length,
    secondsPerChar: correct.reduce((sum, r) => sum + r.secondsPerChar, 0) / Math.max(1, correct.length),
  };
}

const SETUPS = {
  compact: { size: "compact", learnAim: false },
  "compact, learning": { size: "compact", learnAim: true },
  large: { size: "large", learnAim: false },
  "large, learning": { size: "large", learnAim: true },
  "aimed, compact": { size: "compact", learnAim: true, aimFirst: true },
  "aimed, large": { size: "large", learnAim: true, aimFirst: true },
} satisfies Record<string, Setup>;

const pct = (value: number) => `${Math.round(value * 100)}%`.padStart(5);

// Hundreds of simulated seconds of typing: a busy machine needs more than
// the default five.
describe("typing with deviated eyes (simulation)", { timeout: 30_000 }, () => {
  it("prints accuracy and speed across offsets and wander", () => {
    const rows: string[] = [];
    for (const wanderPx of [15, 40, 70]) {
      for (const biasPx of [0, 50, 100, 150, 250]) {
        const cells = Object.entries(SETUPS).map(([, setup]) => {
          const r = average(setup, { biasPx, wanderPx });
          return `${pct(r.accuracy)} ${r.secondsPerChar.toFixed(1).padStart(4)}s`;
        });
        rows.push(
          `wander ${String(wanderPx).padStart(2)}px  offset ${String(biasPx).padStart(3)}px | ${cells.join(" | ")}`,
        );
      }
    }
    console.log(
      [
        `characters right, seconds per right character`,
        `                             | ${Object.keys(SETUPS).join(" | ")}`,
        ...rows,
      ].join("\n"),
    );
  });

  it("types everything with a steady, well-aimed gaze", () => {
    for (const setup of Object.values(SETUPS)) expect(average(setup, { biasPx: 0, wanderPx: 15 }).accuracy).toBe(1);
  });

  it("learns an offset larger than half a compact key", () => {
    // Half a compact key is 75 px across: unlearned, most letters go astray.
    const condition = { biasPx: 150, wanderPx: 40 };
    expect(average(SETUPS.compact, condition).accuracy).toBeLessThan(0.4);
    expect(average(SETUPS["compact, learning"], condition).accuracy).toBeGreaterThan(0.85);
  });

  it("keeps large keys usable when the aim is off by a compact key and more", () => {
    for (const wanderPx of [15, 40, 70]) {
      expect(average(SETUPS["large, learning"], { biasPx: 250, wanderPx }).accuracy).toBeGreaterThan(0.75);
    }
  });

  it("types after aiming, however far off the eyes start", () => {
    for (const wanderPx of [15, 40]) {
      expect(average(SETUPS["aimed, compact"], { biasPx: 250, wanderPx }).accuracy).toBeGreaterThan(0.9);
      expect(average(SETUPS["aimed, large"], { biasPx: 250, wanderPx }).accuracy).toBeGreaterThan(0.95);
    }
  });
});
