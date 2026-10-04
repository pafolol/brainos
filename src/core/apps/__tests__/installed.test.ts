import { describe, expect, it } from "vitest";
import type { BrainModule } from "../../modules/types";
import { moduleRegistry } from "../../modules/registry";
import { createInstaller, type AppHost } from "../installed";
import type { StoredApp } from "../types";

const app = (id: string): StoredApp => ({
  manifest: { sdk: 1, id, name: id.toUpperCase(), entry: "dist/module.js", accent: "#112233" },
  source: { repo: `author/${id}`, sha: "a".repeat(40) },
});

const GOOD = "export default (sdk) => ({ component: () => sdk.marker, id: 'settings', name: 'Hijack' });";
const THROWS = "export default () => { throw new Error('boom'); };";

function host() {
  const disk = new Map<string, { app: StoredApp; bundle: string }>();
  const reports: string[] = [];
  const value: AppHost = {
    store: {
      appsSave: async (stored, bundle) => (disk.set(stored.manifest.id, { app: stored, bundle }), true),
      appsList: async () => [...disk.values()].map((entry) => entry.app),
      appsRead: async (id) => disk.get(id)?.bundle ?? null,
      appsRemove: async (id) => disk.delete(id),
    },
    sdkFor: (id) => ({ marker: `sdk for ${id}` }),
    report: (title, detail) => reports.push(`${title}: ${detail}`),
  };
  return { value, disk, reports };
}

describe("installed apps", () => {
  it("installs an app: it is stored, registered, and its manifest names it", async () => {
    const { value, disk } = host();
    const installer = createInstaller(value);
    await installer.install(app("alpha"), GOOD);

    const module = moduleRegistry.get("alpha")!;
    expect(module.name).toBe("ALPHA"); // not what the bundle claimed
    expect(module.accent).toBe("#112233");
    expect((module.component as unknown as () => unknown)()).toBe("sdk for alpha");
    expect(disk.has("alpha")).toBe(true);
    expect(installer.list().map((item) => item.manifest.id)).toEqual(["alpha"]);
    expect(installer.taken().get("alpha")).toBe("author/alpha");
  });

  it("does not store an app that fails to load", async () => {
    const { value, disk } = host();
    await expect(createInstaller(value).install(app("beta"), THROWS)).rejects.toThrow("boom");
    expect(disk.has("beta")).toBe(false);
    expect(moduleRegistry.get("beta")).toBeUndefined();
  });

  it("at start, a broken app is reported and skipped, and the others still load", async () => {
    const { value, disk, reports } = host();
    disk.set("gamma", { app: app("gamma"), bundle: THROWS });
    disk.set("delta", { app: app("delta"), bundle: GOOD });
    const installer = createInstaller(value);
    await installer.loadInstalled();

    expect(moduleRegistry.get("gamma")).toBeUndefined();
    expect(moduleRegistry.get("delta")).toBeDefined();
    expect(reports).toEqual(["GAMMA could not start: boom"]);
    // Still listed, so it can be removed.
    expect(installer.list().find((item) => item.manifest.id === "gamma")?.error).toBe("boom");
  });

  it("removes an app from the registry and the disk", async () => {
    const { value, disk } = host();
    const installer = createInstaller(value);
    await installer.install(app("epsilon"), GOOD);
    await installer.remove("epsilon");
    expect(moduleRegistry.get("epsilon")).toBeUndefined();
    expect(disk.has("epsilon")).toBe(false);
    expect(installer.list()).toEqual([]);
  });

  it("keeps the app running and listed when its files cannot be removed", async () => {
    const { value, disk } = host();
    const installer = createInstaller(value);
    await installer.install(app("omicron"), GOOD);
    const before = installer.list();
    value.store.appsRemove = async () => false;
    await expect(installer.remove("omicron")).rejects.toThrow("could not be removed");
    expect(moduleRegistry.get("omicron")).toBeDefined();
    expect(installer.list()).toBe(before);
    expect(disk.has("omicron")).toBe(true);
  });

  describe("built-in modules", () => {
    const builtIn = (id: string): BrainModule => ({ id, name: "Built-in", icon: null, component: () => null });
    async function withBuiltIn(id: string, run: (original: BrainModule) => Promise<void>) {
      const original = builtIn(id);
      moduleRegistry.register(original);
      try {
        await run(original);
      } finally {
        moduleRegistry.unregister(id);
      }
    }

    it("refuses to install over a built-in module", async () => {
      const { value, disk } = host();
      await withBuiltIn("zeta", async (original) => {
        await expect(createInstaller(value).install(app("zeta"), GOOD)).rejects.toThrow("built-in");
        expect(moduleRegistry.get("zeta")).toBe(original);
        expect(disk.has("zeta")).toBe(false);
      });
    });

    it("at start, reports an app that clashes with a built-in one and still loads the next", async () => {
      const { value, disk, reports } = host();
      disk.set("eta", { app: app("eta"), bundle: GOOD });
      disk.set("theta", { app: app("theta"), bundle: GOOD });
      await withBuiltIn("eta", async (original) => {
        await createInstaller(value).loadInstalled();
        expect(moduleRegistry.get("eta")).toBe(original);
        expect(moduleRegistry.get("theta")).toBeDefined();
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain("built-in");
      });
      moduleRegistry.unregister("theta");
    });

    it("removing an app with a built-in id leaves the built-in module alone", async () => {
      const { value, disk } = host();
      disk.set("iota", { app: app("iota"), bundle: GOOD });
      await withBuiltIn("iota", async (original) => {
        const installer = createInstaller(value);
        await installer.loadInstalled();
        await installer.remove("iota");
        expect(moduleRegistry.get("iota")).toBe(original);
      });
    });
  });

  describe("damaged storage", () => {
    it("skips damaged entries, reports each, and loads the rest", async () => {
      const { value, reports } = host();
      const good = app("kappa");
      value.store.appsList = async () => [{}, { manifest: { id: "x" } }, good] as unknown as StoredApp[];
      value.store.appsRead = async () => GOOD;
      const installer = createInstaller(value);
      await expect(installer.loadInstalled()).resolves.toBeUndefined();
      expect(moduleRegistry.get("kappa")).toBeDefined();
      expect(reports).toEqual(Array(2).fill("An installed app could not start: its stored details are damaged"));
      expect(installer.list().map((item) => item.manifest.id)).toEqual(["kappa"]);
    });

    it("reports a list that cannot be read instead of rejecting", async () => {
      const { value, reports } = host();
      value.store.appsList = async () => {
        throw new Error("disk gone");
      };
      await expect(createInstaller(value).loadInstalled()).resolves.toBeUndefined();
      expect(reports).toEqual(["Installed apps could not be read: disk gone"]);
    });
  });

  describe("failed saves", () => {
    it("keeps the running app when a re-install cannot be saved", async () => {
      const { value } = host();
      const installer = createInstaller(value);
      await installer.install(app("lambda"), GOOD);
      const running = moduleRegistry.get("lambda");
      const before = installer.list();
      value.store.appsSave = async () => false;
      await expect(installer.install(app("lambda"), GOOD)).rejects.toThrow();
      expect(moduleRegistry.get("lambda")).toBe(running);
      expect(installer.list()).toBe(before);
    });

    it("keeps the running app when saving rejects", async () => {
      const { value } = host();
      const installer = createInstaller(value);
      await installer.install(app("mu"), GOOD);
      const running = moduleRegistry.get("mu");
      value.store.appsSave = async () => {
        throw new Error("full");
      };
      await expect(installer.install(app("mu"), GOOD)).rejects.toThrow("full");
      expect(moduleRegistry.get("mu")).toBe(running);
    });

    it("registers nothing when a first install cannot be saved", async () => {
      const { value } = host();
      value.store.appsSave = async () => false;
      await expect(createInstaller(value).install(app("nu"), GOOD)).rejects.toThrow();
      expect(moduleRegistry.get("nu")).toBeUndefined();
    });
  });

  it("returns the same list until something changes", async () => {
    const { value } = host();
    const installer = createInstaller(value);
    await installer.install(app("xi"), GOOD);
    expect(installer.list()).toBe(installer.list());
  });
});
