import type { Move } from "./types";

/** A request in plain words, handed to the module's assistant. */
export function askMove(send: (text: string) => void): Move {
  return {
    id: "ask",
    describe: "asks the assistant to make a change; arg is the request, the same words as the label",
    accepts: (arg) => arg.trim().length > 1,
    run: send,
  };
}
