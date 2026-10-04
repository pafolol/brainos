import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Most words remembered; the least used go first. */
const MAX_LEARNED = 2000;

interface KeyboardWords {
  /** Words the user has typed, with how often. Prediction puts them first. */
  learned: Record<string, number>;
  learn: (word: string) => void;
  forget: () => void;
}

export const useKeyboardWords = create<KeyboardWords>()(
  persist(
    (set) => ({
      learned: {},
      learn: (word) =>
        set(({ learned }) => {
          const next = { ...learned, [word]: (learned[word] ?? 0) + 1 };
          const words = Object.keys(next);
          if (words.length > MAX_LEARNED) {
            const rarest = words.reduce((a, b) => (next[a] <= next[b] ? a : b));
            delete next[rarest];
          }
          return { learned: next };
        }),
      forget: () => set({ learned: {} }),
    }),
    { name: "brainos.keyboard", version: 1 },
  ),
);
