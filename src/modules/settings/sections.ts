import { matches } from "../../core/search/match";

export type SectionId = "appearance" | "home" | "sound" | "input" | "bci" | "eye" | "agent" | "developer";

/**
 * The sections, in the order of their tabs. `keywords` are the names of the
 * settings inside each, for the search: keep them in step with the panel.
 */
export const SECTION_LIST: { id: SectionId; label: string; keywords: string }[] = [
  { id: "appearance", label: "Appearance", keywords: "accent colour color animations motion fullscreen theme" },
  { id: "home", label: "Home screen", keywords: "apps in a row columns order hidden apps tiles" },
  { id: "sound", label: "Sound", keywords: "mute volume audio" },
  { id: "input", label: "Input methods", keywords: "game controller gamepad external commands websocket debug keyboard mouse" },
  {
    id: "bci",
    label: "BCI",
    keywords: "brain ssvep eeg decoder signal calibrate confidence gaze agreement flicker flashing wait strength actions",
  },
  {
    id: "eye",
    label: "Eye tracking",
    keywords: "gaze source webcam camera tobii calibrate re-centre recentre pointer steadiness dwell stare selection zoom scroll speed step",
  },
  {
    id: "agent",
    label: "Coding agent",
    keywords: "opencode model commands projects folder suggestions openai key requests per day",
  },
  { id: "developer", label: "Developer", keywords: "overlay demo console reset debug" },
];

/** The sections a search keeps, in the tabs' order. */
export function sectionsMatching(query: string): SectionId[] {
  return SECTION_LIST.filter((section) => matches(query, section.label, section.keywords)).map((section) => section.id);
}
