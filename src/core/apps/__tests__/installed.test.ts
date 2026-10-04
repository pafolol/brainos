import { describe, expect, it } from "vitest";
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
      appsRemove: async (id) => void disk.delete(id),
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
    expect(moduleRegistry.get("settings")).toBeUndefined();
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
});
