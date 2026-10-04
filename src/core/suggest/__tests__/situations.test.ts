import { describe, expect, it } from "vitest";
import { EMPTY_SESSION } from "../../agent/sessionState";
import { browserMoves, browserSituation } from "../../../modules/browser/situation";
import type { CodeView } from "../../../modules/code/contexts";
import { codeSituation } from "../../../modules/code/situation";
import { filesMoves, filesSituation } from "../../../modules/files/situation";
import { homeSituation } from "../../../modules/home/situation";
import { terminalMoves, terminalSituation } from "../../../modules/terminal/situation";

const accepts = (moves: { id: string; accepts(arg: string): boolean }[], id: string, arg: string) =>
  moves.find((move) => move.id === id)!.accepts(arg);

describe("what each module tells the model, and what it lets it do", () => {
  it("Browser opens only https pages, and searches only for words", () => {
    const opened: string[] = [];
    const moves = browserMoves((url) => opened.push(url));
    expect(accepts(moves, "open_url", "https://tauri.app")).toBe(true);
    expect(accepts(moves, "open_url", "http://tauri.app")).toBe(false);
    expect(accepts(moves, "open_url", "javascript:alert(1)")).toBe(false);
    expect(accepts(moves, "open_url", "file:///etc/passwd")).toBe(false);
    expect(accepts(moves, "search", "https://evil.example")).toBe(false);
    moves.find((move) => move.id === "search")!.run("eye tracking");
    expect(opened).toEqual(["https://en.wikipedia.org/wiki/Special:Search?search=eye%20tracking"]);
    expect(browserSituation("https://tauri.app", [], ["Tauri"])).toContain("Open page: https://tauri.app");
    expect(browserSituation(null, [], ["Tauri"])).toContain("start page");
  });

  it("Files opens only what the folder lists, or the folder above", () => {
    const listing = {
      path: "/home/me/docs",
      parent: "/home/me",
      entries: [{ name: "a.txt", path: "/home/me/docs/a.txt", isDir: false, size: 1, modified: null }],
    };
    const moves = filesMoves(listing, () => undefined);
    expect(accepts(moves, "open", "/home/me/docs/a.txt")).toBe(true);
    expect(accepts(moves, "open", "/home/me")).toBe(true);
    expect(accepts(moves, "open", "/etc/passwd")).toBe(false);
    expect(filesSituation(listing)).toContain("/home/me/docs/a.txt");
  });

  it("Terminal runs only commands the shell knows", () => {
    const help = ["help   list commands", "open <module>   open an app"];
    const moves = terminalMoves(help, () => undefined);
    expect(accepts(moves, "run", "open brain")).toBe(true);
    expect(accepts(moves, "run", "rm -rf /")).toBe(false);
    expect(terminalSituation([{ kind: "input", text: "help" }], help)).toContain("% help");
  });

  it("Home names the apps and what was opened", () => {
    const text = homeSituation([{ id: "code", name: "Code", description: "Build pages" }], ["code"], 9);
    expect(text).toContain("code (Code: Build pages)");
    expect(text).toContain("newest first: code");
  });

  it("Code says what is pointed at, and nothing while the assistant is busy", () => {
    const view: CodeView = {
      availability: { available: true, detail: "" } as CodeView["availability"],
      connecting: false,
      agentName: "Agent",
      projectName: "site",
      hasProjects: true,
      hasEarlierSessions: false,
      testCommand: null,
      session: { ...EMPTY_SESSION, status: "tests_failed", lastTest: { passed: false, summary: "2 failed", output: "" } },
    };
    const heading = { id: "code.preview.el.0", tag: "h1", text: "Welcome", selector: "body>h1", rect: { left: 0, top: 0, width: 1, height: 1 } };
    expect(codeSituation(view, [heading], null)).toContain("Checks: 2 failed");
    expect(codeSituation(view, [heading], heading)).toContain('pointing at the <h1> element with the text "Welcome"');
    expect(codeSituation({ ...view, session: { ...view.session, status: "working" } }, [], null)).toBeNull();
    expect(codeSituation({ ...view, projectName: null }, [], null)).toBeNull();
  });
});
