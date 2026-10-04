/**
 * Turns stored apps into registered modules.
 *
 * An app's bundle default-exports `(sdk) => ({ component, ... })`. The
 * manifest, which the user saw before installing, supplies the id, name and
 * looks; the bundle cannot change them.
 *
 * Nothing here fetches. The host is passed in so this runs without a DOM.
 */
import { createElement } from "react";
import { moduleRegistry } from "../modules/registry";
import type { BrainModule } from "../modules/types";
import type { SystemBridge } from "../system/types";
import { iconSrc } from "./appSource";
import type { StoredApp } from "./types";

export interface AppHost {
  store: Pick<SystemBridge, "appsSave" | "appsList" | "appsRead" | "appsRemove">;
  /** The plugin API for the app with this id. */
  sdkFor(id: string): unknown;
  report(title: string, detail: string): void;
}

export interface InstalledApp extends StoredApp {
  /** Why the app is installed but not running. */
  error?: string;
}

export type Installer = ReturnType<typeof createInstaller>;

/** Installed apps come after the built-in ones on the home screen. */
const ORDER = 500;

const importBundle = (code: string): Promise<{ default?: unknown }> =>
  import(/* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`);

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The icon as an image, never as markup: it comes from a stranger's repository. */
function looks(app: StoredApp): Pick<BrainModule, "icon" | "artwork"> {
  if (!app.manifest.icon) return { icon: null };
  const image = () => createElement("img", { src: iconSrc(app.manifest.icon!), alt: "", className: "size-full" });
  return { icon: image(), artwork: createElement("div", { className: "tile-logo" }, image()) };
}

export function createInstaller(host: AppHost) {
  let apps: InstalledApp[] = [];
  const listeners = new Set<() => void>();

  const put = (app: InstalledApp) => {
    apps = [...apps.filter((item) => item.manifest.id !== app.manifest.id), app].sort((a, b) =>
      a.manifest.name.localeCompare(b.manifest.name),
    );
    for (const listener of listeners) listener();
  };

  async function load(app: StoredApp, bundle: string): Promise<void> {
    const { id, name, description, accent, permissions } = app.manifest;
    const factory = (await importBundle(bundle)).default;
    if (typeof factory !== "function") throw new Error("the bundle has no default export");
    const parts = factory(host.sdkFor(id)) as Partial<BrainModule> | null;
    if (typeof parts?.component !== "function") throw new Error("the app did not return a component");
    moduleRegistry.register({
      component: parts.component,
      commands: parts.commands,
      status: parts.status,
      id,
      name,
      description,
      accent,
      permissions,
      category: "apps",
      order: ORDER,
      ...looks(app),
    });
  }

  return {
    /** Runs the app, then stores it. Installing over an installed app replaces it. Throws with the reason. */
    async install(app: StoredApp, bundle: string): Promise<void> {
      await load(app, bundle);
      if (!(await host.store.appsSave(app, bundle))) {
        moduleRegistry.unregister(app.manifest.id);
        throw new Error("The app could not be saved");
      }
      put(app);
    },

    async remove(id: string): Promise<void> {
      moduleRegistry.unregister(id);
      await host.store.appsRemove(id);
      apps = apps.filter((item) => item.manifest.id !== id);
      for (const listener of listeners) listener();
    },

    /** Starts every stored app. One that fails is reported and skipped. */
    async loadInstalled(): Promise<void> {
      for (const app of await host.store.appsList()) {
        try {
          const bundle = await host.store.appsRead(app.manifest.id);
          if (bundle === null) throw new Error("its files are missing");
          await load(app, bundle);
          put(app);
        } catch (error) {
          put({ ...app, error: reason(error) });
          host.report(`${app.manifest.name} could not start`, reason(error));
        }
      }
    },

    list: (): InstalledApp[] => apps,

    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Ids in use, for `validateManifest`: built-in ones map to null. */
    taken(): Map<string, string | null> {
      const ids = new Map<string, string | null>(moduleRegistry.list().map((module) => [module.id, null]));
      for (const app of apps) ids.set(app.manifest.id, app.source.repo);
      return ids;
    },
  };
}
