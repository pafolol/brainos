/** What the launcher shows, for the suggestion model. */
export function homeSituation(modules: { id: string; name: string; description?: string }[], opened: string[], hour: number): string {
  return [
    "Module: Home, the launcher of a hands-free desktop.",
    `Apps: ${modules.map((m) => `${m.id} (${m.name}${m.description ? `: ${m.description}` : ""})`).join("; ")}`,
    opened.length ? `Opened recently, newest first: ${opened.join(", ")}` : "Nothing has been opened yet.",
    `It is ${hour}:00.`,
    "Suggest which apps to open next.",
  ].join("\n");
}
