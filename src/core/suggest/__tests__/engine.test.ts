import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuggestionEngine } from "../SuggestionEngine";
import type { Move, Situation } from "../types";

const reply = (...items: [move: string, arg: string, label: string][]) =>
  JSON.stringify({ suggestions: items.map(([move, arg, label]) => ({ move, arg, label })) });

function setup(answer: string | null = reply(["open", "a.txt", "Open a.txt"])) {
  const ran: string[] = [];
  const open: Move = {
    id: "open",
    describe: "opens a file in this folder",
    accepts: (arg) => arg.endsWith(".txt"),
    run: (arg) => ran.push(arg),
  };
  const state: { enabled: boolean; held: boolean; answer: string | null | Promise<string | null> } = {
    enabled: true,
    held: false,
    answer,
  };
  const ask = vi.fn(async (_instructions: string, _situation: string) => state.answer);
  const engine = new SuggestionEngine({ ask, enabled: () => state.enabled, held: () => state.held, debounceMs: 400 });
  const changes = vi.fn();
  engine.subscribe(changes);
  const situation = (text: string): Situation => ({ text, moves: [open] });
  /** Lets the debounce run out and the answer arrive. */
  const settle = () => vi.advanceTimersByTimeAsync(400);
  return { engine, ask, state, changes, situation, settle, ran };
}

describe("SuggestionEngine", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("asks once the situation has settled, and offers what the model chose", async () => {
    const { engine, ask, situation, settle, ran } = setup();
    engine.setSituation(situation("folder one"));
    engine.setSituation(situation("folder two"));
    expect(ask).not.toHaveBeenCalled();
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1]).toContain("folder two");
    expect(ask.mock.calls[0][1]).toContain("open(arg): opens a file in this folder");
    expect(engine.current().map((s) => s.label)).toEqual(["Open a.txt"]);
    engine.current()[0].run();
    expect(ran).toEqual(["a.txt"]);
  });

  it("does not ask again for a situation it has seen", async () => {
    const { engine, ask, situation, settle } = setup();
    engine.setSituation(situation("one"));
    await settle();
    engine.setSituation(situation("two"));
    await settle();
    engine.setSituation(situation("one"));
    expect(engine.current()).toHaveLength(1); // straight from the cache
    await settle();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("does not show an answer about a situation that has passed", async () => {
    const { engine, state, situation, settle } = setup();
    let finish!: (value: string) => void;
    state.answer = new Promise<string>((resolve) => (finish = resolve));
    engine.setSituation(situation("one"));
    await settle();
    engine.setSituation(null);
    finish(reply(["open", "a.txt", "Open a.txt"]));
    await settle();
    expect(engine.current()).toEqual([]);
  });

  it("holds an answer while the user is on the action bar", async () => {
    const { engine, state, changes, situation, settle } = setup();
    state.held = true;
    engine.setSituation(situation("one"));
    await settle();
    expect(engine.current()).toEqual([]);
    expect(changes).not.toHaveBeenCalled();
    state.held = false;
    engine.release();
    expect(engine.current()).toHaveLength(1);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("drops what the module would not accept", async () => {
    const { engine, situation, settle } = setup(
      reply(
        ["delete", "a.txt", "Delete a.txt"], // not a move here
        ["open", "/etc/passwd", "Open passwd"], // argument refused
        ["open", "a.txt", "A label far too long to fit on one action slot"],
        ["open", "a.txt", "Open a.txt"],
        ["open", "b.txt", "open A.TXT"], // same label again
        ["open", "c.txt", "Open c.txt"],
        ["open", "d.txt", "Open d.txt"],
        ["open", "e.txt", "Open e.txt"], // a fourth
      ),
    );
    engine.setSituation(situation("one"));
    await settle();
    expect(engine.current().map((s) => s.label)).toEqual(["Open a.txt", "Open c.txt", "Open d.txt"]);
  });

  it("survives an answer that is not what was asked for", async () => {
    const { engine, situation, settle } = setup("not json");
    engine.setSituation(situation("one"));
    await settle();
    expect(engine.current()).toEqual([]);
  });

  it("asks nothing while switched off", async () => {
    const { engine, ask, state, situation, settle } = setup();
    state.enabled = false;
    engine.setSituation(situation("one"));
    await settle();
    expect(ask).not.toHaveBeenCalled();
    expect(engine.current()).toEqual([]);
  });

  it("runs the module's current move, not the one it was first given", async () => {
    const { engine, situation, settle } = setup();
    engine.setSituation(situation("one"));
    await settle();
    const fresh: string[] = [];
    const before = engine.current();
    engine.setSituation({ text: "one", moves: [{ ...situation("one").moves[0], run: (arg) => fresh.push(arg) }] });
    expect(engine.current()).toBe(before); // nothing visible changed
    engine.current()[0].run();
    expect(fresh).toEqual(["a.txt"]);
  });
});
