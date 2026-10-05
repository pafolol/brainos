const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Whether every word of `query` appears in at least one of `fields`, ignoring
 * case and accents. An empty query matches everything.
 */
export function matches(query: string, ...fields: (string | undefined)[]): boolean {
  const texts = fields.map((field) => fold(field ?? ""));
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => texts.some((text) => text.includes(word)));
}
