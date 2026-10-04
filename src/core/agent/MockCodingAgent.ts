import type {
  AgentAvailability,
  AgentEvent,
  AgentEventListener,
  AgentProject,
  AgentSessionInfo,
  AgentTask,
  CodingAgent,
  FileChange,
  PermissionReply,
  TaskMode,
} from "./types";

const INITIAL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Mock Site</title>
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; background: #f6f4ef; color: #10131c; }
      nav { padding: 20px 48px; font-weight: 700; }
      .hero { padding: 64px 48px; }
      h1 { margin: 0 0 16px; font-size: 56px; }
      p { font-size: 20px; max-width: 46ch; }
    </style>
  </head>
  <body>
    <nav>Mock Site</nav>
    <section class="hero">
      <h1>Hello World</h1>
      <p>This project lives in memory. The mock agent edits it so the whole flow can be exercised without a model.</p>
    </section>
  </body>
</html>
`;

interface MockSession {
  info: AgentSessionInfo;
  project: AgentProject;
  askBeforeCommands: boolean;
  /** File contents before the last task, for undo. */
  snapshot: Record<string, string> | null;
  changed: Record<string, FileChange>;
  timers: Set<ReturnType<typeof setTimeout>>;
  /** Resolves a pending permission request. */
  pending: { requestId: string; resolve: (reply: PermissionReply) => void } | null;
  busy: boolean;
  /** Whether this project's tests currently fail. */
  failing: boolean;
}

export interface MockAgentOptions {
  /** Delay between scripted steps. 0 makes the script effectively instant. */
  stepMs?: number;
  /** Simulates the provider being unreachable. */
  unavailable?: boolean;
}

/**
 * A scripted agent with no model behind it.
 *
 * It follows the same interface and emits the same events as a real agent,
 * and really edits its (in-memory) project, so the UI, the session reducer
 * and the contextual actions can be developed and tested offline.
 *
 * Words in the task steer the script: "fail" breaks the tests until a task
 * says "fix", and "error" makes the provider fail.
 */
export class MockCodingAgent implements CodingAgent {
  readonly id = "mock";
  readonly name = "Mock agent";

  private listeners = new Set<AgentEventListener>();
  private sessions = new Map<string, MockSession>();
  private files = new Map<string, Record<string, string>>();
  private counter = 0;
  private readonly stepMs: number;
  private readonly projects: AgentProject[] = [{ name: "mock-site", path: "/mock/projects/mock-site" }];

  constructor(private options: MockAgentOptions = {}) {
    this.stepMs = options.stepMs ?? 450;
  }

  async connect(): Promise<AgentAvailability> {
    if (this.options.unavailable) return { available: false, detail: "The mock agent is switched off", models: [] };
    return {
      available: true,
      detail: "Mock agent (no model)",
      models: [{ id: "mock/scripted", label: "Scripted", provider: "Mock" }],
      defaultModel: "mock/scripted",
    };
  }

  async listProjects() {
    return { root: "/mock/projects", projects: [...this.projects] };
  }

  async createProject(root: string, name: string): Promise<AgentProject> {
    const project = { name, path: `${root}/${name}` };
    this.projects.push(project);
    return project;
  }

  async listSessions(project: AgentProject): Promise<AgentSessionInfo[]> {
    return [...this.sessions.values()]
      .filter((session) => session.project.path === project.path)
      .map((session) => session.info)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async startSession(project: AgentProject, options: { askBeforeCommands?: boolean } = {}): Promise<AgentSessionInfo> {
    const id = `mock-${++this.counter}`;
    const info = { id, title: `Session ${this.counter}`, updatedAt: Date.now() };
    this.sessions.set(id, {
      info,
      project,
      askBeforeCommands: options.askBeforeCommands ?? false,
      snapshot: null,
      changed: {},
      timers: new Set(),
      pending: null,
      busy: false,
      failing: false,
    });
    this.emit(id, { type: "session_started", project, title: info.title, resumed: false });
    return info;
  }

  async continueSession(project: AgentProject, sessionId: string): Promise<AgentSessionInfo> {
    const session = this.require(sessionId);
    this.emit(sessionId, { type: "session_started", project, title: session.info.title, resumed: true });
    for (const change of Object.values(session.changed)) this.emit(sessionId, { type: "file_changed", ...change });
    return session.info;
  }

  async sendTask(sessionId: string, task: AgentTask): Promise<void> {
    const session = this.require(sessionId);
    if (session.busy) throw new Error("The agent is still working");
    session.busy = true;
    session.info.updatedAt = Date.now();
    void this.run(session, task.text, task.mode ?? "build").finally(() => {
      session.busy = false;
    });
  }

  async respond(sessionId: string, requestId: string, reply: PermissionReply): Promise<void> {
    const session = this.require(sessionId);
    if (session.pending?.requestId !== requestId) return;
    const { resolve } = session.pending;
    session.pending = null;
    resolve(reply);
  }

  async cancel(sessionId: string): Promise<void> {
    const session = this.require(sessionId);
    if (!session.busy) return;
    for (const timer of session.timers) clearTimeout(timer);
    session.timers.clear();
    session.pending?.resolve("reject");
    session.pending = null;
    session.busy = false;
    this.emit(sessionId, { type: "cancelled" });
  }

  async runTests(sessionId: string, command: string): Promise<void> {
    const session = this.require(sessionId);
    session.busy = true;
    void this.test(session, command)
      .then(() => this.emit(sessionId, { type: "completed", mode: "build" }))
      .catch(() => undefined)
      .finally(() => {
        session.busy = false;
      });
  }

  async getChanges(sessionId: string): Promise<FileChange[]> {
    return Object.values(this.require(sessionId).changed);
  }

  async undo(sessionId: string): Promise<void> {
    const session = this.require(sessionId);
    if (!session.snapshot) throw new Error("There is nothing to undo");
    this.files.set(session.project.path, session.snapshot);
    session.snapshot = null;
    session.changed = {};
  }

  async readFile(project: AgentProject, path: string): Promise<string | null> {
    return this.projectFiles(project)[path] ?? null;
  }

  async getState(sessionId: string): Promise<"idle" | "busy" | "unknown"> {
    const session = this.sessions.get(sessionId);
    return session ? (session.busy ? "busy" : "idle") : "unknown";
  }

  async addToolServer(): Promise<boolean> {
    return true;
  }

  subscribe(listener: AgentEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    for (const session of this.sessions.values()) for (const timer of session.timers) clearTimeout(timer);
    this.listeners.clear();
  }

  // ---- the script ---------------------------------------------------------

  private async run(session: MockSession, text: string, mode: TaskMode): Promise<void> {
    const id = session.info.id;
    const turn = ++this.counter;
    try {
      this.emit(id, { type: "message", id: `u${turn}`, role: "user", text, streaming: false });
      await this.step(session);
      this.emit(id, { type: "thinking", id: `t${turn}`, text: "Working out which file this touches." });
      await this.step(session);

      if (/\berror\b/i.test(text)) {
        this.emit(id, { type: "error", message: "Mock provider failure: the model is unavailable", retryable: true });
        return;
      }

      this.emit(id, { type: "tool_started", id: `read${turn}`, tool: "read", title: "Read index.html" });
      await this.step(session);
      this.emit(id, { type: "file_read", path: "index.html" });
      this.emit(id, { type: "tool_finished", id: `read${turn}`, tool: "read", title: "Read index.html", ok: true });

      if (mode === "plan") {
        this.emit(id, {
          type: "message",
          id: `a${turn}`,
          role: "assistant",
          text: `Plan for "${text}":\n1. Update index.html.\n2. Run the tests.\nNothing has been changed yet.`,
          streaming: false,
        });
        this.emit(id, { type: "completed", mode });
        return;
      }

      const files = this.projectFiles(session.project);
      session.snapshot = { ...files };
      const before = files["index.html"];
      files["index.html"] = this.edit(before, text);
      this.emit(id, { type: "tool_started", id: `edit${turn}`, tool: "edit", title: "Edit index.html" });
      await this.step(session);
      session.changed["index.html"] = { path: "index.html", additions: 1, deletions: 1, status: "modified", patch: this.patch(before, files["index.html"]) };
      this.emit(id, { type: "file_changed", path: "index.html", additions: 1, deletions: 1 });
      this.emit(id, { type: "tool_finished", id: `edit${turn}`, tool: "edit", title: "Edit index.html", ok: true });

      if (session.askBeforeCommands) {
        const reply = await new Promise<PermissionReply>((resolve) => {
          const requestId = `per-${turn}`;
          session.pending = { requestId, resolve };
          this.emit(id, { type: "waiting_for_user", reason: "permission", requestId, title: "Run a command?", detail: "npm test" });
        });
        if (reply === "reject") {
          this.emit(id, { type: "message", id: `a${turn}`, role: "assistant", text: "Edited index.html. Tests were not run.", streaming: false });
          this.emit(id, { type: "completed", mode });
          return;
        }
        if (reply === "always") session.askBeforeCommands = false;
      }

      if (/\bfail/i.test(text)) session.failing = true;
      else if (/\bfix/i.test(text)) session.failing = false;
      await this.test(session, "npm test");
      this.emit(id, { type: "message", id: `a${turn}`, role: "assistant", text: "Updated index.html and ran the tests.\nFOR heading: Change text colour | Make it bolder | Shorten it\nFOR image: Find new image | Round the corners | Make it bigger\nNEXT: Add a footer | Make it darker | Bigger heading", streaming: false });
      this.emit(id, { type: "completed", mode });
    } catch {
      /* cancelled: timers were cleared and `cancelled` already emitted */
    }
  }

  private async test(session: MockSession, command: string): Promise<void> {
    const id = session.info.id;
    const fail = session.failing;
    const testId = `test${++this.counter}`;
    this.emit(id, { type: "test_started", id: testId, command });
    await this.step(session);
    const output = fail ? "ok   has a doctype\nFAIL has exactly one h1\n\n1 passed, 1 failed" : "ok   has a doctype\nok   has exactly one h1\n\n2 passed, 0 failed";
    this.emit(id, { type: "test_result", id: testId, passed: !fail, summary: fail ? "1 passed, 1 failed" : "2 passed, 0 failed", output });
  }

  /** The one real thing the mock does: change the page. */
  private edit(html: string, task: string): string {
    const heading = /heading to ["“']?([^"”'.]+)["”']?/i.exec(task)?.[1]?.trim();
    if (heading) return html.replace(/<h1>.*?<\/h1>/, `<h1>${heading}</h1>`);
    return html.replace("</section>", `  <p>${task.replace(/[<>]/g, "")}</p>\n    </section>`);
  }

  private patch(before: string, after: string): string {
    const a = before.split("\n");
    const b = after.split("\n");
    const lines: string[] = ["--- index.html", "+++ index.html"];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === b[i]) continue;
      if (a[i] !== undefined) lines.push(`-${a[i]}`);
      if (b[i] !== undefined) lines.push(`+${b[i]}`);
    }
    return lines.join("\n");
  }

  private projectFiles(project: AgentProject): Record<string, string> {
    let files = this.files.get(project.path);
    if (!files) {
      files = {
        "index.html": INITIAL_HTML,
        "package.json": JSON.stringify({ name: project.name, scripts: { test: "node test.mjs" } }, null, 2),
      };
      this.files.set(project.path, files);
    }
    return files;
  }

  /** Waits one scripted step; rejects if the session is cancelled meanwhile. */
  private step(session: MockSession): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.timers.delete(timer);
        if (session.busy) resolve();
        else reject(new Error("cancelled"));
      }, this.stepMs);
      session.timers.add(timer);
    });
  }

  private require(sessionId: string): MockSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    return session;
  }

  private emit(sessionId: string, body: Record<string, unknown> & { type: AgentEvent["type"] }): void {
    const event = { ...body, sessionId, at: Date.now() } as AgentEvent;
    for (const listener of [...this.listeners]) listener(event);
  }
}
