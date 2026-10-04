import { describe, expect, it } from "vitest";
import { GazeSelection } from "../selection";

const make = () => new GazeSelection({ dwellMs: 900, timeoutMs: 15000 });

describe("selecting with the eyes", () => {
  it("selects nothing while selecting is off, however long the eyes rest", () => {
    const selection = make();
    expect(selection.update(false, "heading", 0)).toEqual({ candidate: null, selected: null, expired: false });
    expect(selection.update(false, "heading", 60_000).selected).toBeNull();
    expect(selection.nextCheck()).toBeNull();
  });

  it("selects the thing the eyes rest on for the full wait", () => {
    const selection = make();
    expect(selection.update(true, null, 0).candidate).toBeNull();
    expect(selection.update(true, "heading", 100)).toMatchObject({ candidate: "heading", selected: null });
    expect(selection.nextCheck()).toBe(1000);
    expect(selection.update(true, "heading", 999).selected).toBeNull();
    expect(selection.update(true, "heading", 1000)).toEqual({ candidate: null, selected: "heading", expired: false });
  });

  it("starts the wait again when the eyes move to something else", () => {
    const selection = make();
    selection.update(true, "heading", 0);
    expect(selection.update(true, "image", 800)).toMatchObject({ candidate: "image", selected: null });
    expect(selection.update(true, "image", 1000).selected).toBeNull();
    expect(selection.update(true, "image", 1700).selected).toBe("image");
  });

  it("a glance away and back starts over: only an unbroken rest selects", () => {
    const selection = make();
    selection.update(true, "heading", 0);
    selection.update(true, null, 500);
    selection.update(true, "heading", 600);
    expect(selection.update(true, "heading", 1000).selected).toBeNull();
    expect(selection.update(true, "heading", 1500).selected).toBe("heading");
  });

  it("gives up after a while with nothing looked at, but never while resting on something", () => {
    const selection = make();
    selection.update(true, null, 0);
    expect(selection.nextCheck()).toBe(15000);
    expect(selection.update(true, null, 14999).expired).toBe(false);
    expect(selection.update(true, null, 15000).expired).toBe(true);

    const patient = make();
    patient.update(true, null, 0);
    expect(patient.update(true, "heading", 14900)).toMatchObject({ candidate: "heading", expired: false });
    expect(patient.update(true, "heading", 15100).expired).toBe(false);
    expect(patient.update(true, "heading", 15800).selected).toBe("heading");
  });

  it("uses a new wait as soon as the setting changes", () => {
    const selection = make();
    selection.update(true, "heading", 0);
    selection.configure({ dwellMs: 2000 });
    expect(selection.update(true, "heading", 1000).selected).toBeNull();
    expect(selection.update(true, "heading", 2000).selected).toBe("heading");
  });
});
