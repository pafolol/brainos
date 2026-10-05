import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/note.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";
import { notesStore } from "../../core/runtime";
import { openModule } from "../../core/shell/shell";
import { notify } from "../../stores/notificationStore";
import { searchNotes } from "./search";

export const notesModule = defineModule({
  id: "notes",
  name: "Notes",
  description: "Boards for notes and diagrams, drawn by eye or by the assistant",
  category: "create",
  order: 80,
  accent: "#ffd60a",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./NotesApp")),
  permissions: ["fs:read", "fs:write"],
  artwork: <LogoArt svg={logoSvg} original />,
  search: async (query) =>
    searchNotes(await notesStore.list(), query, (name) => {
      openModule("notes");
      // Loaded on demand: the board editor stays out of the shell's bundle.
      // Closing first ends an assistant task on whatever note was open.
      void import("./notesUi")
        .then((ui) => ui.closeNote().then(() => ui.openNote(name)))
        .catch(() => notify("This note can't be opened", undefined, "warning"));
    }),
});
