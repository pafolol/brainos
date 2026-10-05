import type { ResultGroup } from "./search";

/** One stop in the browser: the start page, a list of results, or a page. */
export type Entry =
  | { kind: "start" }
  | { kind: "results"; query: string; groups: ResultGroup[] }
  | { kind: "page"; url: string };

/** Where the browser has been and where in that it is, like a tab's history. */
export interface Trail {
  entries: Entry[];
  index: number;
}

export const START: Trail = { entries: [{ kind: "start" }], index: 0 };

/** Going somewhere new drops whatever lay ahead, as Back-then-click does anywhere. */
export function visit(trail: Trail, entry: Entry): Trail {
  const entries = [...trail.entries.slice(0, trail.index + 1), entry];
  return { entries, index: entries.length - 1 };
}

/** The current stop turned out to be somewhere else (a redirect): same stop, new address. */
export function replace(trail: Trail, entry: Entry): Trail {
  return { ...trail, entries: trail.entries.map((old, index) => (index === trail.index ? entry : old)) };
}

/** Back (-1) or forward (+1); stays put at either end. */
export function step(trail: Trail, by: 1 | -1): Trail {
  const index = trail.index + by;
  return index < 0 || index >= trail.entries.length ? trail : { ...trail, index };
}

/** What the address bar shows for a stop. */
export function addressOf(entry: Entry): string {
  if (entry.kind === "page") return entry.url.replace(/^https?:\/\//, "");
  return entry.kind === "results" ? entry.query : "";
}

/** The address as a URL, or null when it is not one. `URL.canParse` is too new for older WebKit. */
export function parseUrl(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** Query parameters that say what a page is: a search's words, a video's id. */
const KEPT_PARAMS = new Set(["q", "search", "search_query", "query", "v"]);

/**
 * An address fit to be remembered and shown to the suggestion model: without
 * its fragment, sign-in, or any parameter that might be a token or a session.
 */
export function withoutPrivateParts(address: string): string {
  const url = parseUrl(address);
  if (!url) return address.split(/[?#]/)[0];
  url.hash = "";
  url.username = "";
  url.password = "";
  for (const name of [...url.searchParams.keys()]) if (!KEPT_PARAMS.has(name)) url.searchParams.delete(name);
  return url.toString();
}

/** A page's name as far as its address tells: "Eye tracking" for …/wiki/Eye_tracking. */
export function titleOf(url: string): string {
  try {
    const { hostname, pathname, searchParams } = new URL(url);
    const searched = searchParams.get("search");
    if (searched) return `Search: ${searched}`;
    const last = decodeURIComponent(pathname.split("/").filter(Boolean).pop() ?? "").replace(/_/g, " ");
    return last || hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
