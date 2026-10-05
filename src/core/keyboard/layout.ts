import { KeyboardPolicy } from "../intent/policies";

/**
 * What the on-screen keyboard shows, as data: the component draws it, and
 * the deviation simulation (`__tests__/deviation.test.ts`) aims at it, so
 * both work on the same keys in the same places.
 */

/** Which page of keys is showing. */
export type KeyPage = "letters" | "symbols";

/**
 * Compact: every key at once, 11 columns. Large: six big groups, and a
 * letter takes two looks (its group, then the letter), for eyes or trackers
 * whose aim is off by more than a compact key.
 */
export type KeySize = "compact" | "large";

export type KeyKind =
  | "text"
  | "word"
  | "backspace"
  | "space"
  | "shift"
  | "accent"
  | "page"
  | "pause"
  | "extra"
  /** Large keys: opens a group. */
  | "group"
  /** Large keys: back from an open group. */
  | "back";

export interface KeySpec {
  /** Focus-target id; `key:<text>` for keys that type text. */
  id: string;
  kind: KeyKind;
  /** The text a `text` key types; the index of a `word` or `group` key. */
  value?: string;
  /** Columns it spans. */
  span?: number;
}

/** A band of keys on a grid of its own. */
export interface Band {
  /** Words: a short row of predictions. Keys: fills what is left. Controls: a short row at the bottom. */
  role: "words" | "keys" | "controls";
  columns: number;
  rows: KeySpec[][];
}

export interface KeyboardLayout {
  bands: Band[];
}

/** Focus-target id of a key that types `text`. */
export function keyId(text: string): string {
  return `${KeyboardPolicy.PREFIX}${text}`;
}

const text = (value: string): KeySpec => ({ id: keyId(value), kind: "text", value });
export const texts = (values: string): KeySpec[] => Array.from(values).map(text);

export const BACKSPACE: KeySpec = { id: keyId("\b"), kind: "backspace" };
export const SPACE_ID = keyId(" ");
export const SHIFT: KeySpec = { id: "keyboard.shift", kind: "shift" };
export const ACCENT: KeySpec = { id: "keyboard.accent", kind: "accent" };
const PAGE: KeySpec = { id: "keyboard.symbols", kind: "page" };
const PAUSE: KeySpec = { id: "keyboard.pause", kind: "pause" };
export const EXTRA_ID = "keyboard.extra";
export const BACK_ID = "keyboard.group.back";

export function wordId(index: number): string {
  return `keyboard.word.${index + 1}`;
}

export function groupId(index: number): string {
  return `keyboard.group.${index + 1}`;
}

const WORDS: Band = {
  role: "words",
  columns: 4,
  rows: [[0, 1, 2, 3].map((i) => ({ id: wordId(i), kind: "word" as const, value: String(i) }))],
};

/** Every key at once: QWERTY with ñ, on 11 columns. */
export function compactLayout(page: KeyPage, extra: boolean): KeyboardLayout {
  const rows: KeySpec[][] =
    page === "letters"
      ? [
          [...texts("qwertyuiop"), BACKSPACE],
          [...texts("asdfghjklñ"), ACCENT],
          [SHIFT, ...texts("zxcvbnm,.?")],
        ]
      : [[...texts("1234567890"), BACKSPACE], texts("@#%&*-_+=/:"), texts("¿()\"';!~,.?")];
  rows.push([
    { ...PAUSE, span: 2 },
    { id: SPACE_ID, kind: "space", span: extra ? 6 : 8 },
    PAGE,
    ...(extra ? [{ id: EXTRA_ID, kind: "extra" as const, span: 2 }] : []),
  ]);
  return { bands: [WORDS, { role: "keys", columns: 11, rows }] };
}

/**
 * The six groups of the large keys, five keys each, alphabetical so they can
 * be found without searching. The symbols page also holds the accent and
 * shift, which have no room among the letters.
 */
export const LARGE_GROUPS: Record<KeyPage, KeySpec[][]> = {
  letters: [texts("abcde"), texts("fghij"), texts("klmnñ"), texts("opqrs"), texts("tuvwx"), texts("yz,.?")],
  symbols: [
    texts("12345"),
    texts("67890"),
    texts("@/:-_"),
    texts("¿!;()"),
    texts("#%&*+"),
    [...texts("=\"'"), ACCENT, SHIFT],
  ],
};

/** Six large tiles: the groups, or the open group's five keys and Back. */
export function largeLayout(page: KeyPage, openGroup: number | null, extra: boolean): KeyboardLayout {
  const tiles: KeySpec[] =
    openGroup === null
      ? LARGE_GROUPS[page].map((_, i) => ({ id: groupId(i), kind: "group" as const, value: String(i) }))
      : [...LARGE_GROUPS[page][openGroup], { id: BACK_ID, kind: "back" }];
  const controls: KeySpec[] = [
    PAUSE,
    BACKSPACE,
    { id: SPACE_ID, kind: "space", span: extra ? 2 : 3 },
    PAGE,
    ...(extra ? [{ id: EXTRA_ID, kind: "extra" as const }] : []),
  ];
  return {
    bands: [
      WORDS,
      { role: "keys", columns: 3, rows: [tiles.slice(0, 3), tiles.slice(3, 6)] },
      { role: "controls", columns: 6, rows: [controls] },
    ],
  };
}

/** The group of the large keys that holds a key, on a page. */
export function groupOf(id: string, page: KeyPage): number | null {
  const index = LARGE_GROUPS[page].findIndex((group) => group.some((key) => key.id === id));
  return index >= 0 ? index : null;
}

/** Sizes of the bands, in rem; the stylesheet (`.gaze-keyboard`) uses the same. */
export const BAND_REM = { gap: 0.7, words: 5.2, controls: 6 } as const;

export interface PlacedKey {
  spec: KeySpec;
  rect: { left: number; top: number; width: number; height: number };
}

/**
 * Where each key lands inside `area` (px), as the stylesheet lays it out:
 * bands stacked with a gap, short bands at their fixed height, the keys
 * band taking the rest, each band an even grid. Used to aim at keys without
 * a page, and checked against the page in development.
 */
export function placeKeys(
  layout: KeyboardLayout,
  area: { left: number; top: number; width: number; height: number },
  rem: number,
): PlacedKey[] {
  const gap = BAND_REM.gap * rem;
  const fixed = (role: Band["role"]) =>
    role === "words" ? BAND_REM.words * rem : role === "controls" ? BAND_REM.controls * rem : 0;
  const flexible = layout.bands.filter((b) => b.role === "keys").length;
  const used = layout.bands.reduce((sum, b) => sum + fixed(b.role), 0) + gap * (layout.bands.length - 1);
  const keysHeight = (area.height - used) / Math.max(1, flexible);

  const placed: PlacedKey[] = [];
  let top = area.top;
  for (const band of layout.bands) {
    const height = band.role === "keys" ? keysHeight : fixed(band.role);
    const rowHeight = (height - gap * (band.rows.length - 1)) / band.rows.length;
    const columnWidth = (area.width - gap * (band.columns - 1)) / band.columns;
    band.rows.forEach((row, r) => {
      let column = 0;
      for (const spec of row) {
        const span = spec.span ?? 1;
        placed.push({
          spec,
          rect: {
            left: area.left + column * (columnWidth + gap),
            top: top + r * (rowHeight + gap),
            width: span * columnWidth + (span - 1) * gap,
            height: rowHeight,
          },
        });
        column += span;
      }
    });
    top += height + gap;
  }
  return placed;
}

/**
 * A webcam calibration this accurate (CSS px) gets compact keys on "auto":
 * well under half a compact key, so the eyes land on the key they mean.
 */
export const ACCURATE_PX = 60;

/**
 * The key size to show. "auto" picks large keys for the webcam unless its
 * calibration measured an error under `ACCURATE_PX`; other trackers (a
 * Tobii, a pointer) get compact keys.
 */
export function effectiveKeySize(
  setting: KeySize | "auto",
  source: string,
  accuracyPx: number | null,
  devicePixelRatio = 1,
): KeySize {
  if (setting !== "auto") return setting;
  if (source !== "webcam") return "compact";
  return accuracyPx !== null && accuracyPx / Math.max(1, devicePixelRatio) <= ACCURATE_PX ? "compact" : "large";
}
