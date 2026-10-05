import type { SearchResult } from "../../core/modules/types";
import type { NoteSummary } from "../../core/notes/NotesStore";
import { matches } from "../../core/search/match";

/** Notes whose title fits the words. Only titles: the list does not hold what is on a board. */
export function searchNotes(notes: NoteSummary[], query: string, open: (name: string) => void): SearchResult[] {
  return notes
    .filter((note) => !note.error && matches(query, note.title))
    .map((note) => ({
      id: note.name,
      title: note.title,
      detail: `${note.nodes} ${note.nodes === 1 ? "shape" : "shapes"}`,
      open: () => open(note.name),
    }));
}
