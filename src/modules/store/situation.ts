import type { Move } from "../../core/suggest/types";

/** What the user is looking at in the Store, for the suggestion model. */
export function storeSituation(tab: string, installed: { id: string; name: string }[]): string {
  return [
    "Module: Store. The user browses apps other people made and installs them from GitHub.",
    `Showing: the ${tab} list.`,
    installed.length
      ? `Installed: ${installed.map((app) => `${app.id} (${app.name})`).join("; ")}`
      : "Nothing is installed yet.",
    "Suggest an installed app worth opening.",
  ].join("\n");
}

/** Opening only. Installing runs a stranger's code, so the user must choose it themselves. */
export function storeMoves(installed: { id: string }[], open: (id: string) => void): Move[] {
  return [
    {
      id: "open",
      describe: "opens an installed app; arg is its id exactly as listed",
      accepts: (arg) => installed.some((app) => app.id === arg),
      run: open,
    },
  ];
}
