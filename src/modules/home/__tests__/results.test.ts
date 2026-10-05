import { describe, expect, it } from "vitest";
import { appResults, searchModules, type Searchable } from "../results";

const result = (id: string) => ({ id, title: id, open: () => undefined });

const modules: Searchable[] = [
  { id: "notes", name: "Notes", description: "Boards for notes and diagrams", search: async () => ["a", "b", "c", "d"].map(result) },
  { id: "files", name: "Reminders", description: "Tasks, lists and dates", search: () => [] },
  { id: "broken", name: "Broken", search: () => { throw new Error("no"); } },
  { id: "late", name: "Late", search: () => Promise.reject(new Error("no")) },
  { id: "off", name: "Notes two", enabled: false, search: () => [result("x")] },
  { id: "plain", name: "Plain notes" },
];

describe("the home screen's search", () => {
  it("finds apps by name or description, disabled ones left out, three at most", () => {
    const opened: string[] = [];
    const found = appResults(modules, "notes", (id) => opened.push(id));
    expect(found.map((r) => r.id)).toEqual(["notes", "plain"]);
    expect(found[0]).toMatchObject({ title: "Notes", detail: "Boards for notes and diagrams" });
    found[1].open();
    expect(opened).toEqual(["plain"]);

    const many = ["a", "b", "c", "d"].map((id) => ({ id, name: `App ${id}` }));
    expect(appResults(many, "app", () => undefined)).toHaveLength(3);
  });

  it("asks every module that searches, keeps three each, and drops empty and failing ones", async () => {
    const groups = await searchModules(modules, "anything");
    expect(groups.map((g) => [g.id, g.label, g.results.map((r) => r.id)])).toEqual([["notes", "Notes", ["a", "b", "c"]]]);
  });
});
