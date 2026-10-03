import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/chrome.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const browserModule = defineModule({
  id: "browser",
  name: "Browser",
  description: "Read the web with large, reachable controls",
  category: "explore",
  order: 30,
  accent: "#4fc3f7",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./BrowserApp")),
  permissions: ["network"],
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} original />,
});
