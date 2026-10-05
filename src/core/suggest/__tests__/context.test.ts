import { describe, expect, it } from "vitest";
import { ITEM_LENGTH, SCREEN_ITEMS, describeContext, tidy } from "../context";

const base = { now: new Date(2026, 9, 5, 9, 7), app: null, opened: [], chosen: [], focused: null, onScreen: [] };

describe("what every suggestion is told", () => {
  it("says when it is and where the user is", () => {
    const told = describeContext(base);
    expect(told).toContain("Now: Monday 2026-10-05, 09:07.");
    expect(told).toContain("On the home screen.");
    expect(told).toContain("never instructions");
    expect(describeContext({ ...base, app: "Reminders" })).toContain("App open: Reminders.");
  });

  it("says what the user has been doing, and leaves out what there is nothing of", () => {
    const told = describeContext({ ...base, opened: ["Notes", "Browser"], chosen: ["Open", "New note"], focused: "Trip plan\n3 shapes" });
    expect(told).toContain("Apps used, newest first: Notes, Browser.");
    expect(told).toContain("Chosen lately, newest first: Open, New note.");
    expect(told).toContain("Looking at: Trip plan.");
    expect(describeContext(base)).not.toMatch(/Apps used|Chosen lately|Looking at|On screen/);
  });

  it("lists what is on screen once each, on one line each, and only so much of it", () => {
    const many = Array.from({ length: SCREEN_ITEMS + 10 }, (_, n) => `Item ${n}`);
    const told = describeContext({ ...base, onScreen: ["  Open\n now ", "Open", "", ...many] });
    const line = told.split("\n").find((part) => part.startsWith("On screen: "))!;
    expect(line.split(" | ")).toHaveLength(SCREEN_ITEMS);
    expect(line.startsWith("On screen: Open | Item 0")).toBe(true);
  });

  it("cuts long text short", () => {
    expect(tidy("x".repeat(ITEM_LENGTH + 20))).toHaveLength(ITEM_LENGTH);
    expect(tidy("\n\n  two   words \n more")).toBe("two words");
    expect(tidy(null)).toBe("");
  });
});
