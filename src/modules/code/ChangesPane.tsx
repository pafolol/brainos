import { Focusable } from "../../core/focus/Focusable";
import { useAgentStore } from "../../stores/agentStore";
import { CHANGE_PREFIX, useCodeUi } from "./codeUi";

function lineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("Index:") || line.startsWith("====")) return "text-faint";
  if (line.startsWith("@@")) return "text-[var(--accent)]";
  if (line.startsWith("+")) return "bg-[color-mix(in_srgb,var(--sig-controller)_14%,transparent)] text-[var(--sig-controller)]";
  if (line.startsWith("-")) return "bg-[color-mix(in_srgb,var(--sig-websocket)_14%,transparent)] text-[var(--sig-websocket)]";
  return "text-text/70";
}

/** The files the agent changed, and the diff of the selected one. */
export function ChangesPane() {
  const diffs = useAgentStore((s) => s.diffs);
  const changes = useAgentStore((s) => s.session.changes);
  const selected = useCodeUi((s) => s.selectedChange);

  // The summary arrives with events, the full patch a moment later.
  const files = diffs.length ? diffs : Object.values(changes);
  if (files.length === 0) {
    return <div className="grid h-full place-items-center text-[1.05rem] text-muted">Nothing has been changed.</div>;
  }
  const current = files.find((file) => file.path === selected) ?? files[0];

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-none flex-wrap gap-2">
        {files.map((file, index) => (
          <Focusable
            key={file.path}
            id={`${CHANGE_PREFIX}${index}`}
            active={file.path === current.path}
            onSelect={() => useCodeUi.setState({ selectedChange: file.path })}
            className="fx-ring btn !min-h-[2.8rem] font-mono !text-[0.92rem]"
          >
            <span className="truncate">{file.path}</span>
            <span className="text-[var(--sig-controller)]">+{file.additions}</span>
            <span className="text-[var(--sig-websocket)]">−{file.deletions}</span>
          </Focusable>
        ))}
      </div>
      <pre className="scroll-y m-0 min-h-0 flex-1 rounded-xl bg-black/35 py-3 font-mono text-[0.86rem] leading-[1.6]">
        {current.patch ? (
          current.patch.split("\n").map((line, index) => (
            <div key={index} className={`whitespace-pre px-4 ${lineClass(line)}`}>
              {line || " "}
            </div>
          ))
        ) : (
          <div className="px-4 text-muted">Loading the diff…</div>
        )}
      </pre>
    </div>
  );
}
