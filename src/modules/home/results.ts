import type { BrainModule, SearchResult } from "../../core/modules/types";
import { matches } from "../../core/search/match";

/** The most rows of one kind: the list is read by eye, so it stays short. */
const LIMIT = 3;

export type Searchable = Pick<BrainModule, "id" | "name" | "description" | "enabled" | "search">;

/** What one module found, under its name. */
export interface ResultGroup {
  id: string;
  label: string;
  results: SearchResult[];
}

/** Apps whose name or description fits the words. Hidden apps count: this is how they are found. */
export function appResults(modules: Searchable[], query: string, open: (id: string) => void): SearchResult[] {
  return modules
    .filter((module) => module.enabled !== false && matches(query, module.name, module.description))
    .slice(0, LIMIT)
    .map((module) => ({ id: module.id, title: module.name, detail: module.description, open: () => open(module.id) }));
}

/** What each module has for the words, in the registry's order. A module that fails finds nothing. */
export async function searchModules(modules: Searchable[], query: string): Promise<ResultGroup[]> {
  const groups = await Promise.all(
    modules
      .filter((module) => module.enabled !== false && module.search)
      .map(async (module) => {
        try {
          return { id: module.id, label: module.name, results: (await module.search!(query)).slice(0, LIMIT) };
        } catch {
          return { id: module.id, label: module.name, results: [] };
        }
      }),
  );
  return groups.filter((group) => group.results.length > 0);
}
