import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/store.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";
import { openModule } from "../../core/shell/shell";
import { useStoreQuery } from "./query";

export const storeModule = defineModule({
  id: "store",
  name: "Store",
  description: "Install apps other people made",
  category: "create",
  order: 50,
  accent: "#30d158",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./StoreApp")),
  permissions: ["net:github", "apps:install"],
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} original />,
  // Always one row: the way from the home screen's search into the Store's own.
  search: (query) => [
    {
      id: "search",
      title: `Search the Store for “${query}”`,
      open: () => {
        useStoreQuery.getState().setQuery(query);
        openModule("store");
      },
    },
  ],
});
