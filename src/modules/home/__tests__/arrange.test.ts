import { describe, expect, it } from "vitest";
import { arrange, columnsFor, moveTo } from "../arrange";

const apps = ["code", "files", "store", "settings"].map((id) => ({ id }));
const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("the home screen's order", () => {
  it("is the registry's until the user arranges it", () => {
    expect(ids(arrange(apps, [], []))).toEqual(["code", "files", "store", "settings"]);
  });

  it("follows the saved order, with apps it does not mention at the end", () => {
    expect(ids(arrange(apps, ["store", "gone", "code"], []))).toEqual(["store", "code", "files", "settings"]);
  });

  it("leaves hidden apps out", () => {
    expect(ids(arrange(apps, ["store"], ["files"]))).toEqual(["store", "code", "settings"]);
  });

  it("moves a tile into another's place and shifts the ones between", () => {
    expect(moveTo(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", "a")).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], "b", "b")).toEqual(["a", "b", "c", "d"]);
    expect(moveTo(["a", "b"], "a", "nowhere")).toEqual(["a", "b"]);
  });

  it("lays tiles out two rows deep unless told how many go in a row", () => {
    expect(columnsFor(8, 0)).toBe(4);
    expect(columnsFor(9, 0)).toBe(5);
    expect(columnsFor(3, 0)).toBe(3);
    expect(columnsFor(9, 3)).toBe(3);
    expect(columnsFor(2, 6)).toBe(2);
  });
});
