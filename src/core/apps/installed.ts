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

/**
 * A webview imports from a blob URL, which stays the size of the bundle; a
 * `data:` URL is percent-encoded and can reach 15 MB. Node cannot import a
 * `blob:` URL, so the tests and any DOM-less host use the `data:` one.
 */
async function importBundle(code: string): Promise<{ default?: unknown }> {
  if (typeof document === "undefined") {
    return import(/* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`);
  }
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    return await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Stored entries are unvalidated JSON from disk; check what the installer reads from them. */
function isStored(value: unknown): value is StoredApp {
  const { manifest, source } = (value ?? {}) as Partial<Record<"manifest" | "source", Record<string, unknown> | null>>;
  const text = (item: unknown) => typeof item === "string";
  return (
    text(manifest?.id) && text(manifest?.name) && text(manifest?.entry) && text(source?.repo) && text(source?.sha)
  );
}

/** The icon as an image, never as markup: it comes from a stranger's repository. */
function looks(app: StoredApp): Pick<BrainModule, "icon" | "artwork"> {
  if (!app.manifest.icon) return { icon: null };
  const image = () => createElement("img", { src: iconSrc(app.manifest.icon!), alt: "", className: "size-full" });
  return { icon: image(), artwork: createElement("div", { className: "tile-logo" }, image()) };
}

export function createInstaller(host: AppHost) {
  let apps: InstalledApp[] = [];
  const listeners = new Set<() => void>();
  /** Ids this installer put in the registry, so it never replaces or removes a built-in module. */
  const mine = new Set<string>();

  const put = (app: InstalledApp) => {
    apps = [...apps.filter((item) => item.manifest.id !== app.manifest.id), app].sort((a, b) =>
      a.manifest.name.localeCompare(b.manifest.name),
    );
    for (const listener of listeners) listener();
  };

  async function load(app: StoredApp, bundle: string): Promise<void> {
    const { id, name, description, accent, permissions } = app.manifest;
    if (moduleRegistry.get(id) && !mine.has(id)) throw new Error(`"${id}" is a built-in app`);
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
    mine.add(id);
  }

  return {
    /** Runs the app, then stores it. Installing over an installed app replaces it. Throws with the reason. */
    async install(app: StoredApp, bundle: string): Promise<void> {
      const id = app.manifest.id;
      const previous = moduleRegistry.get(id);
      await load(app, bundle);
      try {
        if (!(await host.store.appsSave(app, bundle))) throw new Error("The app could not be saved");
      } catch (error) {
        // Put things back as they were: a failed update must not take down the running app.
        if (previous) moduleRegistry.register(previous);
        else {
          moduleRegistry.unregister(id);
          mine.delete(id);
        }
        throw error;
      }
      put(app);
    },

    async remove(id: string): Promise<void> {
      // The files go first: an app that could not be deleted stays running and listed, as it will at next start.
      if (!(await host.store.appsRemove(id))) throw new Error("The app could not be removed");
      if (mine.delete(id)) moduleRegistry.unregister(id);
      apps = apps.filter((item) => item.manifest.id !== id);
      for (const listener of listeners) listener();
    },

    /** Starts every stored app. One that fails is reported and skipped. */
    async loadInstalled(): Promise<void> {
      let stored: unknown[];
      try {
        stored = await host.store.appsList();
      } catch (error) {
        host.report("Installed apps could not be read", reason(error));
        return;
      }
      for (const app of stored) {
        // Not listed: without an id and name it could not be shown or removed safely.
        if (!isStored(app)) {
          host.report("An installed app could not start", "its stored details are damaged");
          continue;
        }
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
