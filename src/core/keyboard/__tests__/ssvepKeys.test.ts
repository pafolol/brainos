import { describe, expect, it } from "vitest";
import { DEFAULT_FREQUENCIES, frequencyProblems } from "../../stimulus/ssvep";
import {
  SIX_FREQUENCIES,
  calibrationPlan,
  cellsAt,
  isGroup,
  keyboardFrequencies,
  keysOf,
  pathAfter,
  predictiveCells,
  ssvepTree,
  type KeyNode,
  type SsvepTargets,
} from "../ssvepKeys";

const SIZES: SsvepTargets[] = [4, 6];

/** Every path that ends on a key, with the key. */
function leaves(tree: KeyNode[], targets: SsvepTargets, path: number[] = []): { path: number[]; id: string }[] {
  return cellsAt(tree, path, targets).flatMap((cell, index) => {
    if (!cell) return [];
    if (isGroup(cell)) return leaves(tree, targets, [...path, index]);
    return cell.kind === "back" ? [] : [{ path: [...path, index], id: cell.id }];
  });
}

describe("the SSVEP key tree", () => {
  it.each(SIZES)("reaches every letter, space and delete exactly once with %i cells", (targets) => {
    const ids = leaves(ssvepTree(targets), targets).map((leaf) => leaf.id);
    for (const letter of "abcdefghijklmnñopqrstuvwxyz") expect(ids.filter((id) => id === `key:${letter}`)).toHaveLength(1);
    for (const id of ["key: ", "key:\b", "key:.", "key:,", "key:?", "keyboard.accent", "keyboard.shift"]) {
      expect(ids).toContain(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(SIZES)("never shows more cells than flicker, and keeps Back last inside a group (%i)", (targets) => {
    const tree = ssvepTree(targets);
    const visit = (cells: KeyNode[], depth: number) => {
      // Below the top, the last cell is Back's.
      expect(cells.length).toBeLessThanOrEqual(depth === 0 ? targets : targets - 1);
      for (const cell of cells) if (isGroup(cell)) visit(cell.cells, depth + 1);
    };
    visit(tree, 0);
    expect(cellsAt(tree, [], targets)).toHaveLength(targets);
    expect(cellsAt(tree, [0], targets)[targets - 1]).toMatchObject({ kind: "back" });
    expect(cellsAt(tree, [], targets).some((cell) => cell && !isGroup(cell) && cell.kind === "back")).toBe(false);
  });

  it("takes three looks a letter with four cells and two with six", () => {
    const depth = (targets: SsvepTargets) =>
      leaves(ssvepTree(targets), targets).find((leaf) => leaf.id === "key:m")?.path.length;
    expect(depth(4)).toBe(3);
    expect(depth(6)).toBe(2);
  });

  it("shows a group as the keys inside it", () => {
    const [first] = ssvepTree(4);
    expect(keysOf(first).map((key) => key.value).join("")).toBe("abcdefghi");
  });

  it("returns to the top after a key, goes up one for Back and stays for Delete", () => {
    expect(pathAfter([1, 2], { id: "key:a", kind: "text", value: "a" })).toEqual([]);
    expect(pathAfter([1, 2], { id: "keyboard.group.back", kind: "back" })).toEqual([1]);
    expect(pathAfter([3], { id: "key:\b", kind: "backspace" })).toEqual([3]);
  });

  it("gives each cell a frequency a decoder can tell from the others", () => {
    expect(keyboardFrequencies(4, DEFAULT_FREQUENCIES)).toEqual(DEFAULT_FREQUENCIES);
    expect(keyboardFrequencies(6, DEFAULT_FREQUENCIES)).toBe(SIX_FREQUENCIES);
    expect(frequencyProblems(SIX_FREQUENCIES)).toEqual([]);
  });

  it("puts the likeliest letters one to a cell when predicting, and keeps a way to every key", () => {
    const ids = (cells: (KeyNode | null)[]) => cells.map((cell) => (cell && !isGroup(cell) ? cell.id : null));
    expect(ids(predictiveCells(["e", " ", "a", "o", "s"], 6))).toEqual([
      "key:e", "key: ", "key:a", "key:o", "key:\b", "keyboard.ssvep.all",
    ]);
    expect(ids(predictiveCells(["e", " ", "a", "o"], 4))).toEqual(["key:e", "key: ", "key:a", "keyboard.ssvep.all"]);
    // Too few guesses leave cells empty; the fixed ones stay where they are.
    expect(ids(predictiveCells(["e"], 4))).toEqual(["key:e", null, null, "keyboard.ssvep.all"]);
  });

  it("calibrates on every cell once a round, and on a look at none", () => {
    const plan = calibrationPlan(6, 3);
    expect(plan).toHaveLength(21);
    for (let round = 0; round < 3; round++) {
      const looks = plan.slice(round * 7, round * 7 + 7);
      expect(looks.filter((look) => look === null)).toHaveLength(1);
      expect(looks.filter((look) => look !== null).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    }
    // The order is not the same every time, so it cannot be learned.
    const orders = new Set(Array.from({ length: 8 }, () => calibrationPlan(4, 1).join()));
    expect(orders.size).toBeGreaterThan(1);
  });
});
