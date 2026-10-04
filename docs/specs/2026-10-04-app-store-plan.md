# App Store Implementation Plan

**Goal:** Replace the Terminal module with a Store that installs BrainOS apps from GitHub repos, with a "Backed by BrainOS" tier and a community tier.

**Architecture:** The webview fetches an app's manifest and prebuilt bundle from GitHub by commit SHA and validates them in TypeScript (`src/core/apps/appSource.ts`). An installer (`src/core/apps/installed.ts`) imports the bundle, hands its factory the host SDK, and registers the result in the existing `moduleRegistry`. Rust only persists apps under the app-data folder. The Store module is the UI over those two.

**Tech Stack:** React 19, TypeScript, Vitest (node environment), Tauri 2, Rust. No new dependencies.

**Spec:** `docs/specs/2026-10-04-app-store-design.md`. Read it first.

## Global Constraints

- No new npm or cargo dependencies.
- No assistant or tool attribution in commits, code comments or docs. Commit messages are one plain imperative sentence, like the existing history ("Let text fields take a paste").
- App code is fetched and stored by 40-character commit SHA only, never by branch name.
- App `id` matches `^[a-z][a-z0-9-]{0,63}$`.
- A manifest is accepted only when `sdk === 1`.
- Bundle size cap: 5 MB (`5 * 1024 * 1024`).
- An app's SVG icon is rendered only as `<img src="data:image/svg+xml,…">`. Never pass it to `LogoIcon`, `LogoArt` or `dangerouslySetInnerHTML`.
- Official index: `https://raw.githubusercontent.com/Emidolo/brainos-apps/main/index.json`. Community topic: `brainos-app`.
- Installing is never offered as a suggested move.
- Unit tests run in node with no DOM (`vitest.config.ts`). Files under test must not touch `window`, `document` or `navigator` at import time.

## File Structure

| File | Responsibility |
|---|---|
| `src/core/apps/types.ts` (new) | `AppManifest`, `AppSource`, `StoredApp`, `BackedApp`, `CommunityRepo` |
| `src/core/apps/appSource.ts` (new) | Everything that talks to GitHub, plus manifest validation. Pure, no React |
| `src/core/apps/installed.ts` (new) | `createInstaller(host)`: load a bundle, register it, keep the installed list |
| `src/core/apps/index.ts` (new) | The one real installer, wired to `system`, the SDK and `notify` |
| `src/core/modules/sdk.ts` (new) | The plugin API handed to an app's factory |
| `src-tauri/src/apps.rs` (new) | Save / list / read / remove under `<app-data>/apps/<id>/` |
| `src/core/system/types.ts`, `index.ts` | Four `apps*` bridge methods, native and in-memory |
| `src/modules/store/` (new) | `index.tsx`, `StoreApp.tsx`, `situation.ts` |
| `src/modules/terminal/` | Deleted |
| `docs/apps.md` (new) | Author guide: manifest, SDK, how to publish |

---

### Task 1: App types, GitHub source and manifest validation

**Files:**
- Create: `src/core/apps/types.ts`
- Create: `src/core/apps/appSource.ts`
- Test: `src/core/apps/__tests__/appSource.test.ts`

**Interfaces:**
- Produces:
  - `parseRepo(input: string): string | null` returning `"owner/name"`
  - `validateManifest(raw: unknown, repo: string, taken: ReadonlyMap<string, string | null>): AppManifest`, throws `Error` with a user-readable reason. `taken` maps an id to the repo it was installed from, or `null` for a built-in module.
  - `resolveSha(repo: string, ref?: string): Promise<string>`
  - `fetchManifest(repo: string, sha: string, taken: ReadonlyMap<string, string | null>): Promise<AppManifest>`
  - `fetchBundle(repo: string, sha: string, entry: string): Promise<string>`
  - `fetchBacked(): Promise<BackedApp[]>`
  - `searchCommunity(refresh?: boolean): Promise<CommunityRepo[]>`
  - `iconSrc(svg: string): string`
  - `MAX_BUNDLE_BYTES`

- [ ] **Step 1: Write the types**

`src/core/apps/types.ts`:

```ts
/** `brainos.json` at the root of an app's repository. */
export interface AppManifest {
  /** The plugin API version the app was built for. */
  sdk: 1;
  id: string;
  name: string;
  /** Path of the prebuilt bundle inside the repository. */
  entry: string;
  description?: string;
  version?: string;
  accent?: string;
  /** SVG markup. Untrusted: show it with `iconSrc`, never inline. */
  icon?: string;
  /** Shown to the user before installing; not enforced. */
  permissions?: string[];
}

/** Exactly which code an app is: a repository at one commit. */
export interface AppSource {
  /** `owner/name` on GitHub. */
  repo: string;
  sha: string;
}

export interface StoredApp {
  manifest: AppManifest;
  source: AppSource;
}

/** An entry in the official index: a repository at the commit that was reviewed. */
export interface BackedApp extends AppSource {
  id: string;
  name: string;
  description: string;
}

/** A repository carrying the community topic, as GitHub's search describes it. */
export interface CommunityRepo {
  repo: string;
  description: string;
  stars: number;
}
```

- [ ] **Step 2: Write the failing tests**

`src/core/apps/__tests__/appSource.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBacked, fetchBundle, iconSrc, MAX_BUNDLE_BYTES, parseRepo, validateManifest } from "../appSource";

const SHA = "a".repeat(40);
const good = { sdk: 1, id: "pomodoro", name: "Pomodoro", entry: "dist/module.js" };
const none = new Map<string, string | null>();

afterEach(() => vi.unstubAllGlobals());

describe("parseRepo", () => {
  it.each([
    ["owner/name", "owner/name"],
    ["https://github.com/owner/name", "owner/name"],
    ["https://github.com/owner/name.git", "owner/name"],
    ["github.com/owner/name/tree/main", "owner/name"],
    ["  owner/na.me-2  ", "owner/na.me-2"],
  ])("accepts %s", (input, repo) => expect(parseRepo(input)).toBe(repo));

  it.each(["", "owner", "https://evil.example/owner/name", "owner/..", "../name", "javascript:alert(1)/x", "a b/c"])(
    "refuses %s",
    (input) => expect(parseRepo(input)).toBeNull(),
  );
});

describe("validateManifest", () => {
  it("keeps the known fields of a good manifest", () => {
    const manifest = validateManifest({ ...good, accent: "#f59e0b", extra: 1 }, "o/r", none);
    expect(manifest).toMatchObject({ ...good, accent: "#f59e0b" });
    expect(manifest).not.toHaveProperty("extra");
  });

  it.each([
    ["a newer sdk", { ...good, sdk: 2 }, "sdk"],
    ["an id with capitals", { ...good, id: "Pomodoro" }, "id"],
    ["a missing name", { ...good, name: " " }, "name"],
    ["an entry that climbs out", { ...good, entry: "../module.js" }, "entry"],
    ["an absolute entry", { ...good, entry: "/module.js" }, "entry"],
    ["an entry that is not JavaScript", { ...good, entry: "dist/module.wasm" }, "entry"],
    ["something that is not an object", "nope", "brainos.json"],
  ])("refuses %s", (_, raw, word) => expect(() => validateManifest(raw, "o/r", none)).toThrow(word));

  it("refuses the id of a built-in app", () => {
    expect(() => validateManifest({ ...good, id: "settings" }, "o/r", new Map([["settings", null]]))).toThrow("built-in");
  });

  it("refuses an id installed from another repository, but allows the same one", () => {
    const taken = new Map([["pomodoro", "first/repo"]]);
    expect(() => validateManifest(good, "second/repo", taken)).toThrow("first/repo");
    expect(validateManifest(good, "First/Repo", taken).id).toBe("pomodoro");
  });

  it("drops an accent that is not a hex colour", () => {
    expect(validateManifest({ ...good, accent: "red; background:url(x)" }, "o/r", none).accent).toBeUndefined();
  });
});

describe("fetching", () => {
  it("treats a missing official index as an empty one, and skips malformed entries", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    expect(await fetchBacked()).toEqual([]);

    const entry = { repo: "o/r", sha: SHA, id: "x", name: "X", description: "" };
    vi.stubGlobal("fetch", async () => Response.json({ apps: [entry, { repo: "o/r", sha: "main" }, 7] }));
    expect(await fetchBacked()).toEqual([entry]);
  });

  it("refuses a bundle over the size cap", async () => {
    vi.stubGlobal("fetch", async () => new Response("x".repeat(MAX_BUNDLE_BYTES + 1)));
    await expect(fetchBundle("o/r", SHA, "dist/module.js")).rejects.toThrow("5 MB");
  });
});

it("an icon becomes an image address, not markup", () => {
  expect(iconSrc('<svg onload="x()"/>')).toBe("data:image/svg+xml;utf8,%3Csvg%20onload%3D%22x()%22%2F%3E");
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `npx vitest run src/core/apps`
Expected: FAIL, cannot resolve `../appSource`.

- [ ] **Step 4: Implement `appSource.ts`**

`src/core/apps/appSource.ts`:

```ts
/**
 * Where apps come from: GitHub, and nowhere else.
 *
 * An app is a repository at one commit. Everything is fetched by that
 * commit's SHA, so what the user agreed to install is what runs. Nothing here
 * runs app code; see `installed.ts`.
 */
import type { AppManifest, BackedApp, CommunityRepo } from "./types";

export const BACKED_INDEX = "https://raw.githubusercontent.com/Emidolo/brainos-apps/main/index.json";
export const COMMUNITY_TOPIC = "brainos-app";
export const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/;

/** `owner/name` from what the user typed or pasted, or null when it is not a GitHub repository. */
export function parseRepo(input: string): string | null {
  const match = REPO.exec(input.trim());
  if (!match) return null;
  const name = match[2].replace(/\.git$/, "");
  if (!name || /^\.+$/.test(name)) return null;
  return `${match[1]}/${name}`;
}

/** An app's icon as an image address. An image cannot run script; inline SVG can. */
export function iconSrc(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

/**
 * Checks a `brainos.json` and returns only the fields BrainOS knows.
 * `taken` maps an id in use to the repository it came from; null is a
 * built-in app, whose id no installed app may take.
 */
export function validateManifest(raw: unknown, repo: string, taken: ReadonlyMap<string, string | null>): AppManifest {
  if (typeof raw !== "object" || raw === null) throw new Error("brainos.json is not an object");
  const m = raw as Record<string, unknown>;
  if (m.sdk !== 1) throw new Error('This app was made for a different BrainOS ("sdk" must be 1)');

  const id = text(m.id, 64);
  if (!id || !ID.test(id)) throw new Error('"id" must be lowercase letters, digits and dashes');
  if (taken.has(id)) {
    const owner = taken.get(id);
    if (owner == null) throw new Error(`"${id}" is the id of a built-in app`);
    if (owner.toLowerCase() !== repo.toLowerCase()) throw new Error(`"${id}" is already installed from ${owner}`);
  }

  const name = text(m.name, 60)?.trim();
  if (!name) throw new Error('"name" is missing');

  const entry = text(m.entry, 200);
  const parts = entry?.split("/") ?? [];
  if (!entry || !entry.endsWith(".js") || entry.includes("\\") || parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new Error('"entry" must be a relative path to a .js file inside the repository');
  }

  return {
    sdk: 1,
    id,
    name,
    entry,
    description: text(m.description, 200),
    version: text(m.version, 20),
    // Ends up in a CSS variable, so only a plain hex colour is let through.
    accent: typeof m.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(m.accent) ? m.accent : undefined,
    icon: text(m.icon, 20_000),
    permissions: Array.isArray(m.permissions)
      ? m.permissions.filter((p): p is string => typeof p === "string" && p.length <= 40).slice(0, 20)
      : undefined,
  };
}

async function get(url: string, what: string, accept?: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, accept ? { headers: { Accept: accept } } : undefined);
  } catch {
    throw new Error("GitHub cannot be reached. Check the connection and try again.");
  }
  if (response.status === 403 || response.status === 429) {
    throw new Error("GitHub is rate-limiting requests, try again in a minute");
  }
  if (response.status === 404) throw new Error(`${what} was not found`);
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${what}`);
  return response;
}

const raw = (repo: string, sha: string, path: string) => `https://raw.githubusercontent.com/${repo}/${sha}/${path}`;

/** The commit a branch or tag points at right now; the default branch when no ref is given. */
export async function resolveSha(repo: string, ref = "HEAD"): Promise<string> {
  const response = await get(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`,
    `The repository ${repo}`,
    "application/vnd.github.sha",
  );
  const sha = (await response.text()).trim();
  if (!SHA.test(sha)) throw new Error(`GitHub did not name a commit for ${repo}`);
  return sha;
}

export async function fetchManifest(
  repo: string,
  sha: string,
  taken: ReadonlyMap<string, string | null>,
): Promise<AppManifest> {
  const response = await get(raw(repo, sha, "brainos.json"), `brainos.json in ${repo}`);
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error("brainos.json is not valid JSON");
  }
  return validateManifest(json, repo, taken);
}

export async function fetchBundle(repo: string, sha: string, entry: string): Promise<string> {
  const response = await get(raw(repo, sha, entry), `${entry} in ${repo}`);
  const code = await response.text();
  if (code.length > MAX_BUNDLE_BYTES) throw new Error("The app is larger than 5 MB");
  return code;
}

/** The apps BrainOS backs. A missing index is an empty one, not an error. */
export async function fetchBacked(): Promise<BackedApp[]> {
  let response: Response;
  try {
    response = await get(BACKED_INDEX, "The official app list");
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("was not found")) return [];
    throw error;
  }
  const body = (await response.json()) as { apps?: unknown };
  return (Array.isArray(body.apps) ? body.apps : []).flatMap((entry) => {
    const e = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const repo = typeof e.repo === "string" ? parseRepo(e.repo) : null;
    if (!repo || typeof e.sha !== "string" || !SHA.test(e.sha) || typeof e.id !== "string" || typeof e.name !== "string") {
      return [];
    }
    return [{ repo, sha: e.sha, id: e.id, name: e.name, description: text(e.description, 200) ?? "" }];
  });
}

let community: CommunityRepo[] | null = null;

/**
 * Repositories carrying the community topic. Unauthenticated search allows
 * about ten requests a minute, so the answer is kept for the session.
 */
export async function searchCommunity(refresh = false): Promise<CommunityRepo[]> {
  if (community && !refresh) return community;
  const response = await get(
    `https://api.github.com/search/repositories?q=topic:${COMMUNITY_TOPIC}&sort=stars&per_page=50`,
    "The community app search",
  );
  const body = (await response.json()) as { items?: { full_name: string; description: string | null; stargazers_count: number }[] };
  community = (body.items ?? []).map((item) => ({
    repo: item.full_name,
    description: item.description ?? "",
    stars: item.stargazers_count,
  }));
  return community;
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `npx vitest run src/core/apps`
Expected: PASS, all cases.

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/core/apps
git commit -m "Fetch and validate apps from GitHub repositories"
```

---

### Task 2: Persistence in the native layer and the system bridge

**Files:**
- Create: `src-tauri/src/apps.rs`
- Modify: `src-tauri/src/lib.rs` (the `mod` list at the top, and `invoke_handler`)
- Modify: `src/core/system/types.ts` (end of `SystemBridge`)
- Modify: `src/core/system/index.ts` (`tauriSystem` and `webSystem`)

**Interfaces:**
- Consumes: `StoredApp` from `src/core/apps/types.ts`.
- Produces, on `SystemBridge`:
  - `appsSave(app: StoredApp, bundle: string): Promise<boolean>`
  - `appsList(): Promise<StoredApp[]>`
  - `appsRead(id: string): Promise<string | null>`
  - `appsRemove(id: string): Promise<void>`

- [ ] **Step 1: Write `apps.rs` with its test**

`src-tauri/src/apps.rs`:

```rust
//! Installed apps on disk: `<app data>/apps/<id>/app.json` and `module.js`.
//!
//! The webview fetches and checks an app; this only keeps it between runs.
//! Every path is built from an id checked here, so no command can write or
//! delete outside the apps folder.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{AppHandle, Manager};

const MAX_BUNDLE_BYTES: usize = 5 * 1024 * 1024;

fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    id.len() <= 64
        && matches!(chars.next(), Some(c) if c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn apps_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("apps"))
}

fn app_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not a valid app id"));
    }
    Ok(apps_dir(app)?.join(id))
}

#[tauri::command]
pub fn apps_save(app: AppHandle, entry: Value, bundle: String) -> Result<(), String> {
    if bundle.len() > MAX_BUNDLE_BYTES {
        return Err("The app is larger than 5 MB".into());
    }
    let id = entry["manifest"]["id"].as_str().ok_or("The app has no id")?;
    let dir = app_dir(&app, id)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("module.js"), bundle).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("app.json"), entry.to_string()).map_err(|e| e.to_string())
}

/// Every app that can be read. A folder that cannot is left out, not an error.
#[tauri::command]
pub fn apps_list(app: AppHandle) -> Result<Vec<Value>, String> {
    let Ok(entries) = std::fs::read_dir(apps_dir(&app)?) else {
        return Ok(Vec::new()); // nothing installed yet
    };
    Ok(entries
        .filter_map(Result::ok)
        .filter_map(|entry| std::fs::read_to_string(entry.path().join("app.json")).ok())
        .filter_map(|text| serde_json::from_str(&text).ok())
        .collect())
}

#[tauri::command]
pub fn apps_read(app: AppHandle, id: String) -> Result<String, String> {
    std::fs::read_to_string(app_dir(&app, &id)?.join("module.js")).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apps_remove(app: AppHandle, id: String) -> Result<(), String> {
    match std::fs::remove_dir_all(app_dir(&app, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::valid_id;

    #[test]
    fn only_plain_ids_reach_the_disk() {
        for id in ["pomodoro", "a", "my-app-2"] {
            assert!(valid_id(id), "{id}");
        }
        for id in ["", "..", "../x", "a/b", "a\\b", "Upper", "2fast", "a.b", &"a".repeat(65)] {
            assert!(!valid_id(id), "{id}");
        }
    }
}
```

- [ ] **Step 2: Register the module and commands**

In `src-tauri/src/lib.rs`, add `mod apps;` above `mod gaze;`, and add these four lines to `tauri::generate_handler![…]` after `system::quit,`:

```rust
            apps::apps_save,
            apps::apps_list,
            apps::apps_read,
            apps::apps_remove,
```

- [ ] **Step 3: Run the Rust test**

Run: `cargo test --manifest-path src-tauri/Cargo.toml apps`
Expected: `test apps::tests::only_plain_ids_reach_the_disk ... ok`

- [ ] **Step 4: Add the bridge methods**

In `src/core/system/types.ts`, add at the top:

```ts
import type { StoredApp } from "../apps/types";
```

and inside `SystemBridge`, after `quit(): Promise<void>;`:

```ts

  // ---- installed apps; the host only keeps them, see `core/apps` ----
  /** Resolves to whether the app was stored. */
  appsSave(app: StoredApp, bundle: string): Promise<boolean>;
  appsList(): Promise<StoredApp[]>;
  /** The app's bundle, or `null` when it cannot be read. */
  appsRead(id: string): Promise<string | null>;
  appsRemove(id: string): Promise<void>;
```

In `src/core/system/index.ts`, add the import:

```ts
import type { StoredApp } from "../apps/types";
```

In `tauriSystem`, after the `quit` entry:

```ts
  appsSave: (app, bundle) => succeeded("apps_save", { entry: app, bundle }),
  appsList: () => native<StoredApp[]>("apps_list", undefined, []),
  appsRead: (id) => native<string | null>("apps_read", { id }, null),
  appsRemove: async (id) => {
    await succeeded("apps_remove", { id });
  },
```

Above `webSystem`, add:

```ts
/** Browser preview: installed apps last until the page is reloaded. */
const sessionApps = new Map<string, { app: StoredApp; bundle: string }>();
```

In `webSystem`, after its `quit` entry:

```ts
  appsSave: async (app, bundle) => {
    sessionApps.set(app.manifest.id, { app, bundle });
    return true;
  },
  appsList: async () => [...sessionApps.values()].map((entry) => entry.app),
  appsRead: async (id) => sessionApps.get(id)?.bundle ?? null,
  appsRemove: async (id) => {
    sessionApps.delete(id);
  },
```

- [ ] **Step 5: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/apps.rs src-tauri/src/lib.rs src/core/system
git commit -m "Keep installed apps on disk between runs"
```

---

### Task 3: The SDK, the installer and loading at start

**Files:**
- Create: `src/core/modules/sdk.ts`
- Create: `src/core/apps/installed.ts`
- Create: `src/core/apps/index.ts`
- Modify: `src/main.tsx`
- Test: `src/core/apps/__tests__/installed.test.ts`

**Interfaces:**
- Consumes: `StoredApp`; `iconSrc` from Task 1; the `apps*` bridge methods from Task 2; `moduleRegistry`.
- Produces:
  - `createSdk(id: string): BrainSdk`
  - `createInstaller(host: AppHost): Installer` where

    ```ts
    interface AppHost {
      store: Pick<SystemBridge, "appsSave" | "appsList" | "appsRead" | "appsRemove">;
      sdkFor(id: string): unknown;
      report(title: string, detail: string): void;
    }
    interface InstalledApp extends StoredApp { error?: string }
    interface Installer {
      install(app: StoredApp, bundle: string): Promise<void>; // throws
      remove(id: string): Promise<void>;
      loadInstalled(): Promise<void>;
      list(): InstalledApp[];               // stable between changes
      subscribe(listener: () => void): () => void;
      taken(): Map<string, string | null>;  // for validateManifest
    }
    ```
  - `apps: Installer`, exported from `src/core/apps/index.ts`.

- [ ] **Step 1: Write the failing tests**

`src/core/apps/__tests__/installed.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run src/core/apps/__tests__/installed.test.ts`
Expected: FAIL, cannot resolve `../installed`.

- [ ] **Step 3: Implement the installer**

`src/core/apps/installed.ts`:

```ts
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
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run src/core/apps`
Expected: PASS, both files.

- [ ] **Step 5: Write the SDK**

`src/core/modules/sdk.ts`:

```ts
/**
 * What an installed app is given: the whole plugin API, and nothing else is
 * promised to stay. Changing or removing anything here breaks apps already
 * published, so that takes a new `SDK_VERSION` and a manifest check.
 *
 * An app uses the host's React through this object rather than bundling its
 * own, so its components share the shell's focus system and hooks.
 */
import * as React from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { Focusable } from "../focus/Focusable";
import { pushBackHandler } from "../shell/shell";
import { system } from "../system";
import { moduleRegistry } from "./registry";
import type { ModuleStatus } from "./types";

export const SDK_VERSION = 1;

export function createSdk(id: string) {
  return {
    version: SDK_VERSION,
    React,
    FocusButton,
    TextTarget,
    SectionTitle,
    Focusable,
    useSuggestedContext,
    pushBackHandler,
    system,
    notify,
    /** The status line and unread count on the app's own home tile. */
    setStatus: (status: ModuleStatus) => moduleRegistry.setStatus(id, status),
  };
}

export type BrainSdk = ReturnType<typeof createSdk>;
```

- [ ] **Step 6: Wire the real installer and load at start**

`src/core/apps/index.ts`:

```ts
import { notify } from "../../stores/notificationStore";
import { createSdk } from "../modules/sdk";
import { system } from "../system";
import { createInstaller } from "./installed";

/** The apps installed on this machine. */
export const apps = createInstaller({
  store: system,
  sdkFor: createSdk,
  report: (title, detail) => notify(title, detail, "warning"),
});
```

In `src/main.tsx`, add the import and one line after `registerBuiltinModules();`:

```ts
import { apps } from "./core/apps";
```

```ts
registerBuiltinModules();
// After the built-in ones, so an installed app can never take a built-in id.
void apps.loadInstalled();
startBrainOS();
```

- [ ] **Step 7: Typecheck and run everything**

Run: `npm run typecheck && npm test`
Expected: no type errors; all tests pass.

- [ ] **Step 8: Commit**

```bash
git add src/core/apps src/core/modules/sdk.ts src/main.tsx
git commit -m "Load installed apps into the module registry"
```

---

### Task 4: The Store module, in place of Terminal

**Files:**
- Create: `src/assets/logos/store.svg`
- Create: `src/modules/store/index.tsx`
- Create: `src/modules/store/situation.ts`
- Create: `src/modules/store/StoreApp.tsx`
- Modify: `src/modules/index.ts`
- Modify: `src/core/suggest/__tests__/situations.test.ts`
- Delete: `src/modules/terminal/` (three files), `src/assets/logos/terminal.svg`

**Interfaces:**
- Consumes: `apps` (Task 3); `fetchBacked`, `fetchBundle`, `fetchManifest`, `iconSrc`, `parseRepo`, `resolveSha`, `searchCommunity` (Task 1); `FocusButton`, `TextTarget`, `SectionTitle`, `Focusable`, `openModule`, `pushBackHandler`, `useSuggestedContext`, `notify` (existing).
- Produces: `storeModule`; `storeSituation(tab: string, installed: { id: string; name: string }[]): string`; `storeMoves(installed: { id: string }[], open: (id: string) => void): Move[]`.

- [ ] **Step 1: Replace the Terminal case in the situations test**

In `src/core/suggest/__tests__/situations.test.ts`, replace the import

```ts
import { terminalMoves, terminalSituation } from "../../../modules/terminal/situation";
```

with

```ts
import { storeMoves, storeSituation } from "../../../modules/store/situation";
```

and replace the whole `it("Terminal runs only commands the shell knows", …)` block with

```ts
  it("Store opens only apps that are installed, and never installs", () => {
    const installed = [{ id: "pomodoro", name: "Pomodoro" }];
    const moves = storeMoves(installed, () => undefined);
    expect(moves.map((move) => move.id)).toEqual(["open"]);
    expect(accepts(moves, "open", "pomodoro")).toBe(true);
    expect(accepts(moves, "open", "author/other-app")).toBe(false);
    expect(storeSituation("installed", installed)).toContain("pomodoro (Pomodoro)");
    expect(storeSituation("community", [])).toContain("Nothing is installed");
  });
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/core/suggest/__tests__/situations.test.ts`
Expected: FAIL, cannot resolve `modules/store/situation`.

- [ ] **Step 3: Write the situation**

`src/modules/store/situation.ts`:

```ts
import type { Move } from "../../core/suggest/types";

/** What the user is looking at in the Store, for the suggestion model. */
export function storeSituation(tab: string, installed: { id: string; name: string }[]): string {
  return [
    "Module: Store. The user browses apps other people made and installs them from GitHub.",
    `Showing: the ${tab} list.`,
    installed.length
      ? `Installed: ${installed.map((app) => `${app.id} (${app.name})`).join("; ")}`
      : "Nothing is installed yet.",
    "Suggest an installed app worth opening.",
  ].join("\n");
}

/** Opening only. Installing runs a stranger's code, so the user must choose it themselves. */
export function storeMoves(installed: { id: string }[], open: (id: string) => void): Move[] {
  return [
    {
      id: "open",
      describe: "opens an installed app; arg is its id exactly as listed",
      accepts: (arg) => installed.some((app) => app.id === arg),
      run: open,
    },
  ];
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `npx vitest run src/core/suggest/__tests__/situations.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the logo and the module definition**

`src/assets/logos/store.svg` (same single-colour form as `folder.svg`):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" data-slot="icon">
  <path fill-rule="evenodd" clip-rule="evenodd" d="M7.5 6v.75H5.513c-.96 0-1.764.724-1.865 1.679l-1.263 12A1.875 1.875 0 0 0 4.25 22.5h15.5a1.875 1.875 0 0 0 1.865-2.071l-1.263-12a1.875 1.875 0 0 0-1.865-1.679H16.5V6a4.5 4.5 0 1 0-9 0ZM12 3a3 3 0 0 0-3 3v.75h6V6a3 3 0 0 0-3-3Zm-3 8.25a3 3 0 1 0 6 0v-.75a.75.75 0 0 1 1.5 0v.75a4.5 4.5 0 1 1-9 0v-.75a.75.75 0 0 1 1.5 0v.75Z"/>
</svg>
```

`src/modules/store/index.tsx`:

```tsx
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
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./StoreApp")),
  permissions: ["net:github", "apps:install"],
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} />,
});
```

- [ ] **Step 6: Write the Store screen**

`src/modules/store/StoreApp.tsx`:

```tsx
import { Download, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import { apps } from "../../core/apps";
import {
  fetchBacked,
  fetchBundle,
  fetchManifest,
  iconSrc,
  parseRepo,
  resolveSha,
  searchCommunity,
} from "../../core/apps/appSource";
import type { AppManifest, AppSource, BackedApp, CommunityRepo } from "../../core/apps/types";
import { Focusable } from "../../core/focus/Focusable";
import { openModule, pushBackHandler } from "../../core/shell/shell";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { storeMoves, storeSituation } from "./situation";

type Tab = "backed" | "community" | "installed";

const TABS: { id: Tab; label: string }[] = [
  { id: "backed", label: "Backed by BrainOS" },
  { id: "community", label: "Community" },
  { id: "installed", label: "Installed" },
];

/** An app the user is deciding whether to install. */
interface Pending extends AppSource {
  manifest: AppManifest;
  backed: boolean;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const same = (a: AppSource, b: AppSource) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.sha === b.sha;

function Badge({ backed }: { backed: boolean }) {
  return (
    <span
      className={`flex-none rounded-full px-3 py-1 text-[0.85rem] font-semibold ${
        backed ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]" : "bg-panel-strong text-muted"
      }`}
    >
      {backed ? "Backed by BrainOS" : "Community · unreviewed"}
    </span>
  );
}

function Row({
  id,
  title,
  detail,
  aside,
  priority,
  onSelect,
}: {
  id: string;
  title: string;
  detail: string;
  aside?: ReactNode;
  priority?: number;
  onSelect: () => void;
}) {
  return (
    <Focusable
      id={id}
      priority={priority}
      onSelect={onSelect}
      className="fx-ring panel flex items-center gap-4 !rounded-[1.1rem] px-5 py-4"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[1.12rem] font-semibold text-text">{title}</span>
        <span className="block truncate text-[0.9rem] text-muted">{detail}</span>
      </span>
      {aside}
    </Focusable>
  );
}

export default function StoreApp() {
  const installed = useSyncExternalStore(apps.subscribe, apps.list);
  const [tab, setTab] = useState<Tab>("backed");
  const [backed, setBacked] = useState<BackedApp[] | null>(null);
  const [community, setCommunity] = useState<CommunityRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback((which: Tab, refresh = false) => {
    setError(null);
    const failed = (cause: unknown) => setError(reason(cause));
    // The official list also decides the badge on installed apps, so it is always loaded.
    if (which !== "community") void fetchBacked().then(setBacked, failed);
    else void searchCommunity(refresh).then(setCommunity, failed);
  }, []);

  useEffect(() => load(tab), [tab, load]);

  // Back leaves the confirm screen before leaving the app.
  useEffect(() => {
    if (!pending) return;
    return pushBackHandler(() => {
      setPending(null);
      return true;
    });
  }, [pending]);

  /** Fetches what would be installed and shows it; nothing is installed yet. */
  const review = async (input: string, pinnedSha?: string) => {
    const repo = parseRepo(input);
    if (!repo) {
      setError("That is not a GitHub repository. Use owner/name, or its github.com address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const sha = pinnedSha ?? (await resolveSha(repo));
      const manifest = await fetchManifest(repo, sha, apps.taken());
      setPending({ repo, sha, manifest, backed: Boolean(pinnedSha) });
    } catch (cause) {
      setError(reason(cause));
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const bundle = await fetchBundle(pending.repo, pending.sha, pending.manifest.entry);
      await apps.install({ manifest: pending.manifest, source: { repo: pending.repo, sha: pending.sha } }, bundle);
      notify("Installed", pending.manifest.name, "success");
      setPending(null);
      setDraft("");
      setTab("installed");
    } catch (cause) {
      setError(reason(cause));
    } finally {
      setBusy(false);
    }
  };

  /** The commit BrainOS backs for a repository, if it backs it at all. */
  const pinned = (repo: string) => backed?.find((app) => app.repo.toLowerCase() === repo.toLowerCase())?.sha;

  useSuggestedContext(
    "store.suggestions",
    "Worth opening",
    pending
      ? null
      : {
          text: storeSituation(
            tab,
            installed.map((app) => app.manifest),
          ),
          moves: storeMoves(
            installed.filter((app) => !app.error).map((app) => app.manifest),
            (id) => void openModule(id),
          ),
        },
  );

  const problem = error && (
    <div className="panel flex flex-none items-center gap-4 px-5 py-4 text-[1.02rem] text-[var(--sig-websocket)]">
      <span className="min-w-0 flex-1">{error}</span>
    </div>
  );

  if (pending) {
    const { manifest } = pending;
    return (
      <div className="flex h-full flex-col gap-[1.2rem]">
        <div className="panel flex flex-none items-center gap-5 px-7 py-6">
          {manifest.icon && <img src={iconSrc(manifest.icon)} alt="" className="size-[4rem] flex-none" />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[1.5rem] font-semibold text-text">{manifest.name}</div>
            <div className="truncate font-mono text-[0.95rem] text-muted">
              {pending.repo} @ {pending.sha.slice(0, 7)}
              {manifest.version ? `, version ${manifest.version}` : ""}
            </div>
            {manifest.description && <div className="mt-1 text-[1.02rem] text-text/75">{manifest.description}</div>}
          </div>
          <Badge backed={pending.backed} />
        </div>

        <div className="panel min-h-0 flex-1 px-7 py-5 text-[1.05rem]">
          <SectionTitle>Says it needs</SectionTitle>
          <div className="font-mono text-text/85">{manifest.permissions?.join(", ") || "Nothing declared"}</div>
          {!pending.backed && (
            <p className="mt-5 max-w-[46rem] text-[var(--sig-websocket)]">
              Nobody at BrainOS has reviewed this app. Once installed it runs with the same access to this computer as
              BrainOS itself, whatever it says it needs. Install it only if you trust {pending.repo.split("/")[0]}.
            </p>
          )}
        </div>

        {problem}

        <div className="flex flex-none gap-3">
          <FocusButton
            id="store.confirm.cancel"
            label="Cancel"
            size="lg"
            priority={1}
            onSelect={() => setPending(null)}
          />
          <FocusButton
            id="store.confirm.install"
            label={busy ? "Installing…" : pending.backed ? "Install" : "Install anyway"}
            icon={<Download />}
            size="lg"
            disabled={busy}
            onSelect={() => void install()}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-[1.2rem]">
      <div className="flex flex-none items-center gap-3">
        {TABS.map((item) => (
          <FocusButton
            key={item.id}
            id={`store.tab.${item.id}`}
            label={item.label}
            active={tab === item.id}
            onSelect={() => setTab(item.id)}
          />
        ))}
        <span className="flex-1" />
        {tab !== "installed" && (
          <FocusButton id="store.refresh" label="Refresh" icon={<RefreshCw />} onSelect={() => load(tab, true)} />
        )}
      </div>

      <TextTarget
        id="store.url"
        value={draft}
        onChange={setDraft}
        onSubmit={() => void review(draft)}
        placeholder={busy ? "Looking at the repository…" : "Install from GitHub: owner/name or its address"}
        mono
        className="!min-h-[4rem] flex-none !text-[1.1rem]"
      />

      {problem}

      <div className="scroll-y min-h-0 flex-1 p-2">
        {tab === "backed" &&
          (backed?.length ? (
            <div className="grid grid-cols-2 gap-3">
              {backed.map((app, index) => {
                const have = installed.some((item) => same(item.source, app));
                return (
                  <Row
                    key={app.repo}
                    id={`store.backed.${index}`}
                    priority={index === 0 ? 1 : 0}
                    title={app.name}
                    detail={app.description || app.repo}
                    aside={<span className="text-[0.9rem] text-faint">{have ? "Installed" : app.repo}</span>}
                    onSelect={() => (have ? void openModule(app.id) : void review(app.repo, app.sha))}
                  />
                );
              })}
            </div>
          ) : (
            <Empty>{backed ? "BrainOS does not back any apps yet." : "Loading…"}</Empty>
          ))}

        {tab === "community" &&
          (community?.length ? (
            <div className="grid grid-cols-2 gap-3">
              {community.map((repo, index) => (
                <Row
                  key={repo.repo}
                  id={`store.community.${index}`}
                  priority={index === 0 ? 1 : 0}
                  title={repo.repo}
                  detail={repo.description || "No description"}
                  aside={<span className="text-[0.9rem] text-faint">★ {repo.stars}</span>}
                  // BrainOS may back this repository too; then its reviewed commit is the one to install.
                  onSelect={() => void review(repo.repo, pinned(repo.repo))}
                />
              ))}
            </div>
          ) : (
            <Empty>
              {community ? "No repository on GitHub carries the topic brainos-app yet." : "Searching GitHub…"}
            </Empty>
          ))}

        {tab === "installed" &&
          (installed.length ? (
            <div className="flex flex-col gap-3">
              {installed.map((app, index) => (
                <div key={app.manifest.id} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <Row
                      id={`store.installed.${index}.open`}
                      priority={index === 0 ? 1 : 0}
                      title={app.manifest.name}
                      detail={
                        app.error
                          ? `Could not start: ${app.error}`
                          : `${app.source.repo} @ ${app.source.sha.slice(0, 7)}`
                      }
                      aside={<Badge backed={pinned(app.source.repo) === app.source.sha} />}
                      onSelect={() => !app.error && void openModule(app.manifest.id)}
                    />
                  </div>
                  <FocusButton
                    id={`store.installed.${index}.update`}
                    label="Update"
                    icon={<RefreshCw />}
                    onSelect={() => void review(app.source.repo, pinned(app.source.repo))}
                  />
                  <FocusButton
                    id={`store.installed.${index}.remove`}
                    label="Remove"
                    icon={<Trash2 />}
                    onSelect={() => {
                      void apps.remove(app.manifest.id);
                      notify("Removed", app.manifest.name, "info");
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <Empty>Nothing is installed yet.</Empty>
          ))}
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center text-[1.2rem] text-muted">{children}</div>;
}
```

- [ ] **Step 7: Swap the module in and delete Terminal**

In `src/modules/index.ts`: replace `import { terminalModule } from "./terminal";` with `import { storeModule } from "./store";` (keep the imports in alphabetical order, so it goes after `settings`), replace `terminalModule,` in the list with `storeModule,`, and replace the doc comment with:

```ts
/**
 * The apps that ship with BrainOS. Adding one means creating a folder with a
 * module definition and listing it here. Apps installed from the Store are
 * registered separately, by `core/apps`.
 */
```

Then:

```bash
git rm -r src/modules/terminal src/assets/logos/terminal.svg
```

- [ ] **Step 8: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: no type errors; all tests pass.

Run: `grep -rni terminal src --include=*.ts --include=*.tsx`
Expected: no output.

- [ ] **Step 9: Check it in the browser preview**

Run: `npm run dev`, open `http://localhost:1420`.

Expected:
- The home screen has a **Store** tile where Terminal was, and no Terminal tile.
- Store opens on **Backed by BrainOS**, showing "BrainOS does not back any apps yet." (the index repo does not exist until Task 6).
- **Community** shows "No repository on GitHub carries the topic brainos-app yet." or a list.
- **Installed** shows "Nothing is installed yet."
- Typing `not a repo` in the field and pressing Enter shows "That is not a GitHub repository…".
- Typing `facebook/react` shows "brainos.json in facebook/react was not found".
- Arrow keys reach every tab, the field and Refresh.
- No errors in the browser console.

- [ ] **Step 10: Commit**

```bash
git add -A src/modules src/assets/logos src/core/suggest/__tests__/situations.test.ts
git commit -m "Replace Terminal with a Store that installs apps from GitHub"
```

---

### Task 5: Documentation

**Files:**
- Create: `docs/apps.md`
- Modify: `README.md` (intro links near the top; the `src/core/*` table around line 118; "Known limits" around line 465)
- Modify: `docs/architecture.md` (around line 321)

- [ ] **Step 1: Write the author guide**

`docs/apps.md`:

````markdown
# Making an app for BrainOS

An app is a GitHub repository that BrainOS installs from the Store. It is a
module like the built-in ones: it gets a tile on the home screen and works
with the keyboard, a controller, gaze and SSVEP without doing anything
special, as long as it builds its screen from the controls BrainOS hands it.

## What goes in the repository

```
brainos.json      the manifest
dist/module.js    the app, built into one file and committed
```

`brainos.json`:

```json
{
  "sdk": 1,
  "id": "pomodoro",
  "name": "Pomodoro",
  "description": "A focus timer",
  "version": "1.0.0",
  "entry": "dist/module.js",
  "accent": "#f59e0b",
  "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\">…</svg>",
  "permissions": ["net:example.com"]
}
```

| Field | |
|---|---|
| `sdk` | Required. `1`. |
| `id` | Required. Lowercase letters, digits and dashes, starting with a letter. Must not be the id of a built-in app. |
| `name` | Required. Shown on the tile. |
| `entry` | Required. Path to the built `.js` file. |
| `description`, `version` | Shown in the Store. |
| `accent` | A `#rrggbb` colour for the tile. |
| `icon` | SVG markup. It is shown as an image, so scripts and external references in it do nothing. |
| `permissions` | What the app does that a user would want to know. Shown before installing. BrainOS does not enforce it. |

## The app itself

The file named by `entry` is an ES module whose default export takes the SDK
and returns the app's component:

```jsx
export default ({ React, FocusButton, notify }) => {
  function App() {
    const [count, setCount] = React.useState(0);
    return (
      <div className="flex h-full flex-col gap-4">
        <div className="panel px-7 py-5 text-[1.4rem]">Pressed {count} times</div>
        <FocusButton id="pomodoro.press" label="Press" onSelect={() => setCount(count + 1)} />
        <FocusButton id="pomodoro.say" label="Say hello" onSelect={() => notify("Hello", "from Pomodoro")} />
      </div>
    );
  }
  return { component: App };
};
```

Three rules:

- **Do not import React.** Use the one in the SDK, and define components
  inside the exported function so they can see it. An app that bundles its
  own React will not work with the shell's focus system.
- **Start every focus id with the app's id** (`pomodoro.press`), so it cannot
  clash with another app.
- **Everything selectable is a `FocusButton`, `TextTarget` or `Focusable`.**
  A plain `<button>` cannot be reached by gaze or a controller.

Build it into one file, with JSX compiled to `React.createElement`:

```bash
npx esbuild src/module.jsx --bundle --format=esm --outfile=dist/module.js
```

Commit `dist/module.js`. BrainOS installs what is in the repository; it does
not build anything.

## The SDK, version 1

| | |
|---|---|
| `React` | The shell's React. |
| `FocusButton`, `TextTarget`, `SectionTitle`, `Focusable` | The shell's controls. |
| `useSuggestedContext(id, label, situation)` | Offers suggested actions for what is on screen. |
| `pushBackHandler(handler)` | Handle Back inside the app before it closes. |
| `system` | The host: `openUrl`, `listDirectory`, `launchApp` and the rest of `SystemBridge`. |
| `notify(title, detail, tone)` | A notification. |
| `setStatus({ status, notifications })` | The line and unread count on the app's home tile. |

Nothing else inside BrainOS is promised to stay the same.

## Publishing

1. Push the repository to GitHub, public.
2. Add the topic `brainos-app` to it. It then appears in the Store's
   Community list.

Anyone can also install it by typing `owner/name` into the Store.

BrainOS installs one exact commit and keeps it. Pushing a new commit changes
nothing for people who already have the app until they choose Update.

## Backed by BrainOS

Apps listed in [Emidolo/brainos-apps](https://github.com/Emidolo/brainos-apps)
are shown first, with a badge, and install without the warning. Each is
pinned to the commit that was reviewed. To ask for an app to be backed, open
an issue there with the repository and the commit.
````

- [ ] **Step 2: Update the README and architecture doc**

In `README.md`:
- In the "More detail:" sentence near the top, add `[docs/apps.md](docs/apps.md) (making an app for the Store)` to the list of links.
- In the directory table, after the `src/core/modules` row add:

  ```markdown
  | `src/core/apps` | apps installed from the Store: fetching from GitHub, validation, loading into the registry |
  ```

  and change the `src/core/modules` row to read `` `BrainModule` type, the module registry, and the SDK handed to installed apps ``.
- In the `src-tauri/src` row, add `` `apps.rs` (installed apps on disk) `` to the list.
- Under "Known limits", replace `- Terminal runs on mock content.` with:

  ```markdown
  - Apps from the Store run with the same access as BrainOS. The permissions
    an app lists are shown, not enforced; only apps marked "Backed by BrainOS"
    have been reviewed. In the browser preview an installed app lasts until
    the page is reloaded.
  ```

In `docs/architecture.md`, in the sentence around line 321, replace `Terminal only commands its shell knows.` with `Store only apps that are already installed.`

- [ ] **Step 3: Check nothing still mentions Terminal as a module**

Run: `grep -n "Terminal" README.md docs/architecture.md`
Expected: no output. (`docs/opencode-integration.md` mentions a terminal front end of OpenCode; leave it.)

- [ ] **Step 4: Commit**

```bash
git add README.md docs/architecture.md docs/apps.md
git commit -m "Document the Store and how to make an app for it"
```

---

### Task 6: The official repository (maintainer; outside this repo)

This creates a public GitHub repository, so it is done by the maintainer, or
with their go-ahead. Nothing in Tasks 1 to 5 depends on it; without it the
Backed tab shows its empty state.

**Files (in a new repository `Emidolo/brainos-apps`):**
- Create: `index.json`
- Create: `README.md` (a copy of `docs/apps.md` from this repo)
- Create: `template/brainos.json`, `template/src/module.jsx`, `template/package.json`, `template/dist/module.js` (built)

- [ ] **Step 1: Write the files**

`index.json`:

```json
{ "apps": [] }
```

`template/brainos.json`:

```json
{
  "sdk": 1,
  "id": "hello",
  "name": "Hello",
  "description": "The smallest BrainOS app",
  "version": "1.0.0",
  "entry": "dist/module.js",
  "accent": "#6ee7a8",
  "permissions": []
}
```

`template/src/module.jsx`:

```jsx
export default ({ React, FocusButton, notify }) => {
  function App() {
    const [count, setCount] = React.useState(0);
    return (
      <div className="flex h-full flex-col gap-4">
        <div className="panel px-7 py-5 text-[1.4rem]">Pressed {count} times</div>
        <FocusButton id="hello.press" label="Press" priority={1} onSelect={() => setCount(count + 1)} />
        <FocusButton id="hello.say" label="Say hello" onSelect={() => notify("Hello", "from an installed app")} />
      </div>
    );
  }
  return { component: App };
};
```

`template/package.json`:

```json
{
  "private": true,
  "scripts": {
    "build": "esbuild src/module.jsx --bundle --format=esm --outfile=dist/module.js"
  },
  "devDependencies": { "esbuild": "^0.25.0" }
}
```

- [ ] **Step 2: Build the template and push**

```bash
cd template && npm install && npm run build
```

Commit everything including `template/dist/module.js`, and push to a public `Emidolo/brainos-apps`.

- [ ] **Step 3: Verify an install end to end**

The Store installs from a repository root, so copy `template/` into a
repository of its own (for example `Emidolo/brainos-hello`), push it, and add
the topic `brainos-app`. Then in BrainOS (`npm run app`):

- Store → type `Emidolo/brainos-hello` → the confirm screen shows "Hello", the short SHA, "Community · unreviewed" and the warning.
- **Install anyway** → a "Hello" tile appears on the home screen; opening it shows the counter and both buttons work with the keyboard.
- Quit and start BrainOS again → the Hello tile is still there.
- Store → Installed → **Remove** → the tile is gone.

- [ ] **Step 4: Back it**

Add the app to `index.json` with the SHA that was just verified:

```json
{
  "apps": [
    {
      "repo": "Emidolo/brainos-hello",
      "sha": "<the 40-character commit SHA shown on GitHub for that commit>",
      "id": "hello",
      "name": "Hello",
      "description": "The smallest BrainOS app"
    }
  ]
}
```

Push. In BrainOS, Store → Backed by BrainOS → Refresh: Hello is listed, installs without the warning, and shows "Backed by BrainOS" under Installed.
