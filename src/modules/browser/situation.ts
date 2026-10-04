import type { Move } from "../../core/suggest/types";

/**
 * What the user is doing in the browser, for the suggestion model. The page
 * itself cannot be read (it belongs to another site), only its address.
 */
export function browserSituation(url: string | null, history: string[], startPage: string[]): string {
  return [
    "Module: Browser. Pages open read-only; the user can scroll them but not click inside them.",
    url ? `Open page: ${url}` : `On the start page, which links to: ${startPage.join(", ")}`,
    history.length ? `Visited before, newest first: ${history.join(", ")}` : "",
    "Suggest pages worth opening next: related to the open page, or good starting points.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function browserMoves(open: (url: string) => void): Move[] {
  return [
    {
      id: "open_url",
      describe: "opens a page; arg is its full https address",
      accepts: (arg) => URL.canParse(arg) && new URL(arg).protocol === "https:",
      run: open,
    },
    {
      id: "search",
      describe: "searches Wikipedia; arg is the search words",
      accepts: (arg) => arg.trim().length > 1 && !/^https?:/i.test(arg),
      run: (arg) => open(`https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(arg.trim())}`),
    },
  ];
}
