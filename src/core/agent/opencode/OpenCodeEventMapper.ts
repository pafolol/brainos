import {
  isTestCommand,
  summariseTestOutput,
  type AgentEvent,
  type AgentEventType,
  type TaskMode,
} from "../types";

/** An event as OpenCode's `/global/event` stream delivers it (unwrapped). */
export interface OpenCodeEvent {
  type: string;
  properties?: Record<string, unknown>;
}

type Body<T extends AgentEventType = AgentEventType> = T extends AgentEventType
  ? Omit<Extract<AgentEvent, { type: T }>, "sessionId" | "at">
  : never;

interface Part {
  id: string;
  messageID: string;
  sessionID: string;
  type: string;
  text?: string;
  synthetic?: boolean;
  time?: { start?: number; end?: number };
  tool?: string;
  callID?: string;
  state?: {
    status: "pending" | "running" | "completed" | "error";
    input?: Record<string, unknown>;
    output?: string;
    error?: string;
    title?: string;
    metadata?: { output?: string; exit?: number; description?: string };
  };
}

/** Appended to commands BrainOS runs itself, because `/shell` reports no exit code. */
export const EXIT_MARKER = "__BRAINOS_EXIT__";

export function withExitMarker(command: string): string {
  return `${command}; echo ${EXIT_MARKER}$?`;
}

const FILE_TOOLS = new Set(["edit", "write", "apply_patch", "patch", "multiedit"]);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Separates a command's real output from the exit marker we appended. */
function splitExit(output: string): { output: string; exit: number | null } {
  const index = output.lastIndexOf(EXIT_MARKER);
  if (index < 0) return { output, exit: null };
  const raw = output.slice(index + EXIT_MARKER.length).trim().split(/\s/)[0];
  // POSIX shells print a number; PowerShell prints True/False for `$?`.
  const exit = /^\d+$/.test(raw) ? Number(raw) : raw === "True" ? 0 : raw === "False" ? 1 : null;
  return { output: output.slice(0, index).trimEnd(), exit };
}

function relative(path: string, root: string): string {
  const norm = (p: string) => p.replace(/\\/g, "/");
  const file = norm(path);
  const base = norm(root).replace(/\/$/, "");
  return file.toLowerCase().startsWith(`${base.toLowerCase()}/`) ? file.slice(base.length + 1) : file;
}

/** A short human title for a tool call. */
function toolTitle(part: Part, root: string): string {
  const input = part.state?.input ?? {};
  const file = str(input.filePath) || str(input.path);
  switch (part.tool) {
    case "read":
      return `Read ${relative(file, root) || "a file"}`;
    case "edit":
    case "write":
    case "multiedit":
      return `Edit ${relative(file, root) || "a file"}`;
    case "apply_patch":
    case "patch": {
      const match = /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(str(input.patchText));
      return `Edit ${match ? relative(match[1].trim(), root) : "files"}`;
    }
    case "bash":
      return str(input.description) || "Run a command";
    case "grep":
      return `Search for "${str(input.pattern)}"`;
    case "glob":
      return `Find files ${str(input.pattern)}`;
    case "list":
      return "List files";
    case "webfetch":
      return `Fetch ${str(input.url)}`;
    case "todowrite":
      return "Update the plan";
    case "task":
      return str(input.description) || "Delegate to a sub-agent";
    default:
      return part.state?.title || part.tool || "Tool";
  }
}

/**
 * Translates OpenCode's event stream into BrainOS agent events.
 *
 * Stateful (it tracks streaming parts and which tool calls it has announced)
 * but free of I/O, so it can be driven by recorded events in tests and by
 * message history when a session is resumed.
 */
export class OpenCodeEventMapper {
  private roles = new Map<string, "user" | "assistant">();
  /** Text parts waiting for their message's role to be known. */
  private orphans = new Map<string, Part[]>();
  private parts = new Map<string, { type: string; messageID: string; text: string }>();
  private started = new Set<string>();
  private finished = new Set<string>();
  /** Per session: the mode of the turn in flight, and whether it already failed. */
  private turns = new Map<string, { mode: TaskMode; failed: boolean; cancelled: boolean }>();

  constructor(
    /** Absolute project path, used to shorten file names. */
    private root: string,
    private now: () => number = Date.now,
  ) {}

  /** Call when BrainOS starts a turn, so its end can be reported correctly. */
  beginTurn(sessionId: string, mode: TaskMode): void {
    this.turns.set(sessionId, { mode, failed: false, cancelled: false });
  }

  /** Call when BrainOS asked for the turn to stop. */
  markCancelled(sessionId: string): void {
    const turn = this.turns.get(sessionId);
    if (turn) turn.cancelled = true;
  }

  map(event: OpenCodeEvent): AgentEvent[] {
    const p = event.properties ?? {};
    const sessionId = str(p.sessionID) || str((p.info as { sessionID?: string } | undefined)?.sessionID);
    const out: AgentEvent[] = [];
    const emit = (body: Body, session = sessionId) => {
      if (session) out.push({ ...body, sessionId: session, at: this.now() } as AgentEvent);
    };

    switch (event.type) {
      case "message.updated": {
        const info = p.info as { id: string; role: "user" | "assistant"; sessionID: string } | undefined;
        if (!info) break;
        this.roles.set(info.id, info.role);
        for (const part of this.orphans.get(info.id) ?? []) this.textPart(part, emit);
        this.orphans.delete(info.id);
        break;
      }

      case "message.part.updated": {
        const part = p.part as Part | undefined;
        if (!part) break;
        const session = part.sessionID;
        const send = (body: Body) => emit(body, session);
        if (part.type === "text") {
          if (this.roles.has(part.messageID)) this.textPart(part, send);
          else this.orphans.set(part.messageID, [...(this.orphans.get(part.messageID) ?? []), part]);
        } else if (part.type === "reasoning") {
          this.parts.set(part.id, { type: "reasoning", messageID: part.messageID, text: part.text ?? "" });
          if (part.text) send({ type: "thinking", id: part.id, text: part.text });
        } else if (part.type === "tool") {
          this.toolPart(part, send);
        }
        break;
      }

      case "message.part.delta": {
        const tracked = this.parts.get(str(p.partID));
        if (!tracked || p.field !== "text") break;
        tracked.text += str(p.delta);
        if (tracked.type === "reasoning") emit({ type: "thinking", id: str(p.partID), text: tracked.text });
        else if (this.roles.get(tracked.messageID) !== "user") {
          emit({ type: "message", id: str(p.partID), role: "assistant", text: tracked.text, streaming: true });
        }
        break;
      }

      case "session.diff": {
        const diff = (p.diff as { file?: string; additions: number; deletions: number }[] | undefined) ?? [];
        for (const file of diff) {
          if (file.file) emit({ type: "file_changed", path: file.file, additions: file.additions, deletions: file.deletions });
        }
        break;
      }

      case "permission.asked": {
        const patterns = (p.patterns as string[] | undefined) ?? [];
        const kind = str(p.permission);
        emit({
          type: "waiting_for_user",
          reason: "permission",
          requestId: str(p.id),
          title: kind === "bash" ? "Run a command?" : kind === "edit" ? "Change a file?" : `Allow ${kind}?`,
          detail: patterns.join("  "),
        });
        break;
      }

      case "question.asked": {
        const first = (p.questions as { question: string; options?: { label: string }[] }[] | undefined)?.[0];
        if (!first) break;
        emit({
          type: "waiting_for_user",
          reason: "question",
          requestId: str(p.id),
          title: first.question,
          options: (first.options ?? []).map((option) => option.label),
        });
        break;
      }

      case "session.error": {
        const error = p.error as { name?: string; data?: { message?: string; isRetryable?: boolean } } | undefined;
        const turn = this.turns.get(sessionId);
        if (error?.name === "MessageAbortedError") {
          if (turn) turn.cancelled = true;
          break;
        }
        if (turn) turn.failed = true;
        emit({
          type: "error",
          message: error?.data?.message ?? error?.name ?? "The agent failed",
          retryable: error?.data?.isRetryable ?? false,
        });
        break;
      }

      case "session.idle": {
        const turn = this.turns.get(sessionId);
        if (!turn) break; // not a turn BrainOS started
        this.turns.delete(sessionId);
        if (turn.cancelled) emit({ type: "cancelled" });
        else if (!turn.failed) emit({ type: "completed", mode: turn.mode });
        break;
      }
    }
    return out;
  }

  private textPart(part: Part, emit: (body: Body) => void): void {
    if (part.synthetic) return; // OpenCode's own bookkeeping text
    const role = this.roles.get(part.messageID) ?? "assistant";
    const text = part.text ?? "";
    this.parts.set(part.id, { type: "text", messageID: part.messageID, text });
    if (!text) return;
    emit({ type: "message", id: part.id, role, text, streaming: role === "assistant" && part.time?.end === undefined });
  }

  private toolPart(part: Part, emit: (body: Body) => void): void {
    const state = part.state;
    const tool = part.tool ?? "tool";
    const id = part.callID ?? part.id;
    if (!state || state.status === "pending") return;

    const title = toolTitle(part, this.root);
    const rawCommand = str(state.input?.command);
    const ours = rawCommand.includes(EXIT_MARKER);
    const command = ours ? rawCommand.slice(0, rawCommand.lastIndexOf(`; echo ${EXIT_MARKER}`)) : rawCommand;
    const isCommand = tool === "bash" && command.length > 0;
    const isTest = isCommand && isTestCommand(command);

    if (!this.started.has(id)) {
      this.started.add(id);
      if (isTest) emit({ type: "test_started", id, command });
      else if (isCommand) emit({ type: "command_started", id, command });
      else emit({ type: "tool_started", id, tool, title });
    }

    const live = splitExit(state.metadata?.output ?? state.output ?? "");
    if (state.status === "running") {
      if (isCommand && !isTest && live.output) emit({ type: "command_output", id, text: live.output });
      return;
    }

    if (this.finished.has(id)) return;
    this.finished.add(id);
    const failed = state.status === "error";

    if (isCommand) {
      const exitCode = failed ? 1 : (state.metadata?.exit ?? live.exit);
      const ok = !failed && (exitCode === null || exitCode === 0);
      const output = failed ? (state.error ?? "") : live.output;
      if (isTest) {
        emit({ type: "test_result", id, passed: ok, summary: summariseTestOutput(output, ok), output });
      } else {
        emit({ type: "command_output", id, text: output });
        emit({ type: "command_finished", id, command, exitCode, ok });
      }
      return;
    }

    if (tool === "read" && !failed) {
      const file = str(state.input?.filePath) || str(state.input?.path);
      if (file) emit({ type: "file_read", path: relative(file, this.root) });
    }
    if (FILE_TOOLS.has(tool) && !failed) {
      // Counts arrive with the next session.diff; this marks the file at once.
      const patchFiles = [...str(state.input?.patchText).matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)].map((m) => m[1].trim());
      const single = str(state.input?.filePath);
      for (const file of patchFiles.length ? patchFiles : single ? [single] : []) {
        emit({ type: "file_changed", path: relative(file, this.root) });
      }
    }
    emit({ type: "tool_finished", id, tool, title, ok: !failed, detail: failed ? state.error : undefined });
  }
}
