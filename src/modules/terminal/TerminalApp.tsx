import { useEffect, useRef, useState } from "react";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { useFocusStore } from "../../core/focus/focusStore";
import { inputEngine } from "../../core/input/InputEngine";
import { moduleRegistry } from "../../core/modules/registry";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { system } from "../../core/system";
import { useSettings } from "../../stores/settingsStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { terminalMoves, terminalSituation } from "./situation";

interface Line {
  id: number;
  kind: "input" | "output" | "error";
  text: string;
}

const QUICK = ["help", "status", "modules", "whoami", "flicker on", "flicker off", "open brain", "clear"];

const HELP = [
  "help              list commands",
  "status            input pipeline state",
  "modules           installed apps",
  "open <module>     open an app",
  "flicker on|off    start or stop the SSVEP flicker",
  "whoami            current user and machine",
  "echo <text>       print text",
  "clear             clear the screen",
];

/**
 * A simulated shell. It runs BrainOS commands only, never the host's; a real
 * terminal would go through the system bridge.
 */
async function execute(input: string): Promise<{ lines: string[]; error?: boolean; clear?: boolean }> {
  const [command, ...args] = input.trim().split(/\s+/);
  switch (command) {
    case "":
      return { lines: [] };
    case "help":
      return { lines: HELP };
    case "clear":
      return { lines: [], clear: true };
    case "echo":
      return { lines: [args.join(" ")] };
    case "modules":
      return { lines: moduleRegistry.list().map((m) => `${m.id.padEnd(10)} ${m.description ?? m.name}`) };
    case "whoami": {
      const info = await system.getSystemInfo();
      return { lines: [`${info.username}@${info.hostname}`, `${info.platform} ${info.arch} ${info.osVersion}`.trim()] };
    }
    case "status": {
      const focus = useFocusStore.getState();
      const { socket } = useTelemetry.getState();
      const settings = useSettings.getState();
      return {
        lines: [
          `focused      ${focus.focusedId ?? "none"}`,
          `gaze target  ${focus.gazeTargetId ?? "none"}`,
          `stimulus     ${settings.stimulus.enabled ? `on, ${settings.stimulus.frequencies.join(" / ")} Hz` : "off"}`,
          `socket       ${socket.state}${socket.endpoint ? ` at ${socket.endpoint}` : ""}, ${socket.clients} client(s)`,
        ],
      };
    }
    case "flicker":
      if (args[0] !== "on" && args[0] !== "off") return { lines: ["usage: flicker on|off"], error: true };
      useSettings.getState().patch("stimulus", { enabled: args[0] === "on" });
      return { lines: [`SSVEP flicker ${args[0]}`] };
    case "open":
      if (!args[0] || !moduleRegistry.get(args[0])) {
        return { lines: [`open: no module named "${args[0] ?? ""}". Try "modules".`], error: true };
      }
      // Through the Input Engine, like every other source.
      setTimeout(() => inputEngine.dispatch({ type: "OPEN", target: args[0] }, "api"), 250);
      return { lines: [`opening ${args[0]}…`] };
    default:
      return { lines: [`${command}: command not found. Try "help".`], error: true };
  }
}

let lineId = 0;

export default function TerminalApp() {
  const [lines, setLines] = useState<Line[]>([
    { id: ++lineId, kind: "output", text: 'BrainOS shell. Type a command, or pick one below. "help" lists them.' },
  ]);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLPreElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [lines]);

  const run = async (input: string) => {
    setDraft("");
    const result = await execute(input);
    setLines((current) =>
      result.clear
        ? []
        : [
            ...current,
            { id: ++lineId, kind: "input" as const, text: input },
            ...result.lines.map((text) => ({
              id: ++lineId,
              kind: result.error ? ("error" as const) : ("output" as const),
              text,
            })),
          ].slice(-200),
    );
  };

  useSuggestedContext("terminal.suggestions", "Run next", {
    text: terminalSituation(lines, HELP),
    moves: terminalMoves(HELP, (command) => void run(command)),
  });

  return (
    <div className="flex h-full flex-col gap-[1.2rem]">
      <pre
        ref={scroller}
        className="panel scroll-y m-0 min-h-0 flex-1 bg-black/40 px-7 py-5 font-mono text-[1.12rem] leading-[1.7]"
      >
        {lines.map((line) => (
          <div
            key={line.id}
            className={
              line.kind === "error" ? "text-[var(--sig-websocket)]" : line.kind === "input" ? "text-text" : "text-text/75"
            }
          >
            {line.kind === "input" && <span className="text-[var(--accent)]">brain@os ~ % </span>}
            {line.text}
          </div>
        ))}
      </pre>

      <TextTarget
        id="terminal.prompt"
        value={draft}
        onChange={setDraft}
        onSubmit={() => void run(draft)}
        submitLabel="Run"
        prefix={<span className="text-[var(--accent)]">%</span>}
        placeholder="Type a command"
        mono
        priority={1}
        className="!min-h-[4rem] flex-none !text-[1.15rem]"
      />

      <div className="flex flex-none flex-wrap gap-3">
        {QUICK.map((command) => (
          <FocusButton
            key={command}
            id={`terminal.quick.${command.replace(/\s+/g, "-")}`}
            label={command}
            onSelect={() => void run(command)}
            className="font-mono"
          />
        ))}
      </div>
    </div>
  );
}
