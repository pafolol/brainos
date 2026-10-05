import { describe, expect, it } from "vitest";
import { SECTION_LIST, sectionsMatching } from "../sections";

describe("searching settings", () => {
  it("keeps every section for an empty query", () => {
    expect(sectionsMatching("")).toEqual(SECTION_LIST.map((s) => s.id));
  });

  it("finds a section by its label", () => {
    expect(sectionsMatching("sound")).toEqual(["sound"]);
  });

  it("finds a section by what is inside it", () => {
    expect(sectionsMatching("volume")).toEqual(["sound"]);
    expect(sectionsMatching("openai")).toEqual(["agent"]);
    expect(sectionsMatching("hidden apps")).toEqual(["home"]);
  });

  it("can find more than one, in the tabs' order", () => {
    expect(sectionsMatching("calibrate")).toEqual(["bci", "eye"]);
  });

  it("finds nothing for words no section has", () => {
    expect(sectionsMatching("zzz")).toEqual([]);
  });
});
