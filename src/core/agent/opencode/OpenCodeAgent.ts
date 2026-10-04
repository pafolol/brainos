import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AgentAvailability,
  AgentEvent,
  AgentEventListener,
  AgentModel,
  AgentProject,
  AgentSessionInfo,
  AgentTask,
  CodingAgent,
  FileChange,
  PermissionReply,
  ToolServer,
} from "../types";
import { OpenCodeEventMapper, withExitMarker, type OpenCodeEvent } from "./OpenCodeEventMapper";

export const DEFAULT_OPENCODE_URL = "http://127.0.0.1:4096";

export interface OpenCodeAgentOptions {
  /** Where `opencode serve` listens. */
  baseUrl?: string;
  /** Folder whose sub-folders are offered as projects. Default: `~/BrainOS/projects`. */
  projectsRoot?: string;
  /**
   * Starts `opencode serve` when nothing answers at `baseUrl`. Supplied by
   * the host (the desktop shell can spawn processes; a browser cannot).
   * Resolves to whether a start was attempted.
   */
  startServer?: () => Promise<boolean>;
  fetch?: typeof fetch;
}

interface Tracked {
  project: AgentProject;
  mapper: OpenCodeEventMapper;
}

interface RawMessage {
  info: { id: string; role: "user" | "assistant"; sessionID: string };
  parts: { type: string; synthetic?: boolean; text?: string }[];
}

const HEALTH_TIMEOUT_MS = 1500;
const START_TIMEOUT_MS = 20_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Drives OpenCode through its HTTP server (`opencode serve`).
 *
 * Every request names the project with `?directory=`, so one server handles
 * any number of projects. Progress arrives on the server's global event
 * stream and is translated by `OpenCodeEventMapper`.
 */
export class OpenCodeAgent implements CodingAgent {
  readonly id = "opencode";
  readonly name = "OpenCode";

  private readonly baseUrl: string;
  private readonly http: typeof fetch;
  private listeners = new Set<AgentEventListener>();
  private sessions = new Map<string, Tracked>();
  private stream: AbortController | null = null;
  private disposed = false;

  constructor(private options: OpenCodeAgentOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_OPENCODE_URL).replace(/\/$/, "");
    this.http = options.fetch ?? ((input, init) => fetch(input, init));
  }

  // ---- lifecycle ----------------------------------------------------------

  async connect(): Promise<AgentAvailability> {
    let version = await this.health();
    if (!version && this.options.startServer) {
      const attempted = await this.options.startServer().catch(() => false);
      if (attempted) {
        const deadline = Date.now() + START_TIMEOUT_MS;
        while (!version && Date.now() < deadline) {
          await sleep(500);
          version = await this.health();
        }
      }
    }
    if (!version) {
      return {
        available: false,
        detail: `OpenCode is not running at ${this.baseUrl}. Install it (npm i -g opencode-ai) and run "opencode serve".`,
        models: [],
      };
    }

    this.listen();
    const [providers, config] = await Promise.all([
      this.get<{ all: { id: string; name: string; models: Record<string, { name?: string }> }[]; connected: string[] }>(
        "/provider",
      ).catch(() => null),
      this.get<{ model?: string }>("/config").catch(() => null),
    ]);
    const models: AgentModel[] = [];
    for (const provider of providers?.all ?? []) {
      if (!providers?.connected.includes(provider.id)) continue;
      for (const [modelId, model] of Object.entries(provider.models)) {
        models.push({ id: `${provider.id}/${modelId}`, label: model.name ?? modelId, provider: provider.name ?? provider.id });
      }
    }
    return { available: true, detail: `OpenCode ${version}`, models, defaultModel: config?.model };
  }

  dispose(): void {
    this.disposed = true;
    this.stream?.abort();
    this.listeners.clear();
  }

  subscribe(listener: AgentEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---- projects and sessions ----------------------------------------------

  async listProjects(): Promise<{ root: string; projects: AgentProject[] }> {
    let root = this.options.projectsRoot?.trim();
    if (!root) {
      const { home } = await this.get<{ home: string }>("/path");
      const separator = home.includes("\\") ? "\\" : "/";
      root = [home, "BrainOS", "projects"].join(separator);
    }
    const nodes = await this.get<{ name: string; absolute: string; type: string }[]>("/file", {
      path: ".",
      directory: root,
    }).catch(() => []);
    const projects = (Array.isArray(nodes) ? nodes : [])
      .filter((node) => node.type === "directory" && !node.name.startsWith("."))
      .map((node) => ({ name: node.name, path: node.absolute }));
    return { root, projects };
  }

  /** OpenCode cannot make folders or run git on its own, so the shell does it. */
  async createProject(root: string, name: string): Promise<AgentProject> {
    if (!isTauri()) throw new Error("Creating a project needs the desktop app");
    return { name, path: await invoke<string>("create_project", { root, name }) };
  }

  async listSessions(project: AgentProject): Promise<AgentSessionInfo[]> {
    const sessions = await this.get<{ id: string; title: string; parentID?: string; time: { updated: number } }[]>(
      "/session",
      { directory: project.path },
    );
    return sessions
      .filter((session) => !session.parentID)
      .map((session) => ({ id: session.id, title: session.title, updatedAt: session.time.updated }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8);
  }

  async startSession(project: AgentProject, options: { askBeforeCommands?: boolean } = {}): Promise<AgentSessionInfo> {
    const session = await this.post<{ id: string; title: string; time: { updated: number } }>(
      "/session",
      {
        // No title: OpenCode names the session after its first task.
        // Per-session rule, so the user's own OpenCode config is left alone.
        ...(options.askBeforeCommands ? { permission: [{ permission: "bash", pattern: "*", action: "ask" }] } : {}),
      },
      project.path,
    );
    this.track(session.id, project);
    this.emit({ type: "session_started", sessionId: session.id, at: Date.now(), project, title: session.title, resumed: false });
    return { id: session.id, title: session.title, updatedAt: session.time.updated };
  }

  async continueSession(project: AgentProject, sessionId: string): Promise<AgentSessionInfo> {
    const [session, messages] = await Promise.all([
      this.get<{ id: string; title: string; time: { updated: number } }>(`/session/${sessionId}`, { directory: project.path }),
      this.get<(RawMessage & { parts: unknown[] })[]>(`/session/${sessionId}/message`, { directory: project.path }),
    ]);
    const { mapper } = this.track(sessionId, project);
    this.emit({ type: "session_started", sessionId, at: Date.now(), project, title: session.title, resumed: true });
    // History goes through the same mapper as live events.
    for (const message of messages) {
      for (const event of mapper.map({ type: "message.updated", properties: { info: message.info } })) this.emit(event);
      for (const part of message.parts) {
        for (const event of mapper.map({ type: "message.part.updated", properties: { part } })) this.emit(event);
      }
    }
    for (const change of await this.getChanges(sessionId).catch(() => [])) {
      this.emit({ type: "file_changed", sessionId, at: Date.now(), path: change.path, additions: change.additions, deletions: change.deletions });
    }
    return { id: sessionId, title: session.title, updatedAt: session.time.updated };
  }

  // ---- work ---------------------------------------------------------------

  async sendTask(sessionId: string, task: AgentTask): Promise<void> {
    const { project, mapper } = this.require(sessionId);
    const mode = task.mode ?? "build";
    mapper.beginTurn(sessionId, mode);
    const slash = task.model?.indexOf("/") ?? -1;
    try {
      await this.post(
        `/session/${sessionId}/prompt_async`,
        {
          agent: mode,
          parts: [{ type: "text", text: task.text }],
          ...(task.context ? { system: task.context } : {}),
          ...(task.model && slash > 0
            ? { model: { providerID: task.model.slice(0, slash), modelID: task.model.slice(slash + 1) } }
            : {}),
        },
        project.path,
      );
    } catch (error) {
      this.fail(sessionId, error);
    }
  }

  async respond(sessionId: string, requestId: string, reply: PermissionReply, answer?: string): Promise<void> {
    const { project } = this.require(sessionId);
    if (requestId.startsWith("que")) {
      if (reply === "reject" || !answer) await this.post(`/question/${requestId}/reject`, {}, project.path);
      else await this.post(`/question/${requestId}/reply`, { answers: [[answer]] }, project.path);
      return;
    }
    await this.post(`/permission/${requestId}/reply`, { reply }, project.path);
  }

  async cancel(sessionId: string): Promise<void> {
    const { project, mapper } = this.require(sessionId);
    mapper.markCancelled(sessionId);
    await this.post(`/session/${sessionId}/abort`, {}, project.path);
  }

  async runTests(sessionId: string, command: string): Promise<void> {
    const { project, mapper } = this.require(sessionId);
    mapper.beginTurn(sessionId, "build");
    // `/shell` answers only when the command has finished; progress comes as events.
    this.post(`/session/${sessionId}/shell`, { agent: "build", command: withExitMarker(command) }, project.path).catch(
      (error) => this.fail(sessionId, error),
    );
  }

  async getChanges(sessionId: string): Promise<FileChange[]> {
    const { project } = this.require(sessionId);
    const diff = await this.get<
      { file?: string; patch?: string; additions: number; deletions: number; status?: FileChange["status"] }[]
    >(`/session/${sessionId}/diff`, { directory: project.path });
    return diff
      .filter((entry) => entry.file)
      .map((entry) => ({
        path: entry.file as string,
        patch: entry.patch,
        additions: entry.additions,
        deletions: entry.deletions,
        status: entry.status,
      }));
  }

  async undo(sessionId: string): Promise<void> {
    const { project } = this.require(sessionId);
    const messages = await this.get<RawMessage[]>(`/session/${sessionId}/message`, { directory: project.path });
    // The last thing the user actually asked for; commands run on their
    // behalf are recorded as synthetic user messages and do not count.
    const task = [...messages]
      .reverse()
      .find((m) => m.info.role === "user" && m.parts.some((part) => part.type === "text" && !part.synthetic));
    if (!task) throw new Error("There is nothing to undo");
    await this.post(`/session/${sessionId}/revert`, { messageID: task.info.id }, project.path);
  }

  async readFile(project: AgentProject, path: string): Promise<string | null> {
    try {
      const file = await this.get<{ type: string; content: string }>("/file/content", { path, directory: project.path });
      // OpenCode answers a missing file with empty text rather than an error.
      return file.type === "text" && file.content !== "" ? file.content : null;
    } catch {
      return null;
    }
  }

  async getState(sessionId: string): Promise<"idle" | "busy" | "unknown"> {
    const tracked = this.sessions.get(sessionId);
    if (!tracked) return "unknown";
    try {
      const status = await this.get<Record<string, { type: string }>>("/session/status", { directory: tracked.project.path });
      return status[sessionId]?.type === "busy" || status[sessionId]?.type === "retry" ? "busy" : "idle";
    } catch {
      return "unknown";
    }
  }

  /** Registers an MCP server with OpenCode for this project, at runtime; the user's config is not touched. */
  async addToolServer(project: AgentProject, server: ToolServer): Promise<boolean> {
    try {
      const status = await this.post<Record<string, { status?: string }>>(
        "/mcp",
        { name: server.name, config: { type: "local", command: server.command, enabled: true } },
        project.path,
      );
      return status?.[server.name]?.status === "connected";
    } catch {
      return false;
    }
  }

  // ---- internals ----------------------------------------------------------

  private track(sessionId: string, project: AgentProject): Tracked {
    const tracked = { project, mapper: new OpenCodeEventMapper(project.path) };
    this.sessions.set(sessionId, tracked);
    return tracked;
  }

  private require(sessionId: string): Tracked {
    const tracked = this.sessions.get(sessionId);
    if (!tracked) throw new Error(`Unknown session ${sessionId}`);
    return tracked;
  }

  private emit(event: AgentEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private fail(sessionId: string, error: unknown): void {
    this.emit({
      type: "error",
      sessionId,
      at: Date.now(),
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    });
  }

  private url(path: string, query: Record<string, string> = {}): string {
    const params = new URLSearchParams(query).toString();
    return `${this.baseUrl}${path}${params ? `?${params}` : ""}`;
  }

  private async request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await this.http(url, init);
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      /* not JSON */
    }
    if (!response.ok) {
      const message = (body as { data?: { message?: string } } | undefined)?.data?.message;
      throw new Error(message ?? `OpenCode answered ${response.status}`);
    }
    return body as T;
  }

  private get<T>(path: string, query?: Record<string, string>): Promise<T> {
    return this.request<T>(this.url(path, query));
  }

  private post<T = unknown>(path: string, body: unknown, directory?: string): Promise<T> {
    return this.request<T>(this.url(path, directory ? { directory } : {}), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  private async health(): Promise<string | null> {
    try {
      const response = await this.http(this.url("/global/health"), { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
      const body = (await response.json()) as { healthy?: boolean; version?: string };
      return body.healthy ? (body.version ?? "unknown") : null;
    } catch {
      return null;
    }
  }

  /**
   * Reads the server's event stream for as long as the adapter lives.
   *
   * The global stream is used rather than `/event?directory=`: on the
   * versions tested the per-directory stream only ever delivered
   * `server.connected`.
   */
  private listen(): void {
    if (this.stream || this.disposed) return;
    const controller = new AbortController();
    this.stream = controller;

    const run = async () => {
      while (!this.disposed && !controller.signal.aborted) {
        try {
          const response = await this.http(this.url("/global/event"), { signal: controller.signal });
          if (!response.body) throw new Error("no event stream");
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
            let end: number;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
              this.handleFrame(buffer.slice(0, end));
              buffer = buffer.slice(end + 2);
            }
          }
        } catch {
          /* dropped; retry below */
        }
        if (!this.disposed && !controller.signal.aborted) await sleep(1500);
      }
    };
    void run();
  }

  private handleFrame(frame: string): void {
    const data = frame
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("");
    if (!data) return;
    let raw: { payload?: OpenCodeEvent } & OpenCodeEvent;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const event = raw.payload ?? raw;
    if (!event?.type || event.type === "sync") return;

    const properties = event.properties ?? {};
    const sessionId =
      (properties.sessionID as string | undefined) ??
      (properties.part as { sessionID?: string } | undefined)?.sessionID ??
      (properties.info as { sessionID?: string } | undefined)?.sessionID;
    const tracked = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!tracked) return; // someone else's session on the same server
    for (const mapped of tracked.mapper.map(event)) this.emit(mapped);
  }
}
