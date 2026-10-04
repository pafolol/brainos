import type { Move } from "../../core/suggest/types";

/** How much of the screen the suggestions are told about. */
const TAIL = 12;

/** What the user is doing in the terminal, for the suggestion model. */
export function terminalSituation(lines: { kind: string; text: string }[], help: string[]): string {
  return [
    "Module: Terminal. A simulated shell that runs only these commands:",
    ...help,
    "On screen, oldest first:",
    ...lines.slice(-TAIL).map((line) => (line.kind === "input" ? `% ${line.text}` : line.text)),
    "Suggest commands worth running next.",
  ].join("\n");
}

export function terminalMoves(help: string[], run: (command: string) => void): Move[] {
  // The first word of each line of help is a command the shell knows.
  const known = help.map((line) => line.split(/\s+/)[0]);
  return [
    {
      id: "run",
      describe: "runs one command; arg is the whole command line",
      accepts: (arg) => known.includes(arg.trim().split(/\s+/)[0]),
      run,
    },
  ];
}
