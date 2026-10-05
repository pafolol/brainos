import { create } from "zustand";
import { persist } from "zustand/middleware";

/** How many of each are remembered. */
const KEPT = 8;

/**
 * What the user has been doing, kept from one sitting to the next so that
 * suggestions can build on it: which apps, and which pages in the browser.
 * Newest first, each thing once.
 */
interface RecentState {
  apps: string[];
  pages: string[];
}

export const useRecent = create<RecentState>()(
  persist((): RecentState => ({ apps: [], pages: [] }), { name: "brainos.recent" }),
);

export function remember(kind: keyof RecentState, item: string): void {
  useRecent.setState((state) => ({ [kind]: [item, ...state[kind].filter((other) => other !== item)].slice(0, KEPT) }));
}
