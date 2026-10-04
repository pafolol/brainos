// src/modules/notes/NotesApp.tsx
import { useEffect } from "react";
import { notesStore } from "../../core/runtime";
import { BoardView } from "./BoardView";
import { NoteList } from "./NoteList";
import { refreshNotes, useNotesUi } from "./notesUi";

/** Notes: a list of boards, and the board that is open. */
export default function NotesApp() {
  const history = useNotesUi((s) => s.history);

  useEffect(() => {
    void refreshNotes();
    // Leaving the module must not lose the last edit.
    return () => void notesStore.flush();
  }, []);

  return history ? <BoardView history={history} /> : <NoteList />;
}
