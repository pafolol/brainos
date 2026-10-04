import type { SessionState } from "../../core/agent/sessionState";
import { describeElement, elementKind, type PreviewElement } from "./codeUi";
import type { CodeView } from "./contexts";

const STATUS: Partial<Record<SessionState["status"], string>> = {
  idle: "Nothing has been asked yet in this session.",
  answered: "The assistant answered without changing anything.",
  changed: "The assistant changed the page; the user has not accepted the changes yet.",
  tests_passed: "The project's checks passed.",
  tests_failed: "The project's checks failed.",
  plan_ready: "The assistant proposed a plan and is waiting for a decision.",
  error: "The assistant ran into a problem.",
};

const shorten = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}…` : text);

/**
 * What the user is doing in Code, for the suggestion model. Null while there
 * is nothing to suggest about: no project, or the assistant is busy.
 */
export function codeSituation(view: CodeView, elements: PreviewElement[], pointed: PreviewElement | null): string | null {
  const { session } = view;
  if (!view.availability?.available || !view.projectName) return null;
  if (session.status === "working" || session.status === "waiting") return null;

  const lines = [
    "Module: Code. The user directs a coding assistant that builds a web page; they never write code themselves.",
    `Project: ${view.projectName}`,
    STATUS[session.status] ?? "",
  ];
  if (session.lastTask) lines.push(`Last request: ${shorten(session.lastTask.text, 200)}`);
  const reply = [...session.timeline].reverse().find((item) => item.kind === "message" && item.role === "assistant");
  if (reply?.kind === "message") lines.push(`The assistant replied: ${shorten(reply.text, 300)}`);
  const changed = Object.keys(session.changes);
  if (changed.length) lines.push(`Files changed: ${changed.slice(0, 10).join(", ")}`);
  if (session.lastTest) lines.push(`Checks: ${session.lastTest.summary}`);
  if (elements.length) {
    lines.push(`On the page: ${elements.slice(0, 25).map((e) => (e.text ? `<${e.tag}> "${shorten(e.text, 40)}"` : `<${e.tag}>`)).join("; ")}`);
  }
  lines.push(
    pointed
      ? `The user is pointing at ${describeElement(pointed)}, a ${elementKind(pointed)}. Suggest changes to that element only, fitting what it says and is.`
      : "Nothing is selected. Suggest the next changes to the page as a whole.",
  );
  return lines.filter(Boolean).join("\n");
}
