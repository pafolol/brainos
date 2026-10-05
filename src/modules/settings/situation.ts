import type { Move } from "../../core/suggest/types";
import { SECTION_LIST, type SectionId } from "./sections";

/** What is and is not set up, in the words the model is told. */
export interface SettingsStatus {
  section: SectionId;
  eyeTracking: string;
  bci: string;
  sound: string;
  agent: string;
  hiddenApps: number;
}

/** Where the user is in Settings and what stands out, for the suggestion model. */
export function settingsSituation(status: SettingsStatus): string {
  const label = (id: SectionId) => SECTION_LIST.find((section) => section.id === id)?.label ?? id;
  return [
    "Module: Settings of a hands-free desktop driven by the eyes and by SSVEP.",
    `Sections: ${SECTION_LIST.map((section) => `${section.id} (${section.label}: ${section.keywords})`).join("; ")}`,
    `Open section: ${label(status.section)}.`,
    `Eye tracking: ${status.eyeTracking}. BCI: ${status.bci}. Sound: ${status.sound}. Coding agent: ${status.agent}.`,
    status.hiddenApps ? `${status.hiddenApps} apps are hidden from the home screen.` : "",
    "Suggest the sections most worth opening next: something not set up or not working first, then what follows on from what the user has been doing. Do not suggest the open section.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function settingsMoves(current: SectionId, open: (id: SectionId) => void): Move[] {
  return [
    {
      id: "open_section",
      describe: "opens a section of Settings; arg is its id exactly as listed",
      accepts: (arg) => arg !== current && SECTION_LIST.some((section) => section.id === arg),
      run: (arg) => open(arg as SectionId),
    },
  ];
}
