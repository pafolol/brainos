# App Store: design

Date: 2026-10-04. Status: approved in conversation, awaiting spec review.

## Goal

Replace the Terminal module with a **Store** where people install BrainOS apps
that others have made. It works like installable skills: an app lives in its
author's GitHub repo, anyone can install it from there, and some apps are
**backed by BrainOS**, meaning a maintainer reviewed a specific commit.

"Uploading" an app means pushing it to your own GitHub repo. BrainOS hosts
nothing and stores no GitHub credentials.

## The two tiers

| Tier | Where it comes from | Shown as |
|---|---|---|
| Backed by BrainOS | `index.json` in `Emidolo/brainos-apps`, each entry pinned to a reviewed commit SHA | "Backed by BrainOS" badge |
| Community | Any public GitHub repo with a `brainos.json`; found by the topic `brainos-app` or pasted as a URL | "Community · unreviewed" badge |

An installed app counts as backed only while its installed commit SHA equals
the SHA the index pins for that repo.

## What an app is

A GitHub repo containing:

- `brainos.json`, the manifest, at the root.
- One prebuilt, self-contained ES module (the bundle), committed to the repo.

Manifest:

```json
{
  "sdk": 1,
  "id": "pomodoro",
  "name": "Pomodoro",
  "description": "A focus timer",
  "version": "1.0.0",
  "entry": "dist/module.js",
  "accent": "#f59e0b",
  "icon": "<svg …>…</svg>",
  "permissions": ["process:run"]
}
```

`sdk`, `id`, `name`, `entry` are required. `permissions` is shown to the user
on the confirm screen; it is not enforced (see Security).

The bundle's default export is a factory. The host calls it with the SDK and
gets back the parts of a `BrainModule` the manifest does not already give:

```ts
export default (sdk) => ({ component: App, commands: ["TEXT"] });
```

React and the BrainOS UI kit come from `sdk`, never bundled, so an app shares
the host's React instance, focus system and styling.

### The SDK (version 1)

One new file, `src/core/modules/sdk.ts`, exporting a single object:

- `React`
- `FocusButton`, `TextTarget`, `SectionTitle`, `Focusable`
- `useSuggestedContext`
- `pushBackHandler`
- `system` (the `SystemBridge`)
- `notify`
- `setStatus(status)` bound to the app's own id

This object is the entire plugin API. Anything not on it is private. The host
refuses a manifest whose `sdk` is not `1`.

## Architecture

```
Store UI ──► appSource.ts ──► GitHub (index.json, topic search, raw files)
   │              │
   │              ▼ manifest + bundle text, validated
   │         installed.ts ──► system.apps* ──► apps.rs ──► <app-data>/apps/<id>/
   │              │
   └──────────────┴──► import(blob) ──► factory(sdk) ──► moduleRegistry.register
```

### `src/core/apps/appSource.ts`: fetching and validation (pure TypeScript)

Network access uses `fetch` from the webview, which GitHub allows for both
`raw.githubusercontent.com` and `api.github.com`. Keeping it here gives one
code path for the desktop app and the browser preview, and makes validation
unit-testable.

- `parseRepo(input)`: accepts `owner/repo` or `https://github.com/owner/repo[...]`;
  rejects everything else.
- `resolveSha(repo, ref?)`: `GET api.github.com/repos/{repo}/commits/{ref ?? "HEAD"}`
  with `Accept: application/vnd.github.sha`.
- `fetchManifest(repo, sha)` and `fetchBundle(repo, sha, entry)` from
  `raw.githubusercontent.com/{repo}/{sha}/…`. Always by SHA, never by branch.
- `validateManifest(json, takenIds)`:
  - `sdk === 1`
  - `id` matches `^[a-z][a-z0-9-]*$` (the registry's rule)
  - `id` is not a built-in module id, and not installed from a different repo
  - `entry` is a relative path with no `..` segment and ends in `.js`
  - `name` non-empty; string fields length-capped
- Bundle size cap: 5 MB.
- `fetchBacked()`: the index, `{ apps: [{ repo, sha, id, name, description }] }`.
- `searchCommunity()`: `GET api.github.com/search/repositories?q=topic:brainos-app&sort=stars`.
  Unauthenticated search allows about 10 requests a minute, so the result is
  cached for the session and refreshed only on request.

### `src/core/apps/installed.ts`: install, remove, load

- `install(repo, sha)`: fetch, validate, persist through the bridge, then load.
  Installing a repo that is already installed replaces it (this is how updates
  work in v1).
- `remove(id)`: unregister, delete from disk.
- `loadInstalled()`: called once at boot after `registerBuiltinModules()`.
  For each stored app: import the bundle from a blob URL, call the factory,
  merge with the manifest, `moduleRegistry.register`.
- An app that fails to import or whose factory throws is skipped with a
  notification naming it. It never blocks boot or other apps.
- Installed apps sort after built-ins (`order` 500+).

### `src-tauri/src/apps.rs`: persistence only

Four commands, storing under `<app-data>/apps/<id>/` (`app.json` holding
`{ manifest, source: { repo, sha } }`, and `module.js`):

- `apps_save(entry, bundle)`
- `apps_list() -> [{ manifest, source }]`
- `apps_read(id) -> bundle text`
- `apps_remove(id)`

Rust re-checks the `id` pattern before touching the disk, so no command can
write or delete outside the apps directory.

`SystemBridge` gains the four matching methods. In the browser preview they
are backed by an in-memory map, so installs work for the session and vanish
on reload.

### `src/modules/store/`: the module

`index.tsx`, `StoreApp.tsx`, `situation.ts`, following the sibling modules.
Takes Terminal's place (`order: 50`, category `create`).

Three tabs and one field:

- **Backed by BrainOS**: entries from the index. Install / Open.
- **Community**: topic search results (repo name, description, owner, stars).
  Selecting one fetches its manifest and goes to the confirm screen.
- **Installed**: Open / Remove / Update (reinstall at the newest SHA), with
  the tier badge.
- **Install from URL**: a `TextTarget` (paste already works) leading to the
  confirm screen.

Confirm screen, for every community install: name, `owner/repo`, short SHA,
declared permissions, and one plain sentence: this app is unreviewed and runs
with the same access as BrainOS itself. Backed installs skip the warning but
still show permissions.

`situation.ts` describes the visible list to the suggestion engine with one
move, `open` an installed app. Installing is never a suggested move: it must
be an explicit choice.

All controls are `FocusButton`/`Focusable`, so the Store works with gaze,
SSVEP and controller like every other module.

### Removing Terminal

Delete `src/modules/terminal/`, `src/assets/logos/terminal.svg`, the Terminal
import and case in `src/core/suggest/__tests__/situations.test.ts`, the entry
in `src/modules/index.ts`, and the mentions in `README.md` and
`docs/architecture.md`.

## Security

Installed apps are native modules. They run in the shell's webview with full
access to the system bridge: launching programs, starting services, local
ports. They cannot be sandboxed, so:

- The trust decision is the user's, made on the confirm screen, and the
  screen says so plainly.
- Everything is fetched and stored by commit SHA. What was confirmed is what
  runs; a repo cannot change an installed app after the fact.
- Backed apps are pinned in the index to the commit that was reviewed.
- Manifest icons from repos are untrusted SVG. They are always rendered as
  `<img src="data:image/svg+xml,…">`, never inlined, so an icon cannot run
  script in the Store before the user has agreed to anything.
- No automatic updates.

## Error handling

- Offline or GitHub unreachable: the Backed and Community tabs show the error
  and a Retry; Installed keeps working from disk.
- Search rate limit (HTTP 403/429): "GitHub is rate-limiting searches, try
  again in a minute"; Install from URL still works.
- Invalid manifest: the confirm screen is replaced by the specific reason.
- Load failure at boot: notification, app skipped, still listed in Installed
  so it can be removed.

## Testing

- `src/core/apps/__tests__/appSource.test.ts`: `parseRepo` accept/reject
  table; `validateManifest` for each rule, including the built-in id
  collision and `..` in `entry`.
- `src/core/apps/__tests__/installed.test.ts`: a fixture bundle goes through
  the real loader with the in-memory bridge and appears in the registry; a
  throwing bundle is skipped without affecting a good one.
- `src-tauri/src/apps.rs`: a unit test that a bad `id` is refused.
- `situations.test.ts`: Store case replaces the Terminal case.

## Outside this repository

`Emidolo/brainos-apps` (new, public): `index.json`, a README for authors, and
`template/`, a minimal app. Components are defined inside the factory and
JSX compiles to `React.createElement` against the SDK's React, so the build
is a single esbuild command with no aliasing. Creating it is a manual step for the maintainer; until it exists the
Backed tab shows its empty state. `docs/apps.md` in this repo documents the
manifest and SDK for authors.

## Not in v1

Automatic updates, search and ratings, enforcing `permissions`, in-app
GitHub sign-in, private repos, apps with more than one file.
