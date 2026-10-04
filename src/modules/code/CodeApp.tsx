import { ArrowUp, FolderGit2, History, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";
import { Island } from "../../components/agent/Island";
import { ModelPicker } from "../../components/agent/ModelPicker";
import { Sheet } from "../../components/agent/Sheet";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import type { TaskMode } from "../../core/agent/types";
import { Focusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { agentController, contextEngine } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { askMove } from "../../core/suggest";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useSuggestions } from "../../hooks/useSuggestions";
import { useAgentStore } from "../../stores/agentStore";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import { ChangesPane } from "./ChangesPane";
import { CHANGE_PREFIX, ELEMENT_SUGGESTION_INSTRUCTIONS, PREVIEW_PREFIX, PROMPT_ID, elementKind, labelElement, useCodeUi } from "./codeUi";
import { agentContext, changeContext, elementContext, type CodeOps, type CodeView } from "./contexts";
import { codeIslandView } from "./islandView";
import { PreviewPane } from "./PreviewPane";
import { codeSituation } from "./situation";

/** Starting points, offered until the assistant has suggestions of its own. */
const STARTERS = ["Change the heading to BrainOS", "Add a dark colour theme", "Add a pricing section with three plans"];

function send(text: string, mode: TaskMode = "build"): void {
  useCodeUi.setState({ draft: "", mode: "build", sheet: null });
  // The task is now the subject, not whatever was pointed at: when the agent
  // finishes, the actions on offer should be about its result.
  contextEngine.setEntity(null);
  void agentController.sendTask(text, mode, ELEMENT_SUGGESTION_INSTRUCTIONS);
}

/** Everything the contextual actions can do, bound to the controller and view. */
const ops: CodeOps = {
  compose: (prefill, mode) => {
    useCodeUi.setState((ui) => ({ draft: prefill ?? ui.draft, mode: mode ?? ui.mode, sheet: null }));
    // Through the Input Engine, like any other change of focus.
    inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system");
  },
  send,
  retry: () => void agentController.retry(),
  stop: () => void agentController.stop(),
  respond: (reply, answer) => void agentController.respond(reply, answer),
  runTests: () => void agentController.runTests(),
  undo: () => void agentController.undo(),
  accept: () => agentController.accept(),
  dismissError: () => agentController.dismissError(),
  newSession: () => void agentController.newSession(),
  continueLatest: () => {
    const latest = useAgentStore.getState().sessions[0];
    if (latest) void agentController.resumeSession(latest.id);
  },
  show: (sheet) => useCodeUi.setState({ sheet }),
  showChange: (path) => useCodeUi.setState({ sheet: "changes", selectedChange: path }),
  toggleDetails: () => useCodeUi.setState((ui) => ({ details: !ui.details })),
  pickModel: () => useCodeUi.setState({ sheet: "model" }),
  reconnect: () =>
    void agentController.connect().then(() => {
      // Looking again and finding the same nothing should still say so.
      const { availability, projects, projectsRoot } = useAgentStore.getState();
      if (availability?.available && projects.length === 0) notify("Still no projects", `Looked in ${projectsRoot}`);
    }),
  useMockAgent: () => useSettings.getState().patch("agent", { backend: "mock" }),
  goHome: () => void inputEngine.dispatch({ type: "HOME" }, "system"),
  say: (title, detail) => notify(title, detail),
};

const ASK = askMove((text) => send(text));

const closeSheet = () => useCodeUi.setState({ sheet: null });

/** Projects and their earlier sessions, to choose from. */
function ProjectList() {
  const { projects, project, sessions, session, projectsRoot } = useAgentStore();

  return (
    <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1">
      <FocusButton
        id="code.project.new"
        label="New project"
        icon={<Plus />}
        block
        onSelect={() => void agentController.createProject().then((created) => created && closeSheet())}
      />
      {projects.length === 0 && (
        <p className="px-2 text-[1rem] leading-relaxed text-muted">
          No projects in <span className="font-mono text-text">{projectsRoot}</span> yet.
        </p>
      )}
      {projects.map((item, index) => (
        <Focusable
          key={item.path}
          id={`code.project.${index}`}
          priority={item.path === project?.path ? 2 : index === 0 ? 1 : 0}
          active={item.path === project?.path}
          onSelect={() => {
            void agentController.selectProject(item);
            if (projects.length === 1) closeSheet();
          }}
          className="fx-ring row"
        >
          <FolderGit2 className="size-[1.2rem] flex-none" />
          <span className="truncate text-[1.05rem] font-semibold">{item.name}</span>
        </Focusable>
      ))}

      {project && (
        <>
          <div className="mt-4 px-1 text-[0.95rem] font-semibold text-muted">Earlier work in {project.name}</div>
          <FocusButton
            id="code.session.new"
            label="Start fresh"
            icon={<Plus />}
            block
            onSelect={() => {
              ops.newSession();
              closeSheet();
            }}
          />
          {sessions.slice(0, 6).map((item, index) => (
            <Focusable
              key={item.id}
              id={`code.session.${index}`}
              active={item.id === session.sessionId}
              onSelect={() => {
                void agentController.resumeSession(item.id);
                closeSheet();
              }}
              className="fx-ring row"
            >
              <History className="size-[1.1rem] flex-none" />
              <span className="truncate text-[0.98rem]">{item.title}</span>
            </Focusable>
          ))}
        </>
      )}
    </div>
  );
}

function TestResult() {
  const lastTest = useAgentStore((s) => s.session.lastTest);
  if (!lastTest) return <p className="text-[1.05rem] text-muted">The checks have not been run yet.</p>;
  return (
    <>
      <div className={`mb-3 text-[1.1rem] font-semibold ${lastTest.passed ? "text-[var(--sig-controller)]" : "text-[var(--sig-websocket)]"}`}>
        {lastTest.summary}
      </div>
      <pre className="scroll-y m-0 min-h-0 flex-1 rounded-xl bg-black/35 px-4 py-3 font-mono text-[0.9rem] leading-[1.6] text-text/85">
        {lastTest.output}
      </pre>
    </>
  );
}

/**
 * A control surface for a coding agent, not an editor. The page being built
 * fills the screen; a status island says what the assistant is doing in
 * plain words; the contextual actions steer it. Lists and details (projects,
 * what changed, check results, the model) open as sheets only when asked for.
 */
export default function CodeApp() {
  const store = useAgentStore();
  const { draft, mode, sheet, elements, details } = useCodeUi();
  const { entityId } = useContextState();
  const { session, availability, project } = store;
  const busy = session.status === "working" || session.status === "waiting";
  const ready = Boolean(availability?.available && project);

  useEffect(() => {
    if (useAgentStore.getState().availability === null && !useAgentStore.getState().connecting) {
      void agentController.connect();
    }
  }, []);

  // With several projects and none chosen, the list is the first thing to see.
  const mustChoose = Boolean(availability?.available && !project && store.projects.length > 0);
  useEffect(() => {
    if (mustChoose) useCodeUi.setState({ sheet: "projects" });
  }, [mustChoose]);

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

  // What fits this page, or the element pointed at, right now. Until the
  // model has answered, the assistant's own follow-ups stand in.
  const pointed = (entityId?.startsWith(PREVIEW_PREFIX) && elements.find((item) => item.id === entityId)) || null;
  const text = codeSituation(view, elements, pointed);
  const ideas = useSuggestions(text === null ? null : { text, moves: [ASK] }).map((idea) => idea.label);
  const general = !pointed && ideas.length ? ideas : session.suggestions;
  const forElements = useMemo(
    () => (pointed && ideas.length ? { ...session.targetSuggestions, [elementKind(pointed)]: ideas } : session.targetSuggestions),
    // `ideas` is a new array each render; its content is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pointed, ideas.join("|"), session.targetSuggestions],
  );

  // What can be done about the conversation with the agent, whatever is selected.
  useContextProvider(
    "code.agent",
    () => agentContext({ ...view, session: { ...view.session, suggestions: general } }, ops),
    [view, general.join("|")],
  );

  // Pointing at something specific offers actions for that thing instead.
  const files = useMemo(
    () => (store.diffs.length ? store.diffs : Object.values(session.changes)),
    [store.diffs, session.changes],
  );
  useContextProvider(
    "code.entity",
    ({ entityId: id }) => {
      // While the agent is working or asking, its state is what matters:
      // Stop and Allow must never be hidden behind an element's actions.
      if (!id || busy) return null;
      if (id.startsWith(PREVIEW_PREFIX)) {
        const element = elements.find((item) => item.id === id);
        return element ? elementContext(element, false, ops, forElements) : null;
      }
      if (id.startsWith(CHANGE_PREFIX)) {
        const file = files[Number(id.slice(CHANGE_PREFIX.length))];
        return file ? changeContext(file.path, false, ops) : null;
      }
      return null;
    },
    [elements, files, busy, forElements],
    10,
  );

  // Back lets go of a selected element before it leaves the app, which
  // brings the agent's own actions (Accept, Undo…) back.
  const holdingEntity = Boolean(entityId?.startsWith(PREVIEW_PREFIX) || entityId?.startsWith(CHANGE_PREFIX));
  useEffect(() => {
    if (!holdingEntity || sheet) return;
    return pushBackHandler(() => {
      contextEngine.setEntity(null);
      return true;
    });
  }, [holdingEntity, sheet]);

  const submit = () => {
    if (draft.trim() && ready && !busy) send(draft, mode);
  };

  const selected = elements.find((item) => item.id === entityId);
  const island = {
    connecting: store.connecting || availability === null,
    agentAvailable: availability?.available ?? false,
    projectName: project?.name ?? null,
    hasProjects: store.projects.length > 0,
    session,
    selectedLabel: selected ? labelElement(selected) : null,
  };
  const toggleDetails = useCallback((open: boolean) => useCodeUi.setState({ details: open }), []);

  return (
    <div className="relative h-full">
      <div className="absolute inset-0">
        {ready ? (
          <PreviewPane interactive={sheet === null} />
        ) : (
          <div className="grid h-full place-items-center text-center">
            <div>
              <div className="font-display text-[2.2rem] font-light leading-tight">
                {island.connecting ? "Getting the assistant ready" : availability?.available ? (island.hasProjects ? "Choose a project to begin" : "No projects yet") : "The assistant isn't running"}
              </div>
              <p className="mx-auto mt-4 max-w-[36rem] text-[1.15rem] leading-relaxed text-muted">
                {island.connecting
                  ? "This takes a few seconds the first time."
                  : availability?.available
                    ? island.hasProjects
                      ? "Your page will appear here. Point at anything on it to change it."
                      : `BrainOS looks for projects in ${store.projectsRoot}. Choose Projects below to make a new one.`
                    : "Choose Try again below. If it keeps failing, the assistant may not be installed."}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Hidden under a sheet, so focus moves into the sheet instead of staying behind it. */}
      {sheet === null && (
        <Island
          id="code.island"
          view={codeIslandView(island)}
          idle={codeIslandView(island, true)}
          open={details}
          onToggle={toggleDetails}
        />
      )}

      {ready && sheet === null && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex flex-col items-center gap-[0.7rem]">
          {!busy && !draft && (
            <div className="flex flex-wrap justify-center gap-2">
              {(general.length ? general : STARTERS).map((suggestion, index) => (
                <FocusButton
                  key={suggestion}
                  id={`code.suggest.${index}`}
                  label={suggestion}
                  onSelect={() => send(suggestion)}
                  className="scene-chip"
                />
              ))}
            </div>
          )}
          <div className="flex w-[44rem] max-w-[90%] gap-2">
            <TextTarget
              id={PROMPT_ID}
              value={draft}
              onChange={(next) => useCodeUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }))}
              onSubmit={submit}
              placeholder={
                mode === "plan"
                  ? "Say what to plan, and nothing will change yet"
                  : island.selectedLabel
                    ? `Say what to do with the ${island.selectedLabel.split(" ")[0].toLowerCase()}`
                    : "Say what you would like to change"
              }
              className="scene-prompt flex-1"
            />
            <FocusButton
              id="code.send"
              label="Send"
              icon={<ArrowUp />}
              disabled={busy || !draft.trim()}
              onSelect={submit}
              className="scene-chip !min-h-[3.6rem]"
            />
          </div>
        </div>
      )}

      {sheet === "projects" && (
        <Sheet title="Projects" onClose={closeSheet}>
          <ProjectList />
        </Sheet>
      )}
      {sheet === "model" && (
        <Sheet title="Assistant model" aside={store.agentName} onClose={closeSheet}>
          <ModelPicker idPrefix="code.model" availability={availability} onClose={closeSheet} />
        </Sheet>
      )}
      {sheet === "changes" && (
        <Sheet title="What changed" size="wide" onClose={closeSheet}>
          <ChangesPane />
        </Sheet>
      )}
      {sheet === "tests" && (
        <Sheet title="Check results" size="wide" onClose={closeSheet}>
          <TestResult />
        </Sheet>
      )}
    </div>
  );
}
