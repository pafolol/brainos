import { lazy, useState, type ComponentType } from "react";

/**
 * Code-splits a module's app, like `React.lazy`, but recoverable.
 *
 * `React.lazy` remembers a failed import forever, so one failed load (the
 * dev server restarting, a dropped connection) would leave the app broken
 * until BrainOS itself was reloaded. Here every open tries again until the
 * load has succeeded once.
 */
export function lazyModule(load: () => Promise<{ default: ComponentType }>): ComponentType {
  let loaded: ComponentType | null = null;

  return function LazyModule() {
    const [App] = useState<ComponentType>(
      () =>
        loaded ??
        lazy(async () => {
          const module = await load();
          loaded = module.default;
          return module;
        }),
    );
    return <App />;
  };
}
