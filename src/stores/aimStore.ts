import { create } from "zustand";
import { AimCorrection, type Point } from "../core/gaze/aim";

interface AimState {
  /** What is subtracted from every gaze point right now, in px. */
  offset: Point;
  /** The Aim screen is showing: nothing should be pressed by the eyes. */
  aiming: boolean;
}

/** The correction for where the user's eyes really point; see `core/gaze/aim.ts`. */
export const useAim = create<AimState>(() => ({ offset: { x: 0, y: 0 }, aiming: false }));

const correction = new AimCorrection();
const publish = () => useAim.setState({ offset: correction.current });

export const aim = {
  apply: (point: Point): Point => correction.apply(point),
  /** A press the user kept: see `AimCorrection.learn`. */
  learn(seen: Point, target: Point): void {
    correction.learn(seen, target);
    publish();
  },
  /** The user stared at `target`: see `AimCorrection.aimAt`. */
  aimAt(seen: Point, target: Point): void {
    correction.aimAt(seen, target);
    publish();
  },
  reset(): void {
    correction.reset();
    publish();
  },
  setAiming(aiming: boolean): void {
    useAim.setState({ aiming });
  },
};
