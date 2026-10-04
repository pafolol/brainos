import { describe, expect, it } from "vitest";
import { DwellKey } from "../dwellKey";
import { compactLayout, effectiveKeySize, largeLayout } from "../layout";
import { acceptWord, applyPress, currentWord, finishedWord, predict, startsSentence, wordToLearn } from "../text";

/** Feeds the key one frame every 16 ms and counts the presses. */
function run(key: DwellKey, attending: (time: number) => boolean, fromMs: number, toMs: number) {
  let presses = 0;
  let last = key.update(attending(fromMs), fromMs);
  for (let now = fromMs + 16; now <= toMs; now += 16) {
    last = key.update(attending(now), now);
    if (last.pressed) presses++;
  }
  return { presses, last };
}

const make = () => new DwellKey({ dwellMs: 600, toleranceMs: 250 });

describe("DwellKey", () => {
  it("ignores a glance", () => {
    const glance = run(make(), (t) => t < 300, 0, 1200);
    expect(glance.presses).toBe(0);
    expect(glance.last.tracking).toBe(false);
  });

  it("presses once after the wait, however long the stare", () => {
    const stare = run(make(), () => true, 0, 5000);
    expect(stare.presses).toBe(1);
    expect(stare.last.spent).toBe(true);
    expect(stare.last.progress).toBe(0);
  });

  it("keeps the wait through a look away shorter than the tolerance", () => {
    // 400 ms on, 150 ms off (a sample on the next key), then back.
    const flicker = run(make(), (t) => t < 400 || t > 550, 0, 900);
    expect(flicker.presses).toBe(1);
  });

  it("loses the wait when attention is gone longer than the tolerance", () => {
    const key = make();
    run(key, (t) => t < 400, 0, 800);
    // Back again: the wait starts from nothing.
    const again = run(key, () => true, 800, 1300);
    expect(again.presses).toBe(0);
    expect(again.last.progress).toBeLessThan(1);
  });

  it("types a double letter only after looking away and back", () => {
    const key = make();
    const first = run(key, (t) => t < 1000, 0, 1400);
    const second = run(key, () => true, 1400, 2100);
    expect(first.presses + second.presses).toBe(2);
  });
});

describe("text editing", () => {
  it("finds the word being typed", () => {
    expect(currentWord("hola qu")).toBe("qu");
    expect(currentWord("¿qué")).toBe("qué");
    expect(currentWord("hola ")).toBe("");
  });

  it("knows where a sentence starts", () => {
    expect(startsSentence("")).toBe(true);
    expect(startsSentence("Hola. ")).toBe(true);
    expect(startsSentence("¿")).toBe(true);
    expect(startsSentence("hola ")).toBe(false);
    expect(startsSentence("3.")).toBe(false);
  });

  it("replaces the partial word with the chosen one, keeping a typed capital", () => {
    expect(acceptWord("tengo ham", "hambre")).toBe("tengo hambre ");
    expect(acceptWord("Qu", "quiero")).toBe("Quiero ");
    expect(acceptWord("", "hola")).toBe("Hola ");
    expect(acceptWord("hola. ", "necesito")).toBe("hola. Necesito ");
  });

  it("puts a mark against the word an accepted prediction left a space after", () => {
    expect(applyPress("hola ", { kind: "text", value: "," })).toBe("hola, ");
    expect(applyPress("hola", { kind: "text", value: "?" })).toBe("hola?");
    expect(applyPress("hola ", { kind: "text", value: "¿" })).toBe("hola ¿");
  });

  it("types plain text exactly as pressed", () => {
    expect(applyPress("cd ", { kind: "text", value: "." }, true)).toBe("cd .");
  });

  it("deletes one character, however it is encoded", () => {
    expect(applyPress("año", { kind: "backspace" })).toBe("añ");
    expect(applyPress("ok 👍", { kind: "backspace" })).toBe("ok ");
    expect(applyPress("", { kind: "backspace" })).toBe("");
  });

  it("reports the word a separator finishes", () => {
    expect(finishedWord("tengo sed", { kind: "text", value: " " })).toBe("sed");
    expect(finishedWord("tengo sed", { kind: "text", value: "x" })).toBeNull();
    expect(finishedWord("a", { kind: "text", value: " " })).toBeNull();
    expect(finishedWord("", { kind: "word", word: "agua" })).toBe("agua");
  });

  it("remembers a name with its capital, but not a sentence's first word", () => {
    expect(wordToLearn("Quiero", "Quiero")).toBe("quiero");
    expect(wordToLearn("Pablo", "hola Pablo")).toBe("Pablo");
    expect(wordToLearn("OK", "OK")).toBe("OK");
  });
});

describe("predict", () => {
  const base = ["de", "que", "quiero", "más", "mamá", "hola"];

  it("completes the word being typed, most common first", () => {
    expect(predict("qu", {}, 4, base)).toEqual(["que", "quiero"]);
  });

  it("matches without accents or case", () => {
    expect(predict("Ma", {}, 4, base)).toEqual(["más", "mamá"]);
  });

  it("puts the user's own words first", () => {
    expect(predict("qu", { queso: 1 }, 4, base)).toEqual(["queso", "que", "quiero"]);
    expect(predict("qu", { quiero: 2 }, 4, base)[0]).toBe("quiero");
  });

  it("does not offer what is already typed", () => {
    expect(predict("hola", {}, 4, base)).toEqual([]);
  });

  it("offers the likeliest words between words", () => {
    expect(predict("tengo ", {}, 2, base)).toEqual(["de", "que"]);
  });
});

describe("layout", () => {
  it("fills every row of the compact keys to 11 columns", () => {
    for (const page of ["letters", "symbols"] as const) {
      for (const extra of [true, false]) {
        const rows = compactLayout(page, extra).bands[1].rows;
        for (const row of rows) expect(row.reduce((sum, key) => sum + (key.span ?? 1), 0)).toBe(11);
      }
    }
  });

  it("shows six large tiles, whether a group is open or not", () => {
    for (const page of ["letters", "symbols"] as const) {
      for (const open of [null, 0, 5]) {
        const tiles = largeLayout(page, open, true).bands[1].rows.flat();
        expect(tiles).toHaveLength(6);
      }
    }
  });

  it("picks large keys for an unmeasured or rough webcam on auto", () => {
    expect(effectiveKeySize("auto", "webcam", null)).toBe("large");
    expect(effectiveKeySize("auto", "webcam", 150)).toBe("large");
    expect(effectiveKeySize("auto", "webcam", 40)).toBe("compact");
    // Physical pixels: 100 on a 2x display is 50 CSS px.
    expect(effectiveKeySize("auto", "webcam", 100, 2)).toBe("compact");
    expect(effectiveKeySize("auto", "external", null)).toBe("compact");
    expect(effectiveKeySize("large", "external", null)).toBe("large");
  });
});
