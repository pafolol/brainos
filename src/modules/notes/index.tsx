// src/modules/notes/index.tsx
import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/note.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const notesModule = defineModule({
  id: "notes",
  name: "Notes",
  description: "Boards for notes and diagrams, drawn by eye or by the assistant",
  category: "create",
  order: 80,
  accent: "#ff9f6b",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./NotesApp")),
  permissions: ["fs:read", "fs:write"],
  artwork: <LogoArt svg={logoSvg} />,
});
