import {
  EMPTY_SESSION,
  changesAccepted,
  changesUndone,
  errorDismissed,
  reduceSession,
  requestAnswered,
  taskSent,
  testsRequested,
  type SessionState,
} from "./sessionState";
import type {
  AgentAvailability,
  AgentEvent,
  AgentProject,
  AgentSessionInfo,
  CodingAgent,
  FileChange,
  PermissionReply,
  TaskMode,
  ToolServer,
} from "./types";

/** The slice of application state the controller reads and writes. */
export interface AgentView {
  agentName: string;
  availability: AgentAvailability | null;
  connecting: boolean;
  projectsRoot: string;
  projects: AgentProject[];
  project: AgentProject | null;
  sessions: AgentSessionInfo[];
  session: SessionState;
  diffs: FileChange[];
  previewHtml: string | null;
  previewVersion: number;
  testCommand: string | null;
}

export interface AgentControllerOptions {
  /** Builds the agent for the currently configured backend. */
  createAgent: () => CodingAgent;
  getView: () => AgentView;
  setView: (patch: Partial<AgentView>) => void;
  getPreferences: () => { model: string; askBeforeCommands: boolean };
  /** Tells the user about something that went wrong outside a session. */
  report?: (title: string, detail?: string) => void;
  /** File shown in the preview pane. */
  previewFile?: string;
  /**
   * Chooses the working folder itself instead of offering the agent's
   * projects, for modules whose work is not a code project. Receives the
   * folder the agent's projects live in.
   */
  workspace?: (projectsRoot: string) => AgentProject;
  /** Tool servers the agent needs in that workspace. */
  toolServers?: ToolServer[];
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The Code module's only way to the agent.
 *
 * It owns the agent adapter, folds its events into session state, and offers
 * the high-level operations that buttons and contextual actions call. React
 * components never touch a `CodingAgent` directly.
 */
export class AgentController {
  private agent: CodingAgent | null = null;
  private unsubscribe: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly previewFile: string;

  constructor(private options: AgentControllerOptions) {
    this.previewFile = options.previewFile ?? "index.html";
  }

  private get view(): AgentView {
    return this.options.getView();
  }

  private set(patch: Partial<AgentView>): void {
    this.options.setView(patch);
  }

  private setSession(update: (session: SessionState) => SessionState): void {
    this.set({ session: update(this.view.session) });
  }

  // ---- connection ---------------------------------------------------------

  /** Connects to the configured agent and lists its projects. */
  async connect(): Promise<AgentAvailability> {
    this.disconnect();
    const agent = this.options.createAgent();
    this.agent = agent;
    this.set({
      agentName: agent.name,
      connecting: true,
      availability: null,
      projects: [],
      project: null,
      sessions: [],
      session: EMPTY_SESSION,
      diffs: [],
      previewHtml: null,
      testCommand: null,
    });
    this.unsubscribe = agent.subscribe((event) => this.onEvent(event));

    let availability: AgentAvailability;
    try {
      availability = await agent.connect();
    } catch (error) {
      availability = { available: false, detail: message(error), models: [] };
    }
    if (this.agent !== agent) return availability; // superseded by a later connect
    this.set({ availability, connecting: false });
    if (!availability.available) return availability;

    try {
      const { root, projects } = await agent.listProjects();
      if (this.options.workspace) {
        const workspace = this.options.workspace(root);
        this.set({ projectsRoot: root, projects: [workspace] });
        await this.selectProject(workspace);
        for (const server of this.options.toolServers ?? []) {
          const connected = (await agent.addToolServer?.(workspace, server)) ?? false;
          if (!connected) this.options.report?.(`The agent could not start "${server.name}" tools`, server.command.join(" "));
        }
        return availability;
      }
      this.set({ projectsRoot: root, projects });
      if (projects.length === 1) await this.selectProject(projects[0]);
    } catch (error) {
      this.options.report?.("Could not list projects", message(error));
    }
    return availability;
  }

  disconnect(): void {
    clearTimeout(this.refreshTimer);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.agent?.dispose();
    this.agent = null;
  }

  // ---- projects and sessions ----------------------------------------------

  async selectProject(project: AgentProject): Promise<void> {
    const agent = this.agent;
    if (!agent) return;
    this.set({ project, session: EMPTY_SESSION, sessions: [], diffs: [], previewHtml: null, testCommand: null });
    const [sessions, manifest] = await Promise.all([
      agent.listSessions(project).catch(() => []),
      agent.readFile(project, "package.json"),
    ]);
    if (this.view.project?.path !== project.path) return;
    let testCommand: string | null = null;
    try {
      if (manifest && (JSON.parse(manifest) as { scripts?: { test?: string } }).scripts?.test) testCommand = "npm test";
    } catch {
      /* not a JSON manifest */
    }
    this.set({ sessions, testCommand });
    await this.refreshPreview();
  }

  /** Makes a new project under the next free name and opens it. */
  async createProject(): Promise<boolean> {
    const agent = this.agent;
    if (!agent) return false;
    try {
      const { projectsRoot, projects } = this.view;
      const project = await agent.createProject(projectsRoot, nextProjectName(projects.map((item) => item.name)));
      this.set({ projects: [...this.view.projects, project] });
      await this.selectProject(project);
      return true;
    } catch (error) {
      this.options.report?.("Could not create a project", message(error));
      return false;
    }
  }

  /** Starts a fresh session in the selected project. */
  async newSession(): Promise<boolean> {
    const { project } = this.view;
    if (!this.agent || !project) return false;
    try {
      await this.agent.startSession(project, { askBeforeCommands: this.options.getPreferences().askBeforeCommands });
      this.set({ diffs: [] });
      await this.refreshSessions();
      return true;
    } catch (error) {
      this.options.report?.("Could not start a session", message(error));
      return false;
    }
  }

  /** Switches to an earlier session; its history is replayed into the timeline. */
  async resumeSession(sessionId: string): Promise<boolean> {
    const { project } = this.view;
    if (!this.agent || !project) return false;
    try {
      await this.agent.continueSession(project, sessionId);
      // Whatever the session changed is still on disk and still needs a decision.
      this.setSession((session) => ({
        ...session,
        status: Object.keys(session.changes).length > 0 ? "changed" : "idle",
      }));
      await this.refreshArtifacts();
      return true;
    } catch (error) {
      this.options.report?.("Could not open that session", message(error));
      return false;
    }
  }

  // ---- work ---------------------------------------------------------------

  /**
   * Gives the agent a task, starting a session first if there is none.
   * `context` is background the user did not type (e.g. what is selected).
   */
  async sendTask(text: string, mode: TaskMode = "build", context?: string): Promise<boolean> {
    const task = text.trim();
    if (!this.agent || !task) return false;
    if (this.view.session.status === "working" || this.view.session.status === "waiting") return false;
    if (!this.view.session.sessionId && !(await this.newSession())) return false;
    const sessionId = this.view.session.sessionId;
    if (!sessionId) return false;

    this.setSession((session) => taskSent(session, task, mode));
    try {
      await this.agent.sendTask(sessionId, {
        text: task,
        mode,
        context,
        model: this.options.getPreferences().model || undefined,
      });
      return true;
    } catch (error) {
      this.fail(sessionId, error);
      return false;
    }
  }

  /** Sends the last task again, e.g. after an error or a model change. */
  retry(): Promise<boolean> {
    const last = this.view.session.lastTask;
    if (!last) return Promise.resolve(false);
    this.setSession(errorDismissed);
    return this.sendTask(last.text, last.mode);
  }

  async stop(): Promise<void> {
    const { sessionId } = this.view.session;
    if (!this.agent || !sessionId) return;
    await this.agent.cancel(sessionId).catch((error) => this.options.report?.("Could not stop the agent", message(error)));
  }

  /** Answers the pending permission request or question. */
  async respond(reply: PermissionReply, answer?: string): Promise<void> {
    const { sessionId, request } = this.view.session;
    if (!this.agent || !sessionId || !request) return;
    this.setSession((session) => requestAnswered(session, request.requestId));
    try {
      await this.agent.respond(sessionId, request.requestId, reply, answer);
    } catch (error) {
      this.fail(sessionId, error);
    }
  }

  async runTests(): Promise<void> {
    const { session, testCommand } = this.view;
    if (!this.agent || !session.sessionId || !testCommand) return;
    this.setSession(testsRequested);
    try {
      await this.agent.runTests(session.sessionId, testCommand);
    } catch (error) {
      this.fail(session.sessionId, error);
    }
  }

  /** Puts the files back as they were before the last task. */
  async undo(): Promise<void> {
    const { sessionId } = this.view.session;
    if (!this.agent || !sessionId) return;
    try {
      await this.agent.undo(sessionId);
      this.setSession(changesUndone);
      this.set({ diffs: [] });
      await this.refreshPreview();
    } catch (error) {
      this.options.report?.("Could not undo", message(error));
    }
  }

  /** Keeps the changes; nothing is pending any more. */
  accept(): void {
    this.setSession(changesAccepted);
    this.set({ diffs: [] });
  }

  dismissError(): void {
    this.setSession(errorDismissed);
  }

  // ---- internals ----------------------------------------------------------

  private onEvent(event: AgentEvent): void {
    this.setSession((session) => reduceSession(session, event));
    if (event.sessionId !== this.view.session.sessionId) return;
    if (event.type === "file_changed" || event.type === "completed" || event.type === "cancelled") {
      // Several of these arrive together; read the files once they settle.
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => void this.refreshArtifacts(), 250);
    }
    if (event.type === "completed") void this.refreshSessions();
  }

  private fail(sessionId: string, error: unknown): void {
    this.onEvent({ type: "error", sessionId, at: Date.now(), message: message(error), retryable: true });
  }

  private async refreshSessions(): Promise<void> {
    const { project } = this.view;
    if (!this.agent || !project) return;
    const sessions = await this.agent.listSessions(project).catch(() => null);
    if (sessions && this.view.project?.path === project.path) this.set({ sessions });
  }

  private async refreshPreview(): Promise<void> {
    const { project } = this.view;
    if (!this.agent || !project) return;
    const html = await this.agent.readFile(project, this.previewFile);
    if (this.view.project?.path !== project.path) return;
    this.set({ previewHtml: html, previewVersion: this.view.previewVersion + 1 });
  }

  /** Re-reads what the session produced: the diffs and the page. */
  async refreshArtifacts(): Promise<void> {
    const { sessionId } = this.view.session;
    if (!this.agent || !sessionId) return;
    const [diffs] = await Promise.all([this.agent.getChanges(sessionId).catch(() => null), this.refreshPreview()]);
    if (diffs && this.view.session.sessionId === sessionId) this.set({ diffs });
  }
}

/** The first of site-1, site-2… that is not taken. */
export function nextProjectName(taken: string[]): string {
  let n = 1;
  while (taken.includes(`site-${n}`)) n++;
  return `site-${n}`;
}
