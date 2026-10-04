import type { DirectoryListing, FileEntry } from "./types";

const DAY = 86_400_000;

function dir(name: string, parent: string, daysAgo: number): FileEntry {
  return { name, path: `${parent}/${name}`, isDir: true, size: 0, modified: Date.now() - daysAgo * DAY };
}

function file(name: string, parent: string, size: number, daysAgo: number): FileEntry {
  return { name, path: `${parent}/${name}`, isDir: false, size, modified: Date.now() - daysAgo * DAY };
}

const ROOT = "~";

const TREE: Record<string, FileEntry[]> = {
  [ROOT]: [
    dir("Projects", ROOT, 0),
    dir("Recordings", ROOT, 1),
    dir("Documents", ROOT, 3),
    dir("Pictures", ROOT, 12),
    file("calibration-notes.md", ROOT, 4_210, 0),
    file("session-plan.pdf", ROOT, 482_113, 2),
  ],
  [`${ROOT}/Projects`]: [
    dir("brainos", `${ROOT}/Projects`, 0),
    dir("ssvep-decoder", `${ROOT}/Projects`, 4),
    file("ideas.txt", `${ROOT}/Projects`, 980, 6),
  ],
  [`${ROOT}/Projects/brainos`]: [
    file("intent_engine.ts", `${ROOT}/Projects/brainos`, 3_870, 0),
    file("focus_manager.ts", `${ROOT}/Projects/brainos`, 7_412, 0),
    file("README.md", `${ROOT}/Projects/brainos`, 2_240, 1),
  ],
  [`${ROOT}/Projects/ssvep-decoder`]: [
    file("decoder.py", `${ROOT}/Projects/ssvep-decoder`, 9_304, 4),
    file("classifier.pkl", `${ROOT}/Projects/ssvep-decoder`, 1_204_332, 5),
  ],
  [`${ROOT}/Recordings`]: [
    file("session-014.edf", `${ROOT}/Recordings`, 48_220_160, 1),
    file("session-013.edf", `${ROOT}/Recordings`, 51_003_392, 3),
    file("session-012.edf", `${ROOT}/Recordings`, 47_771_648, 8),
  ],
  [`${ROOT}/Documents`]: [
    file("consent-form.pdf", `${ROOT}/Documents`, 120_448, 30),
    file("hackathon-pitch.key", `${ROOT}/Documents`, 8_442_880, 3),
  ],
  [`${ROOT}/Pictures`]: [
    file("electrode-layout.png", `${ROOT}/Pictures`, 884_736, 12),
    file("team.jpg", `${ROOT}/Pictures`, 2_310_144, 20),
  ],
};

/** Sample filesystem used when BrainOS runs in a browser. */
export function mockDirectory(path: string = ROOT): DirectoryListing {
  const known = TREE[path] ? path : ROOT;
  const parent = known === ROOT ? null : known.slice(0, known.lastIndexOf("/"));
  return { path: known, parent, entries: TREE[known], mock: true };
}
