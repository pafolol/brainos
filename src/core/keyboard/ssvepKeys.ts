import { ACCENT, BACKSPACE, BACK_ID, SHIFT, SPACE_ID, texts, type KeySpec } from "./layout";

/**
 * The keyboard as an SSVEP decoder can type on it. A decoder tells a handful
 * of flicker frequencies apart, not thirty keys, so the keys are a tree:
 * every cell on screen flickers at its own frequency, looking at a group
 * opens it, and its cells flicker in turn, down to single keys.
 *
 * As data, like `layout.ts`: the component draws it and the tests check that
 * every key can be reached.
 */

/**
 * How many cells flicker at once. Four use the frequencies of the action
 * markers and take three looks a letter; six take two looks, with
 * frequencies closer together for the decoder to tell apart.
 */
export type SsvepTargets = 4 | 6;

/** Cells that open when their group is chosen. */
export interface KeyGroup {
  cells: KeyNode[];
}

export type KeyNode = KeySpec | KeyGroup;

export function isGroup(node: KeyNode): node is KeyGroup {
  return "cells" in node;
}

/**
 * Six frequencies 1.5 Hz apart, none the double of another. All are whole
 * multiples of 0.25 Hz, so over a 4 s window their references are orthogonal.
 */
export const SIX_FREQUENCIES: readonly number[] = [8, 9.5, 11, 12.5, 14, 15.5];

/** The frequency of each cell: the action markers' own four, or the six. */
export function keyboardFrequencies(targets: SsvepTargets, slotFrequencies: readonly number[]): readonly number[] {
  return targets === 4 ? slotFrequencies.slice(0, 4) : SIX_FREQUENCIES;
}

/** Focus-target id of a cell. Cells keep their id whatever they show, so what flickers never changes. */
export function ssvepCellId(index: number): string {
  return `keyboard.ssvep.${index + 1}`;
}

const group = (cells: KeyNode[]): KeyGroup => ({ cells });
const SPACE: KeySpec = { id: SPACE_ID, kind: "space" };
const BACK: KeySpec = { id: BACK_ID, kind: "back" };

/**
 * The top row of the tree, alphabetical so a letter can be found without
 * searching. Below the top, a group holds one cell fewer than flicker: the
 * last cell is Back. Letters, space, delete and a few marks, and nothing
 * else: every extra key is one more thing flickering or one more look.
 */
export function ssvepTree(targets: SsvepTargets): KeyNode[] {
  if (targets === 4) {
    const thirds = (letters: string) => group([0, 3, 6].map((at) => group(texts(letters.slice(at, at + 3)))));
    return [
      thirds("abcdefghi"),
      thirds("jklmnñopq"),
      thirds("rstuvwxyz"),
      group([SPACE, BACKSPACE, group([group(texts(".,?")), ACCENT, SHIFT])]),
    ];
  }
  return [
    ...["abcde", "fghij", "klmnñ", "opqrs", "tuvwx"].map((letters) => group(texts(letters))),
    group([...texts("yz"), SPACE, BACKSPACE, group([...texts(".,?"), ACCENT, SHIFT])]),
  ];
}

/** The group a path of choices leads to; an empty path is the top. */
function groupAt(tree: KeyNode[], path: readonly number[]): KeyNode[] {
  let cells = tree;
  for (const index of path) {
    const node = cells[index];
    if (!node || !isGroup(node)) break;
    cells = node.cells;
  }
  return cells;
}

/**
 * What each of the `targets` cells shows after the choices in `path`: the
 * open group's cells, then empty ones (null), with Back last once inside a group.
 */
export function cellsAt(tree: KeyNode[], path: readonly number[], targets: SsvepTargets): (KeyNode | null)[] {
  const cells: (KeyNode | null)[] = [...groupAt(tree, path)];
  while (cells.length < targets) cells.push(null);
  if (path.length > 0) cells[targets - 1] = BACK;
  return cells;
}

/** Focus-target-style id of the cell that opens every key, when the top shows predicted letters. */
export const ALL_KEYS_ID = "keyboard.ssvep.all";
const ALL_KEYS: KeySpec = { id: ALL_KEYS_ID, kind: "group" };

/**
 * The top of the keyboard when it predicts: the likeliest next letters, one
 * to a cell and likeliest first, so the expected letter takes one look
 * instead of two or three. The last cell opens the whole tree for any other
 * key, and with six cells Delete has one too. `letters` uses " " for a space.
 */
export function predictiveCells(letters: readonly string[], targets: SsvepTargets): (KeyNode | null)[] {
  const fixed: KeySpec[] = targets === 6 ? [BACKSPACE, ALL_KEYS] : [ALL_KEYS];
  const room = targets - fixed.length;
  const likely: (KeyNode | null)[] = letters
    .slice(0, room)
    .map((letter) => (letter === " " ? SPACE : texts(letter)[0]));
  while (likely.length < room) likely.push(null);
  return [...likely, ...fixed];
}

/**
 * The looks of a calibration run, in order: the index of the cell to look
 * at, or null for a look at no cell (the middle of the screen), which tells
 * the decoder what the cells score when none is being looked at. Each round
 * has every cell once, in a new order, and one look at none.
 */
export function calibrationPlan(targets: SsvepTargets, rounds: number, random: () => number = Math.random): (number | null)[] {
  const plan: (number | null)[] = [];
  for (let round = 0; round < rounds; round++) {
    const looks: (number | null)[] = [...Array.from({ length: targets }, (_, index) => index), null];
    for (let i = looks.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [looks[i], looks[j]] = [looks[j], looks[i]];
    }
    plan.push(...looks);
  }
  return plan;
}

/** One set of frequencies that flicker together, calibrated as a whole. */
export interface FrequencySet {
  label: string;
  targets: SsvepTargets;
  frequencies: readonly number[];
  /** Times each key is looked at. */
  rounds: number;
}

/**
 * Every frequency BrainOS flickers: the four of the action markers, which
 * the four-key keyboard shares, and the six of the six-key keyboard. A
 * decoder tells a frequency from the others shown with it, so each set is
 * calibrated on its own and gets its own threshold.
 */
export function calibrationSets(slotFrequencies: readonly number[]): FrequencySet[] {
  return [
    { label: "The four actions and four keys", targets: 4, frequencies: slotFrequencies.slice(0, 4), rounds: 3 },
    { label: "The six keys", targets: 6, frequencies: SIX_FREQUENCIES, rounds: 2 },
  ];
}

/** Every key under a node, in order: what a group's cell shows. */
export function keysOf(node: KeyNode): KeySpec[] {
  return isGroup(node) ? node.cells.flatMap(keysOf) : [node];
}

/**
 * Where the keyboard is after a key is pressed. Back goes up one group and
 * Delete stays, so several letters can go one after another; anything else
 * returns to the top for the next letter.
 */
export function pathAfter(path: readonly number[], key: KeySpec): number[] {
  if (key.kind === "back") return path.slice(0, -1);
  if (key.kind === "backspace") return [...path];
  return [];
}
