import type { BrainCommand } from "../commands";
import type { Dispatch, InputAdapter } from "../InputEngine";

/** Standard-mapping button indices. */
const BUTTONS: Record<number, BrainCommand> = {
  0: { type: "SELECT" }, // A / Cross
  1: { type: "BACK" }, // B / Circle
  9: { type: "HOME" }, // Start
  16: { type: "HOME" }, // Guide
  12: { type: "MOVE_UP" },
  13: { type: "MOVE_DOWN" },
  14: { type: "MOVE_LEFT" },
  15: { type: "MOVE_RIGHT" },
};

const STICK_THRESHOLD = 0.6;
const REPEAT_DELAY_MS = 380;
const REPEAT_INTERVAL_MS = 140;

/** Polls the Gamepad API and emits the same commands as every other source. */
export class GamepadAdapter implements InputAdapter {
  readonly id = "controller";
  private dispatch: Dispatch | null = null;
  private frame = 0;
  /** key -> time the next repeat may fire */
  private held = new Map<string, number>();

  start(dispatch: Dispatch): void {
    this.dispatch = dispatch;
    this.frame = requestAnimationFrame(this.poll);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.held.clear();
    this.dispatch = null;
  }

  private fire(key: string, active: boolean, command: BrainCommand, now: number, repeat: boolean): void {
    if (!active) {
      this.held.delete(key);
      return;
    }
    const next = this.held.get(key);
    if (next === undefined) {
      this.held.set(key, now + REPEAT_DELAY_MS);
      this.dispatch?.(command, "controller");
    } else if (repeat && now >= next) {
      this.held.set(key, now + REPEAT_INTERVAL_MS);
      this.dispatch?.(command, "controller");
    }
  }

  private poll = (now: number): void => {
    this.frame = requestAnimationFrame(this.poll);
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      for (const [index, command] of Object.entries(BUTTONS)) {
        const button = pad.buttons[Number(index)];
        const isMove = command.type.startsWith("MOVE_");
        this.fire(`${pad.index}:b${index}`, button?.pressed ?? false, command, now, isMove);
      }
      const [x = 0, y = 0] = pad.axes;
      this.fire(`${pad.index}:left`, x < -STICK_THRESHOLD, { type: "MOVE_LEFT" }, now, true);
      this.fire(`${pad.index}:right`, x > STICK_THRESHOLD, { type: "MOVE_RIGHT" }, now, true);
      this.fire(`${pad.index}:up`, y < -STICK_THRESHOLD, { type: "MOVE_UP" }, now, true);
      this.fire(`${pad.index}:down`, y > STICK_THRESHOLD, { type: "MOVE_DOWN" }, now, true);
    }
  };
}
