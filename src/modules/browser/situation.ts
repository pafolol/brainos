import type { Move } from "../../core/suggest/types";
import { parseUrl, withoutPrivateParts } from "./history";

/**
 * What the user is doing in the browser, for the suggestion model. The page
 * itself cannot be read (it belongs to another site), only its address.
 */
export function browserSituation(
  url: string | null,
  history: string[],
  startPage: string[],
  results: { query: string; titles: string[] } | null = null,
  /** Any site opens (the desktop app); otherwise only sites that allow framing do. */
  anySite = false,
): string {
  return [
    "Module: Browser. Pages open read-only; the user can scroll them but not click inside them.",
    url
      ? `Open page: ${withoutPrivateParts(url)}`
      : results
        ? `Looking at search results for "${results.query}": ${results.titles.join(", ")}`
        : `On the start page, which links to: ${startPage.join(", ")}`,
    history.length ? `Visited before, newest first: ${history.map(withoutPrivateParts).join(", ")}` : "",
    anySite
      ? ""
      : "Only sites that allow being shown inside another page will load: Wikipedia and its sister sites, archive.org, gutenberg.org, openlibrary.org, and the start page's sites. Most large sites refuse; prefer a search over guessing an address.",
    "Suggest pages or searches worth trying next: related to what is open or was searched for, a broader or a narrower topic, or good starting points.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function browserMoves(open: (url: string) => void, search: (query: string) => void): Move[] {
  return [
    {
      id: "open_url",
      describe: "opens a page; arg is its full https address",
      accepts: (arg) => parseUrl(arg)?.protocol === "https:",
      run: open,
    },
    {
      id: "search",
      describe: "searches Wikipedia, books and the Internet Archive and shows the best matching pages; arg is the search words",
      accepts: (arg) => arg.trim().length > 1 && !/^https?:/i.test(arg),
      run: (arg) => search(arg.trim()),
    },
  ];
}
