import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/folder.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const filesModule = defineModule({
  id: "files",
  name: "Files",
  description: "Browse your home folder",
  category: "explore",
  order: 40,
  accent: "#ffc46b",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./FilesApp")),
  permissions: ["fs:read"],
  artwork: <LogoArt svg={logoSvg} />,
});
