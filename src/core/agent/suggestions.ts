/**
 * Follow-up suggestions from the assistant.
 *
 * Each task asks the assistant to finish its reply with a few extra lines
 * naming things the user might want next: one line for the work as a whole,
 * and optionally one per kind of thing the user can point at. BrainOS takes
 * those lines out of the visible reply and offers their entries as
 * contextual actions, so the next request can be a single selection instead
 * of a typed sentence.
 *
 * Asking in the same turn costs no extra request and no extra waiting, and
 * because the per-kind lines arrive up front, pointing at something never
 * has to wait for the assistant.
 */

const MARKER = "NEXT:";
const TARGET_MARKER = "FOR";
export const MAX_SUGGESTIONS = 3;
/** Long enough for a short command, short enough to fit an action slot. */
export const MAX_LENGTH = 34;

/** Added to the instructions sent with every task. */
export const SUGGESTION_INSTRUCTIONS = [
  "After your normal reply, add one final line in exactly this form:",
  `${MARKER} first | second | third`,
  "These are three different follow-up requests the user might want next, given what was just done.",
  'Write each as a short command of at most four words, for example "Add a footer" or "Make it darker".',
  "Do not mention or explain this line.",
].join("\n");

/**
 * Asks for suggestions per kind of thing the user can point at, on top of
 * the general ones. `kinds` are the module's own words (image, heading…).
 */
export function targetSuggestionInstructions(kinds: string[], example: string): string {
  return [
    SUGGESTION_INSTRUCTIONS,
    "",
    `Directly before that line, add one line for each of these kinds: ${kinds.join(", ")}.`,
    `Use exactly this form, for example: ${TARGET_MARKER} ${example}`,
    "Each lists three short commands the user might want when pointing at one thing of that kind,",
    "chosen to suit what is actually there right now. Cover every kind that is present, not only",
    "what you just changed; skip a kind only if there is none. Do not mention these lines either.",
  ].join("\n");
}

export interface ParsedReply {
  /** The reply as the user should see it, without the suggestion lines. */
  text: string;
  suggestions: string[];
  /** Suggestions for one kind of thing, keyed by the kind in lower case. */
  byTarget: Record<string, string[]>;
}

const NEXT_LINE = new RegExp(`^[ \\t]*${MARKER}(.*)$`);
const TARGET_LINE = new RegExp(`^[ \\t]*${TARGET_MARKER} ([A-Za-z][\\w-]*):(.*)$`);
/** A suggestion line still being typed, at the very end of a streaming reply. */
const PARTIAL = /\n[ \t]*(?:N|NE|NEX|NEXT|F|FO|FOR|FOR [A-Za-z][\w-]*)$/;

function entries(list: string): string[] {
  return list
    .split("|")
    .map((entry) => entry.replace(/^[\s"'`*\-\d.)]+|[\s"'`*.]+$/g, ""))
    .filter((entry) => entry.length > 1 && entry.length <= MAX_LENGTH)
    .filter((entry, index, all) => all.findIndex((other) => other.toLowerCase() === entry.toLowerCase()) === index)
    .slice(0, MAX_SUGGESTIONS);
}

/**
 * Separates a reply from the suggestion lines that end it.
 *
 * While the reply is still streaming, a half-written marker at the end is
 * hidden too, so the lines never flash on screen.
 */
export function extractSuggestions(reply: string, streaming = false): ParsedReply {
  const lines = (streaming ? reply.replace(PARTIAL, "") : reply).split("\n");
  let suggestions: string[] = [];
  const byTarget: Record<string, string[]> = {};
  let end = lines.length;
  let found = false;

  // Only lines at the very end count: the same words mid-reply are prose.
  while (end > 0) {
    const line = lines[end - 1];
    const next = NEXT_LINE.exec(line);
    const target = next ? null : TARGET_LINE.exec(line);
    if (next) suggestions = entries(next[1]);
    else if (target) {
      const list = entries(target[2]);
      if (list.length) byTarget[target[1].toLowerCase()] = list;
    } else if (line.trim() !== "") break;
    found ||= Boolean(next || target);
    end--;
  }

  if (!found) return { text: lines.join("\n"), suggestions: [], byTarget: {} };
  return { text: lines.slice(0, end).join("\n").trimEnd(), suggestions, byTarget };
}
