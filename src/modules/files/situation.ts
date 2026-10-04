import type { Move } from "../../core/suggest/types";
import type { DirectoryListing } from "../../core/system/types";

/** How many entries of a folder the suggestions are told about. */
const LISTED = 40;

/** What the user is looking at in Files, for the suggestion model. */
export function filesSituation(listing: DirectoryListing): string {
  return [
    "Module: Files. The user browses folders and opens files in their own app.",
    `Folder: ${listing.path}`,
    listing.entries.length
      ? `Contains: ${listing.entries.slice(0, LISTED).map((entry) => `${entry.path}${entry.isDir ? " (folder)" : ""}`).join("; ")}`
      : "The folder is empty.",
    listing.parent ? `Parent folder: ${listing.parent}` : "",
    "Suggest what is most worth opening here.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Opening is limited to what the listing shows, and the folder above it. */
export function filesMoves(listing: DirectoryListing, open: (path: string) => void): Move[] {
  return [
    {
      id: "open",
      describe: "opens a file, or goes into a folder; arg is its full path exactly as listed",
      accepts: (arg) => arg === listing.parent || listing.entries.some((entry) => entry.path === arg),
      run: open,
    },
  ];
}
