import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/terminal.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const terminalModule = defineModule({
  id: "terminal",
  name: "Terminal",
  description: "Run commands by typing or by picking them",
  category: "create",
  order: 50,
  accent: "#6ee7a8",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./TerminalApp")),
  permissions: ["process:run"],
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} />,
});
