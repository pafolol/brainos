import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/store.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const storeModule = defineModule({
  id: "store",
  name: "Store",
  description: "Install apps other people made",
  category: "create",
  order: 50,
  accent: "#6ee7a8",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./StoreApp")),
  permissions: ["net:github", "apps:install"],
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} original />,
});
