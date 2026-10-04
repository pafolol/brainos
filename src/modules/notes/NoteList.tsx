// src/modules/notes/NoteList.tsx
import { Plus } from "lucide-react";
import { FocusButton } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { contextEngine } from "../../core/runtime";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { NOTE_PREFIX, listContext, noteContext } from "./contexts";
import { listOps, useNotesUi } from "./notesUi";

/** Every note as a tile. Looking at one selects it; its actions open, rename, copy or delete it. */
export function NoteList() {
  const notes = useNotesUi((s) => s.notes);
  const { entityId } = useContextState();

  useContextProvider("notes.list", () => listContext(listOps), []);
  useContextProvider(
    "notes.note",
    ({ entityId: id }) => {
      const note = id?.startsWith(NOTE_PREFIX) ? notes.find((item) => item.name === id.slice(NOTE_PREFIX.length)) : undefined;
      return note ? noteContext(note, listOps) : null;
    },
    [notes],
    10,
  );

  return (
    <div className="scroll-y h-full pr-2">
      <div className="mb-5 flex items-center justify-between gap-6">
        <p className="max-w-[46rem] text-[1.1rem] leading-relaxed text-muted">
          {notes.length ? "Look at a note, then choose what to do with it." : "Nothing here yet. A note is a board for text, shapes and arrows."}
        </p>
        <FocusButton id="notes.new" label="New note" icon={<Plus />} size="lg" priority={notes.length ? 0 : 2} onSelect={listOps.create} />
      </div>

      <div className="grid grid-cols-4 gap-[1.2rem]">
        {notes.map((note) => {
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
              <span className="font-display text-[1.3rem] font-light leading-tight">{note.title}</span>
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
