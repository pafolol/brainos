import { ArrowUp, Cpu, FolderGit2, History, ListChecks, Plus } from "lucide-react";
import { useEffect, useMemo } from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import type { TaskMode } from "../../core/agent/types";
import { Focusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { agentController, contextEngine } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useAgentStore } from "../../stores/agentStore";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import { ChangesPane } from "./ChangesPane";
import { CHANGE_PREFIX, PREVIEW_PREFIX, PROMPT_ID, useCodeUi, type CodeTab } from "./codeUi";
import { agentContext, changeContext, elementContext, type CodeOps, type CodeView } from "./contexts";
import { PreviewPane } from "./PreviewPane";
import { Timeline } from "./Timeline";

/** Tasks that can be given with one selection, for users who cannot type quickly. */
const SUGGESTIONS = ["Change the heading to BrainOS", "Add a dark colour theme", "Add a pricing section with three plans"];

const TABS: { id: CodeTab; label: string }[] = [
  { id: "preview", label: "Preview" },
  { id: "changes", label: "Changes" },
  { id: "tests", label: "Tests" },
];

function send(text: string, mode: TaskMode = "build"): void {
  useCodeUi.setState({ draft: "", mode: "build" });
  // The task is now the subject, not whatever was pointed at: when the agent
  // finishes, the actions on offer should be about its result.
  contextEngine.setEntity(null);
  void agentController.sendTask(text, mode);
}

/** Everything the contextual actions can do, bound to the controller and view. */
const ops: CodeOps = {
  compose: (prefill, mode) => {
    useCodeUi.setState((ui) => ({ draft: prefill ?? ui.draft, mode: mode ?? ui.mode }));
    // Through the Input Engine, like any other change of focus.
    inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system");
  },
  send,
  retry: () => void agentController.retry(),
  stop: () => void agentController.stop(),
  respond: (reply, answer) => void agentController.respond(reply, answer),
  runTests: () => {
    useCodeUi.setState({ tab: "tests" });
    void agentController.runTests();
  },
  undo: () => void agentController.undo(),
  accept: () => agentController.accept(),
  dismissError: () => agentController.dismissError(),
  newSession: () => void agentController.newSession(),
  continueLatest: () => {
    const latest = useAgentStore.getState().sessions[0];
    if (latest) void agentController.resumeSession(latest.id);
  },
  showTab: (tab) => useCodeUi.setState({ tab }),
  showChange: (path) => useCodeUi.setState({ tab: "changes", selectedChange: path }),
  toggleDetails: () => useCodeUi.setState((ui) => ({ details: !ui.details })),
  pickModel: () => useCodeUi.setState({ modelPicker: true }),
  reconnect: () => void agentController.connect(),
  useMockAgent: () => useSettings.getState().patch("agent", { backend: "mock" }),
  goHome: () => void inputEngine.dispatch({ type: "HOME" }, "system"),
  say: (title, detail) => notify(title, detail),
};

function ModelPicker() {
  const availability = useAgentStore((s) => s.availability);
  const model = useSettings((s) => s.agent.model);
  const choose = (id: string) => {
    useSettings.getState().patch("agent", { model: id });
    useCodeUi.setState({ modelPicker: false });
  };

  useEffect(
    () =>
      pushBackHandler(() => {
        useCodeUi.setState({ modelPicker: false });
        return true;
      }),
    [],
  );

  return (
    <>
      <SectionTitle aside="Esc to close">Model</SectionTitle>
      <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1">
        <Focusable id="code.model.default" priority={2} active={model === ""} onSelect={() => choose("")} className="fx-ring row">
          <span className="min-w-0">
            <span className="block truncate text-[1rem] font-semibold">Agent default</span>
            <span className="block truncate text-[0.85rem] text-muted">{availability?.defaultModel ?? "not set"}</span>
          </span>
        </Focusable>
        {availability?.models.map((item, index) => (
          <Focusable
            key={item.id}
            id={`code.model.${index}`}
            active={item.id === model}
            onSelect={() => choose(item.id)}
            className="fx-ring row"
          >
            <span className="min-w-0">
              <span className="block truncate text-[1rem] font-semibold">{item.label}</span>
              <span className="block truncate text-[0.85rem] text-muted">{item.provider}</span>
            </span>
          </Focusable>
        ))}
      </div>
    </>
  );
}

function ProjectPane() {
  const { projects, project, sessions, session, availability, connecting, agentName, projectsRoot } = useAgentStore();
  const model = useSettings((s) => s.agent.model);

  return (
    <>
      <SectionTitle aside={projects.length ? undefined : projectsRoot}>Projects</SectionTitle>
      <div className="flex flex-col gap-1.5">
        {projects.map((item, index) => (
          <Focusable
            key={item.path}
            id={`code.project.${index}`}
            priority={index === 0 ? 1 : 0}
            active={item.path === project?.path}
            onSelect={() => void agentController.selectProject(item)}
            className="fx-ring row"
          >
            <FolderGit2 className="size-[1.2rem] flex-none" />
            <span className="truncate text-[1.02rem] font-semibold">{item.name}</span>
          </Focusable>
        ))}
        {availability?.available && projects.length === 0 && (
          <p className="px-2 text-[0.95rem] leading-relaxed text-muted">
            No folders here yet. Create one with <span className="font-mono text-text">npm run sample</span>.
          </p>
        )}
      </div>

      {project && (
        <>
          <div className="mt-5">
            <SectionTitle>Sessions</SectionTitle>
          </div>
          <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1">
            <FocusButton id="code.session.new" label="New session" icon={<Plus />} block onSelect={ops.newSession} />
            {sessions.slice(0, 5).map((item, index) => (
              <Focusable
                key={item.id}
                id={`code.session.${index}`}
                active={item.id === session.sessionId}
                onSelect={() => void agentController.resumeSession(item.id)}
                className="fx-ring row"
              >
                <History className="size-[1.1rem] flex-none" />
                <span className="truncate text-[0.95rem]">{item.title}</span>
              </Focusable>
            ))}
          </div>
        </>
      )}

      <div className="mt-auto flex flex-col gap-2 pt-4">
        <div className="rounded-xl bg-panel-strong px-4 py-3 text-[0.9rem] leading-snug">
          <div className="flex items-center gap-2 font-semibold text-text">
            <span className="status-dot" data-on={availability?.available ?? false} />
            {agentName || "Agent"}
          </div>
          <div className="mt-1 text-muted">
            {connecting ? "Connecting…" : availability ? (availability.available ? availability.detail : "Not available") : "Not connected"}
          </div>
        </div>
        <FocusButton
          id="code.model"
          label="Model"
          icon={<Cpu />}
          block
          disabled={!availability?.available}
          trailing={<span className="max-w-[9rem] truncate font-mono text-[0.82rem]">{model ? model.split("/").pop() : "default"}</span>}
          onSelect={ops.pickModel}
        />
      </div>
    </>
  );
}

function TestsPane() {
  const lastTest = useAgentStore((s) => s.session.lastTest);
  const testCommand = useAgentStore((s) => s.testCommand);
  if (!lastTest) {
    return (
      <div className="grid h-full place-items-center text-[1.05rem] text-muted">
        {testCommand ? `No test run yet. "Test" runs ${testCommand}.` : "This project has no test script."}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-3">
      <div className={`text-[1.1rem] font-semibold ${lastTest.passed ? "text-[var(--sig-controller)]" : "text-[var(--sig-websocket)]"}`}>
        {lastTest.summary}
      </div>
      <pre className="scroll-y m-0 min-h-0 flex-1 rounded-xl bg-black/35 px-4 py-3 font-mono text-[0.9rem] leading-[1.6] text-text/85">
        {lastTest.output}
      </pre>
    </div>
  );
}

/**
 * A control surface for a coding agent, not an editor: pick a project, give
 * a task, watch what the agent does, and steer it with the contextual
 * actions at the bottom of the screen.
 */
export default function CodeApp() {
  const store = useAgentStore();
  const { draft, mode, tab, modelPicker, elements } = useCodeUi();
  const { session, availability, project } = store;
  const busy = session.status === "working" || session.status === "waiting";
  const ready = Boolean(availability?.available && project);

  useEffect(() => {
    if (useAgentStore.getState().availability === null && !useAgentStore.getState().connecting) {
      void agentController.connect();
    }
  }, []);

  // Fresh changes are worth looking at; failing tests are worth reading.
  useEffect(() => {
    if (session.status === "tests_failed") useCodeUi.setState({ tab: "tests" });
    else if (session.status === "changed") useCodeUi.setState({ tab: "preview" });
  }, [session.status]);

  const view: CodeView = useMemo(
    () => ({
      availability: store.availability,
      connecting: store.connecting,
      agentName: store.agentName,
      projectName: store.project?.name ?? null,
      hasProjects: store.projects.length > 0,
      hasEarlierSessions: store.sessions.length > 0,
      testCommand: store.testCommand,
      session: store.session,
    }),
    [store],
  );

  // What can be done about the conversation with the agent, whatever is selected.
  useContextProvider("code.agent", () => agentContext(view, ops), [view]);

  // Pointing at something specific offers actions for that thing instead.
  const files = useMemo(
    () => (store.diffs.length ? store.diffs : Object.values(session.changes)),
    [store.diffs, session.changes],
  );
  useContextProvider(
    "code.entity",
    ({ entityId }) => {
      // While the agent is working or asking, its state is what matters:
      // Stop and Allow must never be hidden behind an element's actions.
      if (!entityId || busy) return null;
      if (entityId.startsWith(PREVIEW_PREFIX)) {
        const element = elements.find((item) => item.id === entityId);
        return element ? elementContext(element, false, ops) : null;
      }
      if (entityId.startsWith(CHANGE_PREFIX)) {
        const file = files[Number(entityId.slice(CHANGE_PREFIX.length))];
        return file ? changeContext(file.path, false, ops) : null;
      }
      return null;
    },
    [elements, files, busy],
    10,
  );

  // Back lets go of a selected element before it leaves the app, which
  // brings the agent's own actions (Accept, Undo…) back.
  const { entityId } = useContextState();
  const holdingEntity = Boolean(entityId?.startsWith(PREVIEW_PREFIX) || entityId?.startsWith(CHANGE_PREFIX));
  useEffect(() => {
    if (!holdingEntity) return;
    return pushBackHandler(() => {
      contextEngine.setEntity(null);
      return true;
    });
  }, [holdingEntity]);

  const submit = () => {
    if (draft.trim() && !busy) send(draft, mode);
  };

  return (
    <div className="grid h-full grid-cols-[19rem_minmax(0,1fr)_minmax(0,1.05fr)] gap-[1.2rem]">
      <aside className="panel flex min-h-0 flex-col p-4">{modelPicker ? <ModelPicker /> : <ProjectPane />}</aside>

      <section className="panel flex min-h-0 flex-col gap-3 p-4">
        <Timeline />
        <div className="flex flex-none flex-wrap gap-2">
          {SUGGESTIONS.map((suggestion, index) => (
            <FocusButton
              key={suggestion}
              id={`code.suggest.${index}`}
              label={suggestion}
              disabled={!ready || busy}
              onSelect={() => send(suggestion)}
              className="!min-h-[2.8rem] !text-[0.95rem]"
            />
          ))}
        </div>
        <div className="flex flex-none gap-2">
          <TextTarget
            id={PROMPT_ID}
            value={draft}
            onChange={(next) => useCodeUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }))}
            onSubmit={submit}
            placeholder={mode === "plan" ? "Describe what to plan, then press Enter" : "Describe a task, then press Enter"}
            className="flex-1"
          />
          <FocusButton
            id="code.mode"
            label={mode === "plan" ? "Plan" : "Build"}
            icon={<ListChecks />}
            active={mode === "plan"}
            onSelect={() => useCodeUi.setState({ mode: mode === "plan" ? "build" : "plan" })}
          />
          <FocusButton id="code.send" label="Send" icon={<ArrowUp />} disabled={!ready || busy || !draft.trim()} onSelect={submit} />
        </div>
      </section>

      <section className="panel flex min-h-0 flex-col gap-3 p-4">
        <div className="flex flex-none gap-2">
          {TABS.map((item) => (
            <FocusButton
              key={item.id}
              id={`code.tab.${item.id}`}
              label={item.label}
              active={tab === item.id}
              onSelect={() => useCodeUi.setState({ tab: item.id })}
              className="!min-h-[2.8rem]"
              trailing={
                item.id === "changes" && files.length ? (
                  <span className="font-mono text-[0.85rem]">{files.length}</span>
                ) : undefined
              }
            />
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {tab === "preview" ? <PreviewPane /> : tab === "changes" ? <ChangesPane /> : <TestsPane />}
        </div>
      </section>
    </div>
  );
}
