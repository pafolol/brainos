import { emptyBoard, parseBoard, serializeBoard, type Board } from "../../modules/notes/board";
import type { SystemBridge } from "../system/types";

export type NotesBridge = Pick<SystemBridge, "listNotes" | "readNote" | "writeNote" | "deleteNote">;

const SUFFIX = ".board.json";

/** A note as the list shows it. `error` is why it cannot be opened. */
export interface NoteSummary {
  name: string;
  title: string;
  nodes: number;
  error?: string;
}

/**
 * The notes on disk (or in the browser's storage). Edits are saved a moment
 * after they stop, so a run of changes is one write.
 */
export class NotesStore {
  private pending = new Map<string, Board>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private bridge: NotesBridge,
    private report: (title: string, detail?: string) => void = () => undefined,
    private delayMs = 400,
  ) {}

  async list(): Promise<NoteSummary[]> {
    const names = await this.bridge.listNotes();
    return Promise.all(
      names.map(async (name) => {
        const board = await this.load(name);
        return typeof board === "string"
          ? { name, title: name.slice(0, -SUFFIX.length), nodes: 0, error: board }
          : { name, title: board.title, nodes: board.nodes.length };
      }),
    );
  }

  /** The board, or why it cannot be opened. A board still waiting to be saved is the newest copy. */
  async load(name: string): Promise<Board | string> {
    const waiting = this.pending.get(name);
    if (waiting) return waiting;
    const text = await this.bridge.readNote(name);
    return text === null ? "The note is no longer there" : parseBoard(text);
  }

  /** Writes a new note and returns its file name, or null if it could not be written. */
  async create(title?: string, from: Board = emptyBoard(title)): Promise<string | null> {
    const names = await this.bridge.listNotes();
    let index = 1;
    // The listing can be cut short or empty, so a name is free only if nothing reads back from it.
    while (names.includes(`note-${index}${SUFFIX}`) || (await this.bridge.readNote(`note-${index}${SUFFIX}`)) !== null) index++;
    const name = `note-${index}${SUFFIX}`;
    return (await this.bridge.writeNote(name, serializeBoard(from))) ? name : null;
  }

  async duplicate(name: string): Promise<string | null> {
    const board = await this.load(name);
    return typeof board === "string" ? null : this.create(undefined, { ...board, title: `${board.title} copy` });
  }

  /** Saves soon. A later call for the same note replaces this one; other notes waiting are kept. */
  save(name: string, board: Board): void {
    this.pending.set(name, board);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Writes whatever is waiting, now. A failed write stays waiting, for this note and any other. */
  async flush(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    let allWritten = true;
    for (const [name, board] of [...this.pending]) {
      const written = await this.bridge.writeNote(name, serializeBoard(board));
      if (!written) {
        this.report("The note could not be saved", name);
        allWritten = false;
      } else if (this.pending.get(name) === board) this.pending.delete(name);
    }
    return allWritten;
  }

  async remove(name: string): Promise<boolean> {
    this.pending.delete(name);
    return this.bridge.deleteNote(name);
  }
}
