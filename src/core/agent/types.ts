/**
 * BrainOS's own model of a coding agent.
 *
 * Adapters (OpenCode, a mock, later other agents) translate their
 * provider's API and events into these types. Nothing above this file knows
 * which agent is running.
 */

export interface AgentProject {
  name: string;
  /** Absolute path on the machine the agent runs on. */
  path: string;
}

export interface AgentModel {
  /** `provider/model`, the form passed back in `AgentTask.model`. */
  id: string;
  label: string;
  provider: string;
}

export interface AgentAvailability {
  available: boolean;
  /** Why not, or what was found (e.g. "OpenCode 1.14.46"). */
  detail: string;
  models: AgentModel[];
  /** The agent's own default model, if it has one. */
  defaultModel?: string;
}

export interface AgentSessionInfo {
  id: string;
  title: string;
  /** Unix ms. */
  updatedAt: number;
}

/** `build` may change files; `plan` only reads and proposes. */
export type TaskMode = "build" | "plan";

export interface AgentTask {
  text: string;
  mode?: TaskMode;
  /** Overrides the agent's default model. */
  model?: string;
  /**
   * Background for this task that is not part of what the user said, such
   * as what they have selected. Sent as instructions, not shown as their message.
   */
  context?: string;
}

/** A source of extra tools for the agent, such as an MCP server. */
export interface ToolServer {
  name: string;
  /** Program and arguments that start it. */
  command: string[];
}

export type PermissionReply = "once" | "always" | "reject";

export interface FileChange {
  /** Relative to the project. */
  path: string;
  additions: number;
  deletions: number;
  status?: "added" | "deleted" | "modified";
  /** Unified diff, when the agent provides one. */
  patch?: string;
}

export type WaitingReason = "permission" | "question";

type EventBody =
  | { type: "session_started"; project: AgentProject; title: string; resumed: boolean }
  /** The agent's reasoning. `text` is the whole thought so far, not a delta. */
  | { type: "thinking"; id: string; text: string }
  /** A chat message. Streamed: later events with the same `id` replace earlier ones. */
  | { type: "message"; id: string; role: "user" | "assistant"; text: string; streaming: boolean }
  | { type: "tool_started"; id: string; tool: string; title: string }
  | { type: "tool_finished"; id: string; tool: string; title: string; ok: boolean; detail?: string }
  | { type: "file_read"; path: string }
  | { type: "file_changed"; path: string; additions?: number; deletions?: number }
  | { type: "command_started"; id: string; command: string }
  /** `text` is the whole output so far. */
  | { type: "command_output"; id: string; text: string }
  | { type: "command_finished"; id: string; command: string; exitCode: number | null; ok: boolean }
  | { type: "test_started"; id: string; command: string }
  | { type: "test_result"; id: string; passed: boolean; summary: string; output: string }
  | { type: "error"; message: string; retryable: boolean }
  | {
      type: "waiting_for_user";
      reason: WaitingReason;
      requestId: string;
      title: string;
      detail?: string;
      /** For questions: the answers on offer. */
      options?: string[];
    }
  /** The agent finished its turn. */
  | { type: "completed"; mode: TaskMode }
  | { type: "cancelled" };

export type AgentEvent = EventBody & {
  sessionId: string;
  /** Unix ms. */
  at: number;
};

export type AgentEventType = AgentEvent["type"];
export type AgentEventOf<T extends AgentEventType> = Extract<AgentEvent, { type: T }>;
export type AgentEventListener = (event: AgentEvent) => void;

/**
 * A coding agent BrainOS can drive.
 *
 * Calls return when the request has been accepted; progress and results
 * arrive as events through `subscribe`.
 */
export interface CodingAgent {
  readonly id: string;
  readonly name: string;

  /** Finds (or starts) the agent and reports what it can do. Never throws. */
  connect(): Promise<AgentAvailability>;
  /** Projects the agent can work on, and the folder they were found in. */
  listProjects(): Promise<{ root: string; projects: AgentProject[] }>;
  /** Makes an empty one-page project called `name` in `root`. */
  createProject(root: string, name: string): Promise<AgentProject>;
  listSessions(project: AgentProject): Promise<AgentSessionInfo[]>;

  startSession(project: AgentProject, options?: { askBeforeCommands?: boolean }): Promise<AgentSessionInfo>;
  /** Re-attaches to an earlier session and replays its history as events. */
  continueSession(project: AgentProject, sessionId: string): Promise<AgentSessionInfo>;

  sendTask(sessionId: string, task: AgentTask): Promise<void>;
  /** Answers a `waiting_for_user` event. For questions, `answer` is the chosen option. */
  respond(sessionId: string, requestId: string, reply: PermissionReply, answer?: string): Promise<void>;
  cancel(sessionId: string): Promise<void>;

  /** Runs a command in the project and reports it as test events. */
  runTests(sessionId: string, command: string): Promise<void>;
  /** Everything the session has changed on disk. */
  getChanges(sessionId: string): Promise<FileChange[]>;
  /** Restores the files to how they were before the last task. */
  undo(sessionId: string): Promise<void>;
  /** Reads a project file, or null if it does not exist. */
  readFile(project: AgentProject, path: string): Promise<string | null>;
  getState(sessionId: string): Promise<"idle" | "busy" | "unknown">;

  /**
   * Gives the agent a tool server to use in a project. Optional: agents
   * without a notion of pluggable tools leave it out. Resolves to whether
   * the server is connected.
   */
  addToolServer?(project: AgentProject, server: ToolServer): Promise<boolean>;

  subscribe(listener: AgentEventListener): () => void;
  dispose(): void;
}

/** Commands that count as running tests, whoever runs them. */
export function isTestCommand(command: string): boolean {
  return /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\b(pytest|vitest|jest|mocha)\b|\bcargo\s+test\b|\bgo\s+test\b|\bnode\s+\S*test\S*/.test(
    command,
  );
}

/** One-line result of a test run, taken from the end of its output. */
export function summariseTestOutput(output: string, passed: boolean): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = [...lines].reverse().find((line) => /\b(pass|fail|ok|error)/i.test(line));
  return summary ?? (passed ? "Tests passed" : "Tests failed");
}
