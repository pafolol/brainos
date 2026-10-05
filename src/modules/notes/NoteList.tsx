import { Plus, Search, Sparkles } from "lucide-react";
import { useState } from "react";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { matches } from "../../core/search/match";
import { Focusable } from "../../core/focus/Focusable";
import { contextEngine } from "../../core/runtime";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useSuggestions } from "../../hooks/useSuggestions";
import { NOTE_PREFIX, listContext, noteContext } from "./contexts";
import { listOps, useNotesUi } from "./notesUi";
import { listMoves, listSituation } from "./situation";

/** Every note as a tile. Looking at one selects it; its actions open, rename, copy or delete it. */
export function NoteList() {
  const notes = useNotesUi((s) => s.notes);
  const { entityId } = useContextState();

  const [query, setQuery] = useState("");
  const shown = notes.filter((note) => matches(query, note.title));
  // Which note to pick up again, going by what the user has been doing.
  const ideas = useSuggestions(notes.length ? { text: listSituation(notes), moves: listMoves(notes, listOps) } : null);

  useContextProvider("notes.list", () => listContext(listOps), []);
  useContextProvider(
    "notes.note",
    ({ entityId: id }) => {
      const note = id?.startsWith(NOTE_PREFIX) ? shown.find((item) => item.name === id.slice(NOTE_PREFIX.length)) : undefined;
      return note ? noteContext(note, listOps) : null;
    },
    [notes, query],
    10,
  );

  return (
    <div className="scroll-y h-full pr-2">
      <div className="mb-5 flex items-center justify-between gap-6">
        <p className="max-w-[46rem] text-[1.1rem] leading-relaxed text-muted">
          {notes.length ? "Look at a note, then choose what to do with it." : "Nothing here yet. A note is a board for text, shapes and arrows."}
        </p>
        <span className="flex flex-none items-center gap-4">
          {notes.length > 0 && (
            <TextTarget
              id="notes.search"
              value={query}
              onChange={setQuery}
              placeholder="Search notes"
              prefix={<Search className="size-5" />}
              className="w-[26rem]"
            />
          )}
          <FocusButton id="notes.new" label="New note" icon={<Plus />} size="lg" priority={notes.length ? 0 : 2} onSelect={listOps.create} />
        </span>
      </div>

      {ideas.length > 0 && (
        <div className="mb-5 flex flex-wrap gap-2">
          {ideas.map((idea, index) => (
            <FocusButton key={`${idea.label}-${index}`} id={`notes.suggest.${index}`} label={idea.label} icon={<Sparkles />} onSelect={idea.run} />
          ))}
        </div>
      )}

      {notes.length > 0 && shown.length === 0 && (
        <p className="px-1 py-6 text-[1.2rem] text-muted">Nothing matches “{query.trim()}”</p>
      )}

      <div className="grid grid-cols-4 gap-[1.2rem]">
        {shown.map((note) => {
          const id = `${NOTE_PREFIX}${note.name}`;
          return (
            <Focusable
              key={note.name}
              id={id}
              actions={["select-entity"]}
              active={entityId === id}
              onSelect={() => contextEngine.setEntity(id)}
              className="fx-ring preview-hit panel note-tile"
            >
              <span className="font-display text-[1.3rem] font-semibold leading-tight">{note.title}</span>
              <span className="text-[0.95rem] text-muted">
                {note.error ? "Can't be read" : `${note.nodes} ${note.nodes === 1 ? "shape" : "shapes"}`}
              </span>
            </Focusable>
          );
        })}
      </div>
    </div>
  );
}
