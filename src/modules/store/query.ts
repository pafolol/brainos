import type { SetStateAction } from "react";
import { create } from "zustand";

interface StoreQuery {
  /** What the Store's lists are filtered by. Set from the home screen's search too. */
  query: string;
  setQuery: (next: SetStateAction<string>) => void;
}

export const useStoreQuery = create<StoreQuery>((set) => ({
  query: "",
  setQuery: (next) => set((state) => ({ query: typeof next === "function" ? next(state.query) : next })),
}));
