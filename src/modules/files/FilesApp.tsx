import { ArrowLeft, CalendarDays, Check, Circle, List, Pencil, Plus, Search, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardSheet } from "../../components/keyboard/KeyboardSheet";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import { Focusable } from "../../core/focus/Focusable";
import { moduleScope } from "../../core/focus/types";
import { matches } from "../../core/search/match";
import { pushBackHandler } from "../../core/shell/shell";
import { refreshSuggestionKey } from "../../core/suggest";
import type { Situation, Suggestion } from "../../core/suggest/types";
import { useContextProvider } from "../../hooks/useContextActions";
import { useSuggestions } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import { DEFAULT_LISTS, REMINDER_CATEGORIES, listIdeasSituation, parseListIdeas, tasksForDate, todayKey, type IdeasByList, type ReminderCategory } from "./reminders/model";
import { ReminderCalendar } from "./reminders/ReminderCalendar";
import { tasksMoves, tasksSituation } from "./reminders/situation";
import { useReminders } from "./reminders/store";

type Screen = "tasks" | "date" | "lists" | "add";

interface TaskDraft {
  title: string;
  date: string;
  category: ReminderCategory;
}

const DATE_FORMAT = new Intl.DateTimeFormat("es-ES", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function formatDay(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return DATE_FORMAT.format(new Date(year, month - 1, day));
}

function formatHeading(dateKey: string): string {
  if (dateKey !== todayKey()) return formatDay(dateKey);
  const [year, month, day] = dateKey.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(new Date(year, month - 1, day));
  return `HOY — ${day} DE ${monthName.toLocaleUpperCase("es-ES")}`;
}

function initialDraft(date: string): TaskDraft {
  return { title: "", date, category: "Otro" };
}

function categoryForList(name: string): ReminderCategory {
  const normalized = name.toLocaleLowerCase("es");
  return REMINDER_CATEGORIES.find((category) => category.toLocaleLowerCase("es") === normalized) ?? (normalized === "mercado" ? "Compras" : "Otro");
}

export default function FilesApp() {
  const lists = useReminders((state) => state.lists);
  const tasks = useReminders((state) => state.tasks);
  const selectedDate = useReminders((state) => state.selectedDate);
  const selectedListId = useReminders((state) => state.selectedListId);
  const selectedTaskId = useReminders((state) => state.selectedTaskId);
  const [screen, setScreen] = useState<Screen>("tasks");
  const [draft, setDraft] = useState<TaskDraft>(() => initialDraft(selectedDate));
  const [draftDateOpen, setDraftDateOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [newListName, setNewListName] = useState("");
  const [listError, setListError] = useState("");
  const [formError, setFormError] = useState("");
  const [aiIdeas, setAiIdeas] = useState<IdeasByList>({});
  const [aiKeySaved, setAiKeySaved] = useState<boolean | null>(null);
  /** Words typed into the task search; while there are any, tasks of every day are listed. */
  const [search, setSearch] = useState("");
  const searchWords = search.trim();
  // The search belongs to the tasks screen; leaving it ends the search.
  useEffect(() => {
    if (screen !== "tasks") setSearch("");
  }, [screen]);
  // Typing can hide the task a delete confirmation names, so the confirmation is dropped.
  useEffect(() => setPendingDeleteId(null), [searchWords]);
  /** The task or list whose name is being rewritten in the keyboard sheet. */
  const [editing, setEditing] = useState<{ kind: "task" | "list"; id: string } | null>(null);
  const [editText, setEditText] = useState("");

  const startEdit = (kind: "task" | "list", id: string, current: string) => {
    setEditText(current);
    setEditing({ kind, id });
  };

  const saveEdit = () => {
    if (!editing) return;
    const reminders = useReminders.getState();
    const saved = editing.kind === "task" ? reminders.renameTask(editing.id, editText) : reminders.renameList(editing.id, editText);
    // The sheet closes either way, so a refusal is said out loud.
    if (!saved) {
      const why = !editText.trim() ? "El nombre no puede quedar vacío." : editing.kind === "list" ? "Ya existe una lista con ese nombre." : "La tarea ya no existe.";
      notify("No se guardó el cambio", why, "warning");
    }
  };
  const suggestionsEnabled = useSettings((state) => state.suggestions.enabled);
  const deliveredIdeas = useRef<Suggestion[] | null>(null);

  const currentList = lists.find((list) => list.id === selectedListId) ?? lists[0] ?? DEFAULT_LISTS[0];
  const visibleTasks = useMemo(
    () => (searchWords ? tasks.filter((task) => matches(searchWords, task.title)) : tasksForDate(tasks, selectedDate)),
    [tasks, selectedDate, searchWords],
  );
  const currentTask = visibleTasks.find((task) => task.id === selectedTaskId) ?? visibleTasks[0] ?? null;
  const listSignature = lists.map((list) => `${list.id}:${list.name}`).join("|");

  useEffect(() => {
    let current = true;
    void refreshSuggestionKey().then((saved) => {
      if (!current) return;
      setAiKeySaved(saved);
      // The user asked to turn on Reminders' AI suggestions. Do so when their
      // own API key exists; BrainOS still respects the daily allowance.
      if (saved) useSettings.getState().patch("suggestions", { enabled: true });
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => setAiIdeas({}), [listSignature]);

  const acceptListIdeas = useCallback((argument: string) => {
    const parsed = parseListIdeas(argument, useReminders.getState().lists);
    if (parsed) setAiIdeas(parsed);
  }, []);

  // One existing BrainOS suggestion request returns a small set of ideas for
  // every list. It sends only list ids/names, never the user's task contents.
  const ideasSituation = useMemo<Situation | null>(() => {
    if (screen === "date" || !suggestionsEnabled || aiKeySaved !== true) return null;
    if (screen === "tasks") {
      return {
        text: tasksSituation(selectedDate, lists, tasks, currentList.id),
        moves: tasksMoves(tasks, {
          add: (title) =>
            useReminders.getState().addTask({ title, date: selectedDate, listId: currentList.id, category: categoryForList(currentList.name) }),
          toggle: (id) => useReminders.getState().toggleTask(id),
          goTo: (date) => useReminders.getState().selectDate(date),
        }),
      };
    }
    if (screen === "add") {
      const taskIdeaMove = {
        id: "choose_task_title_idea",
        describe: "fills the reminder task name with one concise, useful Spanish task idea for the selected list",
        accepts: (argument: string) => argument.trim().length >= 2 && argument.trim().length <= 80,
        run: (argument: string) => setDraft((current) => ({ ...current, title: argument.trim() })),
      };
      return {
        text: [
          "Module: BrainOS Reminders. The user is creating a task.",
          `Selected list: ${currentList.name}. Category: ${draft.category}. Date: ${draft.date}.`,
          "Suggest useful, concrete task titles in natural Spanish that fit this list. Do not suggest list names or generic actions. Return the task title as the move argument and a short button label.",
        ].join("\n"),
        moves: [taskIdeaMove],
      };
    }
    return {
      text: listIdeasSituation(lists),
      moves: [
        {
          id: "suggest_tasks_for_lists",
          describe: "returns JSON with two or three short Spanish task ideas for every exact list id",
          accepts: (argument) => parseListIdeas(argument, lists) !== null,
          run: acceptListIdeas,
        },
      ],
    };
  }, [screen, suggestionsEnabled, aiKeySaved, lists, listSignature, acceptListIdeas, currentList.id, currentList.name, draft.category, draft.date, tasks, selectedDate]);
  const generatedIdeas = useSuggestions(ideasSituation);

  useEffect(() => {
    const delivery = generatedIdeas[0] ? generatedIdeas : null;
    if (!delivery) {
      deliveredIdeas.current = null;
      return;
    }
    if (deliveredIdeas.current === delivery) return;
    deliveredIdeas.current = delivery;
    if (screen !== "lists") return;
    // The allowed move only transfers validated ideas into this view. It does
    // not create a task; the user chooses each idea explicitly below its list.
    delivery[0].run();
  }, [generatedIdeas, screen]);

  const taskTitleIdeas = screen === "add" ? generatedIdeas : [];
  const dayIdeas = screen === "tasks" ? generatedIdeas : [];

  // Keep the action bar's selected task in step with focus navigation, not just
  // mouse clicks. This is the boundary future external selection events can use.
  useEffect(
    () =>
      useFocusStore.subscribe((state, previous) => {
        if (state.focusedId === previous.focusedId || !state.focusedId) return;
        const match = /^(?:reminders\.task|reminders\.complete|reminders\.edit)\.(.+)$/.exec(state.focusedId);
        if (match && useReminders.getState().tasks.some((task) => task.id === match[1])) {
          useReminders.getState().selectTask(match[1]);
        }
      }),
    [],
  );

  const changeDate = useCallback(() => {
    setScreen("date");
    setDraftDateOpen(false);
  }, []);

  const openLists = useCallback(() => {
    setScreen("lists");
    setListError("");
  }, []);

  const saveTask = useCallback(() => {
    const cleanTitle = draft.title.trim();
    if (!cleanTitle) {
      setFormError("Escribe un nombre para la tarea.");
      return;
    }
    useReminders.getState().addTask({ ...draft, title: cleanTitle, listId: useReminders.getState().selectedListId });
    setFormError("");
    setScreen("tasks");
  }, [draft]);

  const addTask = useCallback(() => {
    if (screen === "add") {
      saveTask();
      return;
    }
    setDraft(initialDraft(useReminders.getState().selectedDate));
    setFormError("");
    setDraftDateOpen(false);
    setScreen("add");
  }, [saveTask, screen]);

  const deleteTask = useCallback(() => {
    if (!currentTask) return;
    if (pendingDeleteId === currentTask.id) {
      useReminders.getState().deleteTask(currentTask.id);
      setPendingDeleteId(null);
      return;
    }
    if (pendingDeleteId) return;
    setPendingDeleteId(currentTask.id);
  }, [currentTask, pendingDeleteId]);

  // The action order is intentional: slot 1/top, 2/left, 3/bottom, 4/right.
  // These named actions are the clean hand-off point for future external input.
  useContextProvider(
    "reminders.zones",
    () => ({
      id: "reminders.zones",
      label: currentTask ? "Recordatorios" : "Recordatorios del día",
      detail: currentTask ? currentTask.title : `Todas las listas · ${formatDay(selectedDate)}`,
      actions: [
        { id: "changeDate", label: "Fecha", icon: "history", description: "Elegir otro día", execute: changeDate },
        { id: "openLists", label: "Listas", icon: "plan", description: "Cambiar o crear una lista", execute: openLists },
        {
          id: "deleteTask",
          label: pendingDeleteId === currentTask?.id ? "Confirmar" : "Eliminar",
          icon: pendingDeleteId === currentTask?.id ? "check" : "delete",
          description: currentTask
            ? pendingDeleteId === currentTask.id
              ? `Confirma que quieres eliminar «${currentTask.title}»`
              : `Eliminar «${currentTask.title}»`
            : "Selecciona una tarea primero",
          disabled: screen !== "tasks" || !currentTask || Boolean(pendingDeleteId && pendingDeleteId !== currentTask.id),
          execute: deleteTask,
        },
        { id: "addTask", label: screen === "add" ? "Guardar" : "Agregar", icon: "new", description: "Crear una tarea", execute: addTask },
      ],
    }),
    [currentTask?.id, currentTask?.title, currentList.name, selectedDate, screen, pendingDeleteId, changeDate, openLists, deleteTask, addTask],
  );

  useEffect(
    () =>
      pushBackHandler(() => {
        // The keyboard sheet owns Back while it is open.
        if (focusManager.scope !== moduleScope("files")) return false;
        if (searchWords && screen === "tasks") {
          setSearch("");
          return true;
        }
        if (pendingDeleteId) {
          setPendingDeleteId(null);
          return true;
        }
        if (draftDateOpen) {
          setDraftDateOpen(false);
          return true;
        }
        if (screen !== "tasks") {
          setScreen("tasks");
          return true;
        }
        return false;
      }),
    [draftDateOpen, pendingDeleteId, screen, searchWords],
  );

  const goBack = () => {
    setScreen("tasks");
    setDraftDateOpen(false);
  };

  const addList = () => {
    const id = useReminders.getState().addList(newListName);
    if (!id) {
      setListError(newListName.trim() ? "Ya existe una lista con ese nombre." : "Escribe un nombre para la lista.");
      return;
    }
    setNewListName("");
    setListError("");
    setScreen("tasks");
  };

  const addSuggestedTask = (listId: string, title: string) => {
    const state = useReminders.getState();
    const list = state.lists.find((item) => item.id === listId);
    if (!list) return;
    state.selectList(list.id);
    state.addTask({ title, date: state.selectedDate, listId, category: categoryForList(list.name) });
    setAiIdeas((current) => ({
      ...current,
      [listId]: (current[listId] ?? []).filter((idea) => idea !== title),
    }));
    setScreen("tasks");
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <header className="flex flex-none items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {(screen !== "tasks" || draftDateOpen) && (
            <FocusButton id="reminders.back" label="Volver" icon={<ArrowLeft />} onSelect={goBack} />
          )}
          <div className="min-w-0">
            <p className="text-[0.9rem] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">Recordatorios</p>
            <h1 className="truncate font-display text-[1.65rem] font-semibold capitalize text-text">
              {screen === "tasks" ? (searchWords ? "Buscar" : formatHeading(selectedDate)) : screen === "date" ? "Elegir fecha" : screen === "lists" ? "Tus listas" : draftDateOpen ? "Fecha de la tarea" : "Nueva tarea"}
            </h1>
          </div>
        </div>
        <div className="hidden items-center gap-3 rounded-full border border-line bg-panel px-5 py-3 text-[1rem] text-muted sm:flex">
          <CalendarDays className="size-5 text-[var(--accent)]" />
          <span>{screen === "tasks" ? "Todas las listas" : currentList.name}</span>
        </div>
      </header>

      <main className="scroll-y min-h-0 flex-1 pb-2">
        {screen === "date" && (
          <ReminderCalendar
            selectedDate={selectedDate}
            onChoose={(date) => {
              useReminders.getState().selectDate(date);
              setScreen("tasks");
            }}
          />
        )}

        {screen === "lists" && (
          <section className="mx-auto grid w-full max-w-[72rem] gap-5">
            <div className="panel flex items-start gap-4 px-5 py-4">
              <Sparkles className="mt-1 size-5 flex-none text-[var(--accent)]" />
              <div>
                <h2 className="font-semibold text-text">Tus listas e ideas van por separado</h2>
                <p className="mt-1 text-[0.95rem] text-muted">Elige una lista para ver sus tareas. Las ideas con borde discontinuo son sugerencias de IA; selecciónalas para convertirlas en tareas.</p>
                {aiKeySaved !== null && (!suggestionsEnabled || !aiKeySaved) && (
                  <p className="mt-2 text-[0.92rem] text-[var(--accent)]">
                    {!suggestionsEnabled
                      ? "Para obtener ideas, activa «Sugerencias» en Ajustes."
                      : "Para obtener ideas, guarda tu clave de OpenAI en Ajustes."}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {lists.map((list, index) => {
                const ideas = aiIdeas[list.id] ?? [];
                const taskCount = tasks.filter((task) => task.listId === list.id && task.date === selectedDate).length;
                return (
                  <section key={list.id} className="rounded-2xl border border-line bg-panel/65 p-4">
                    <div className="mb-3 flex items-center gap-3">
                      <span className="grid size-10 flex-none place-items-center rounded-xl bg-panel-strong text-muted">
                        <List className="size-5" />
                      </span>
                      <span className="text-[0.82rem] font-semibold uppercase tracking-[0.14em] text-muted">Lista</span>
                      <FocusButton
                        id={`reminders.list.rename.${list.id}`}
                        label="Renombrar"
                        icon={<Pencil />}
                        onSelect={() => startEdit("list", list.id, list.name)}
                        className="ml-auto !min-h-[2.8rem]"
                      />
                    </div>
                    <FocusButton
                      id={`reminders.list.${list.id}`}
                      label={list.name}
                      active={list.id === selectedListId}
                      priority={index === 0 ? 1 : 0}
                      onSelect={() => {
                        useReminders.getState().selectList(list.id);
                        setScreen("tasks");
                      }}
                      trailing={`${taskCount} ${taskCount === 1 ? "tarea" : "tareas"}`}
                      className="!min-h-[3.8rem] !w-full !justify-start !rounded-xl !px-4 !text-[1.05rem]"
                    />

                    <div className="mt-4 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--accent)_55%,var(--line))] bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] p-3">
                      <div className="mb-3 flex items-center gap-2 text-[0.82rem] font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">
                        <Sparkles className="size-4" /> Ideas sugeridas por IA
                      </div>
                      {ideas.length ? (
                        <div className="grid gap-2">
                          {ideas.map((idea, ideaIndex) => (
                            <FocusButton
                              key={`${list.id}:${idea}`}
                              id={`reminders.idea.${list.id}.${ideaIndex}`}
                              label={idea}
                              icon={<Plus />}
                              onSelect={() => addSuggestedTask(list.id, idea)}
                              className="!min-h-[3.2rem] !w-full !justify-start !whitespace-normal !rounded-xl !px-3 !py-2 !text-left !text-[0.96rem]"
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="text-[0.9rem] leading-relaxed text-muted">
                          {suggestionsEnabled && aiKeySaved
                            ? "Las ideas aparecerán aquí cuando la IA responda."
                            : "Activa las sugerencias inteligentes para ver ideas de tareas aquí."}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>

            <div className="panel h-fit p-5 md:p-7">
              <h2 className="mb-2 font-display text-[1.25rem] font-semibold text-text">Crear una lista</h2>
              <p className="mb-5 text-[0.95rem] text-muted">Una lista organiza tareas. Las ideas de IA que aparecen debajo no se guardan hasta que las elijas.</p>
              <TextTarget
                id="reminders.list.new-name"
                value={newListName}
                onChange={setNewListName}
                onSubmit={addList}
                placeholder="Nombre de la lista"
                prefix={<Plus className="size-5" />}
              />
              {listError && <p className="mt-3 text-[0.95rem] text-[var(--sig-websocket)]">{listError}</p>}
              <FocusButton id="reminders.list.create" label="Crear lista" icon={<Plus />} onSelect={addList} className="btn-block mt-4 !min-h-[3.8rem]" />
            </div>
          </section>
        )}

        {screen === "add" && (
          <section className="mx-auto grid w-full max-w-[66rem] gap-5 xl:grid-cols-[1fr_1fr]">
            {draftDateOpen ? (
              <div className="xl:col-span-2">
                <ReminderCalendar
                  selectedDate={draft.date}
                  onChoose={(date) => {
                    setDraft((current) => ({ ...current, date }));
                    setDraftDateOpen(false);
                  }}
                />
              </div>
            ) : (
              <>
                <div className="panel p-5 md:p-7">
                  <h2 className="mb-5 font-display text-[1.25rem] font-semibold text-text">¿Qué hay que hacer?</h2>
                  <TextTarget
                    id="reminders.task.title"
                    value={draft.title}
                    onChange={(title) => setDraft((current) => ({ ...current, title: typeof title === "function" ? title(current.title) : title }))}
                    onSubmit={saveTask}
                    placeholder="Escribe el nombre de la tarea"
                    prefix={<Plus className="size-5" />}
                    className="!min-h-[4.2rem] !text-[1.15rem]"
                  />
                  <div className="mt-4 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--accent)_55%,var(--line))] bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] p-3">
                    <p className="mb-2 flex items-center gap-2 text-[0.82rem] font-semibold uppercase tracking-[0.1em] text-[var(--accent)]"><Sparkles className="size-4" /> Ideas de tareas con IA</p>
                    {taskTitleIdeas.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {taskTitleIdeas.map((idea, index) => (
                          <FocusButton key={`${idea.label}-${index}`} id={`reminders.task.title.idea.${index}`} label={idea.label} icon={<Plus />} onSelect={idea.run} className="!min-h-[3rem] !whitespace-normal !text-left !text-[0.95rem]" />
                        ))}
                      </div>
                    ) : (
                      <p className="text-[0.9rem] text-muted">
                        {!suggestionsEnabled
                          ? "Activa Sugerencias en Ajustes para recibir ideas."
                          : aiKeySaved === false
                            ? "Guarda tu clave de OpenAI en Ajustes para recibir ideas personalizadas."
                            : "Generando ideas para esta lista…"}
                      </p>
                    )}
                  </div>

                  <div className="mt-5 grid gap-3">
                    <FocusButton
                      id="reminders.task.date"
                      label={formatDay(draft.date)}
                      icon={<CalendarDays />}
                      onSelect={() => setDraftDateOpen(true)}
                      className="!min-h-[4rem] !justify-start !whitespace-normal !text-left"
                    />
                  </div>

                </div>

                <div className="panel p-5 md:p-7">
                  <h2 className="mb-2 font-display text-[1.25rem] font-semibold text-text">Tipo de recordatorio</h2>
                  <p className="mb-5 text-[0.95rem] text-muted">El tipo describe la tarea; no cambia la lista donde se guarda.</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {REMINDER_CATEGORIES.map((category) => (
                      <FocusButton
                        key={category}
                        id={`reminders.task.category.${category.toLocaleLowerCase("es")}`}
                        label={category}
                        active={draft.category === category}
                        onSelect={() => setDraft((current) => ({ ...current, category }))}
                        className="!min-h-[3.8rem] !justify-center !px-3"
                      />
                    ))}
                  </div>
                  {formError && <p className="mt-5 text-[1rem] text-[var(--sig-websocket)]">{formError}</p>}
                  <div className="mt-7 flex flex-wrap gap-3">
                    <FocusButton id="reminders.task.save" label="Guardar tarea" icon={<Check />} onSelect={saveTask} className="!min-h-[3.8rem]" />
                    <FocusButton id="reminders.task.cancel" label="Cancelar" icon={<ArrowLeft />} onSelect={goBack} className="!min-h-[3.8rem]" />
                  </div>
                </div>
              </>
            )}
          </section>
        )}

      {screen === "tasks" && (
          <section className="mx-auto w-full max-w-[66rem]">
            {pendingDeleteId && (() => {
              const pending = tasks.find((task) => task.id === pendingDeleteId);
              return pending ? (
                <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--sig-websocket)]/55 bg-[color-mix(in_srgb,var(--sig-websocket)_10%,var(--panel))] px-5 py-4">
                  <div>
                    <p className="font-semibold text-text">¿Eliminar esta tarea?</p>
                    <p className="mt-1 text-muted">{pending.title} · Esta acción no se puede deshacer.</p>
                  </div>
                  <div className="flex gap-3">
                    <FocusButton id="reminders.delete.cancel" label="Cancelar" onSelect={() => setPendingDeleteId(null)} className="!min-h-[3.6rem]" />
                    <FocusButton
                      id="reminders.delete.confirm"
                      label="Eliminar tarea"
                      icon={<Check />}
                      onSelect={deleteTask}
                      className="!min-h-[3.6rem] !border-[var(--sig-websocket)] !text-[var(--sig-websocket)]"
                    />
                  </div>
                </div>
              ) : null;
            })()}
            <TextTarget
              id="reminders.search"
              value={search}
              onChange={setSearch}
              placeholder="Buscar tareas"
              prefix={<Search className="size-5" />}
              className="mb-5"
            />
            {dayIdeas.length > 0 && (
              <div className="mb-5 flex flex-wrap gap-2">
                {dayIdeas.map((idea, index) => (
                  <FocusButton
                    key={`${idea.label}-${index}`}
                    id={`reminders.suggest.${index}`}
                    label={idea.label}
                    icon={<Sparkles />}
                    onSelect={idea.run}
                    className="!min-h-[3rem] !whitespace-normal !text-left !text-[0.95rem]"
                  />
                ))}
              </div>
            )}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[0.88rem] font-semibold uppercase tracking-[0.18em] text-muted">{searchWords ? "Búsqueda" : "Vista general"}</p>
                <h2 className="mt-1 font-display text-[1.9rem] font-semibold text-text">{searchWords ? "Tareas de todos los días" : "Tareas de todas las listas"}</h2>
              </div>
              <p className="rounded-full border border-line bg-panel px-4 py-2 text-[0.95rem] text-muted">
                {visibleTasks.length} {visibleTasks.length === 1 ? "tarea" : "tareas"}
              </p>
            </div>

            {visibleTasks.length === 0 ? (
              <div className="panel grid min-h-[15rem] place-items-center px-8 py-10 text-center">
                <div>
                  <CalendarDays className="mx-auto mb-4 size-10 text-[var(--accent)]" />
                  <p className="font-display text-[1.35rem] font-semibold text-text">{searchWords ? `Nada coincide con «${searchWords}»` : "No hay tareas para este día"}</p>
                  <p className="mt-2 text-[1rem] text-muted">{searchWords ? "Prueba con otras palabras." : "No hay tareas para este día en ninguna lista. Usa «Agregar» para crear un recordatorio."}</p>
                </div>
              </div>
            ) : (
              <div className="grid gap-3">
                {visibleTasks.map((task, index) => {
                  const selected = currentTask?.id === task.id;
                  return (
                    <div
                      key={task.id}
                      className={`panel flex min-h-[5.5rem] items-center gap-3 px-3 py-2 transition-colors ${selected ? "border-[color-mix(in_srgb,var(--accent)_70%,white)] bg-[color-mix(in_srgb,var(--accent)_9%,var(--panel))]" : ""}`}
                    >
                      <Focusable
                        id={`reminders.task.${task.id}`}
                        priority={index === 0 ? 1 : 0}
                        active={selected}
                        onSelect={() => useReminders.getState().selectTask(task.id)}
                        className="fx-ring flex min-h-[4.5rem] min-w-0 flex-1 items-center gap-4 rounded-xl px-3 py-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-[1.17rem] font-semibold ${task.completed ? "text-muted line-through" : "text-text"}`}>{task.title}</span>
                           <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.92rem] text-muted">
                             <span className="rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-3 py-1 text-[var(--accent)]">{task.category}</span>
                             <span className="rounded-full border border-line px-3 py-1">{lists.find((list) => list.id === task.listId)?.name ?? "Lista eliminada"}</span>
                             {searchWords && <span className="rounded-full border border-line px-3 py-1 capitalize">{formatDay(task.date)}</span>}
                          </span>
                        </span>
                        {selected && <span className="hidden flex-none text-[0.88rem] font-semibold text-[var(--accent)] sm:block">SELECCIONADA</span>}
                      </Focusable>
                      <Focusable
                        id={`reminders.edit.${task.id}`}
                        onSelect={() => startEdit("task", task.id, task.title)}
                        className="fx-ring grid size-[3.8rem] flex-none place-items-center rounded-2xl border border-line bg-panel-strong text-muted"
                      >
                        <Pencil className="size-6" />
                        <span className="sr-only">Editar «{task.title}»</span>
                      </Focusable>
                      <Focusable
                        id={`reminders.complete.${task.id}`}
                        active={task.completed}
                        onSelect={() => useReminders.getState().toggleTask(task.id)}
                        className="fx-ring grid size-[3.8rem] flex-none place-items-center rounded-2xl border border-line bg-panel-strong text-[var(--accent)]"
                      >
                        {task.completed ? <Check className="size-6" /> : <Circle className="size-6" />}
                      </Focusable>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {screen === "tasks" && currentTask && (
        <p className="sr-only">Tarea seleccionada: {currentTask.title}. Eliminar requiere confirmación.</p>
      )}
      {editing && (
        <KeyboardSheet
          label={editing.kind === "task" ? "Nombre de la tarea" : "Nombre de la lista"}
          value={editText}
          onChange={setEditText}
          onClose={() => setEditing(null)}
          onSubmit={saveEdit}
          submitLabel="Guardar"
        />
      )}
    </div>
  );
}
