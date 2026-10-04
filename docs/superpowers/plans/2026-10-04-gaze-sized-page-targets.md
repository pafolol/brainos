# Gaze-Sized Page Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make links inside web pages selectable with webcam gaze and dwell: one target per thing on YouTube, and a three-link picker for dense text on Wikipedia.

**Architecture:** Two pure functions in `links.ts` reshape the list the page already reports: `groupLinks` merges adjacent links to the same place, `clusterLinks` joins small close links into clusters of two or three. `BrowserApp.tsx` renders clusters as focus targets and offers their links through the existing four-slot context surface. The native `browser_link` command takes a list of indexes so a whole cluster can be outlined on the page.

**Tech Stack:** TypeScript, React, Vitest (node environment, no DOM), Tauri 2 (Rust).

**Spec:** `docs/superpowers/specs/2026-10-04-gaze-sized-page-targets-design.md`

## Global Constraints

- `GAZE_SAFE = 64`, `GROUP_GAP = 24`, `CLUSTER_SIZE = 3`, line tolerance 8 px. All live in `src/modules/browser/links.ts`.
- Cluster ids start with `browser.cluster.`; link ids keep `browser.link.`.
- The page-reading script `LINKS_SCRIPT` in `src-tauri/src/browser.rs` does not change.
- Page content is untrusted data. New functions take only the output of `parseLinks`.
- No new dependencies.
- Commit messages are plain sentences in the repo's style (see `git log`), with no assistant attribution of any kind.
- Work on the current branch, `review-fixes-testing`.

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/modules/browser/links.ts` | modify | Adds `groupLinks`, `clusterLinks`, `PageCluster`, `CLUSTER_PREFIX`, `GAZE_SAFE` |
| `src/modules/browser/__tests__/links.test.ts` | create | Unit tests for both functions |
| `src-tauri/src/browser.rs` | modify | `browser_link` takes `indexes: Vec<i64>` |
| `src/core/system/types.ts` | modify | `browserLink(indexes: number[], ...)` |
| `src/core/system/index.ts` | modify | Passes `indexes` to the command |
| `src/modules/browser/BrowserApp.tsx` | modify | Renders clusters, offers their links, outlines them |

---

### Task 1: Group links that lead to the same place

**Files:**
- Modify: `src/modules/browser/links.ts` (append after `parseLinks`)
- Create: `src/modules/browser/__tests__/links.test.ts`

**Interfaces:**
- Consumes: `PageLink`, `LINK_PREFIX` (already in `links.ts`)
- Produces: `groupLinks(links: PageLink[]): PageLink[]`, and the file-private helpers `gap`, `union`, `join` that Task 2 reuses

- [ ] **Step 1: Write the failing tests**

Create `src/modules/browser/__tests__/links.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { LINK_PREFIX, groupLinks, type PageLink } from "../links";

/** A link as `parseLinks` gives it. `box` is left, top, width, height. */
function link(index: number, text: string, href: string, box: [number, number, number, number]): PageLink {
  const [left, top, width, height] = box;
  return { id: `${LINK_PREFIX}${index}`, index, text, href, rect: { left, top, width, height } };
}

const VIDEO = "https://www.youtube.com/watch?v=abc";

describe("grouping links that lead to the same place", () => {
  it("makes one target of a thumbnail and its title", () => {
    const thumbnail = link(0, "12:04", VIDEO, [0, 0, 320, 180]);
    const title = link(1, "How to tie a bowline knot", VIDEO, [0, 188, 320, 40]);
    expect(groupLinks([thumbnail, title])).toEqual([
      {
        id: thumbnail.id,
        index: 0,
        href: VIDEO,
        text: "How to tie a bowline knot",
        rect: { left: 0, top: 0, width: 320, height: 228 },
      },
    ]);
  });

  it("leaves the same place alone when it is linked far apart", () => {
    const header = link(0, "Home", "https://example.com/", [0, 0, 100, 40]);
    const footer = link(1, "Home", "https://example.com/", [0, 900, 100, 40]);
    expect(groupLinks([header, footer])).toEqual([header, footer]);
  });

  it("never merges buttons", () => {
    const like = link(0, "Like", "", [0, 0, 80, 40]);
    const share = link(1, "Share", "", [88, 0, 80, 40]);
    expect(groupLinks([like, share])).toEqual([like, share]);
  });

  it("keeps different places on one page apart", () => {
    const history = link(0, "History", "https://en.wikipedia.org/wiki/Knot#History", [0, 0, 120, 20]);
    const types = link(1, "Types", "https://en.wikipedia.org/wiki/Knot#Types", [0, 24, 120, 20]);
    expect(groupLinks([history, types])).toEqual([history, types]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/modules/browser/__tests__/links.test.ts`
Expected: FAIL, `groupLinks` is not exported from `../links`.

- [ ] **Step 3: Implement**

Append to `src/modules/browser/links.ts`:

```ts
type Box = PageLink["rect"];

/** Links to one place this close together (px) are one thing: a thumbnail and its title. */
const GROUP_GAP = 24;

/** Edge-to-edge distance between two boxes; 0 when they touch or overlap. */
function gap(a: Box, b: Box): number {
  const dx = Math.max(0, a.left - (b.left + b.width), b.left - (a.left + a.width));
  const dy = Math.max(0, a.top - (b.top + b.height), b.top - (a.top + a.height));
  return Math.hypot(dx, dy);
}

/** The smallest box holding all of `boxes`. */
function union(boxes: Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  return { left, top, width: right - left, height: bottom - top };
}

/** Sorts `items` into sets joined, directly or through others, by `joined`. Sets keep the order of their first member. */
function join<T>(items: T[], joined: (a: T, b: T) => boolean): T[][] {
  let sets: T[][] = [];
  for (const item of items) {
    const mine = sets.filter((set) => set.some((other) => joined(item, other)));
    if (!mine.length) {
      sets.push([item]);
      continue;
    }
    const rest = mine.slice(1);
    mine[0].push(...rest.flat(), item);
    sets = sets.filter((set) => !rest.includes(set));
  }
  return sets;
}

const area = (box: Box) => box.width * box.height;

/**
 * Makes one link of links that lead to the same place and sit together (a
 * video's thumbnail and its title). The largest is the one pressed. The
 * address is compared whole: a table of contents is many places on one page.
 */
export function groupLinks(links: PageLink[]): PageLink[] {
  return join(links, (a, b) => a.href !== "" && a.href === b.href && gap(a.rect, b.rect) <= GROUP_GAP).map((set) => {
    if (set.length === 1) return set[0];
    const pressed = set.reduce((best, link) => (area(link.rect) > area(best.rect) ? link : best));
    const text = set.reduce((best, link) => (link.text.length > best.length ? link.text : best), "");
    return { ...pressed, text, rect: union(set.map((link) => link.rect)) };
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/modules/browser/__tests__/links.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add src/modules/browser/links.ts src/modules/browser/__tests__/links.test.ts
git commit -m "Browser: treat a thumbnail and its title as one link"
```

---

### Task 2: Cluster small links that sit too close for the eyes

**Files:**
- Modify: `src/modules/browser/links.ts` (append after `groupLinks`)
- Modify: `src/modules/browser/__tests__/links.test.ts`

**Interfaces:**
- Consumes: `gap`, `union`, `join`, `hash` (file-private in `links.ts`), `PageLink`
- Produces:
  - `export const GAZE_SAFE = 64`
  - `export const CLUSTER_PREFIX = "browser.cluster."`
  - `export interface PageCluster { id: string; links: PageLink[]; rect: { left: number; top: number; width: number; height: number } }`
  - `clusterLinks(links: PageLink[]): { direct: PageLink[]; clusters: PageCluster[] }`

- [ ] **Step 1: Write the failing tests**

In `src/modules/browser/__tests__/links.test.ts`, change the import line to:

```ts
import { CLUSTER_PREFIX, LINK_PREFIX, clusterLinks, groupLinks, type PageLink } from "../links";
```

and append:

```ts
describe("clustering links too small and close to look at", () => {
  // Inline links in running text: 60 by 18, 30 apart, lines 22 apart.
  const a = link(0, "knot", "https://w/knot", [0, 100, 60, 18]);
  const b = link(1, "rope", "https://w/rope", [90, 100, 60, 18]);
  const c = link(2, "sailing", "https://w/sailing", [180, 100, 60, 18]);
  const d = link(3, "climbing", "https://w/climbing", [0, 122, 60, 18]);
  const e = link(4, "rescue", "https://w/rescue", [90, 122, 60, 18]);

  it("offers a big link directly", () => {
    const card = link(0, "How to tie a bowline knot", "https://y/v", [0, 0, 320, 228]);
    expect(clusterLinks([card])).toEqual({ direct: [card], clusters: [] });
  });

  it("offers a small link with nothing near it directly", () => {
    const far = link(1, "edit", "https://w/edit", [600, 100, 40, 18]);
    expect(clusterLinks([a, far])).toEqual({ direct: [a, far], clusters: [] });
  });

  it("makes clusters of three and two from five, in reading order", () => {
    const { direct, clusters } = clusterLinks([e, c, a, d, b]);
    expect(direct).toEqual([]);
    expect(clusters.map((cluster) => cluster.links)).toEqual([[a, b, c], [d, e]]);
    expect(clusters[0].rect).toEqual({ left: 0, top: 100, width: 240, height: 18 });
    expect(clusters[1].rect).toEqual({ left: 0, top: 122, width: 150, height: 18 });
  });

  it("makes two and two from four, never three and one", () => {
    const { direct, clusters } = clusterLinks([a, b, c, d]);
    expect(direct).toEqual([]);
    expect(clusters.map((cluster) => cluster.links)).toEqual([[a, b], [c, d]]);
  });

  it("names a cluster after its links, whatever order they came in", () => {
    const [first] = clusterLinks([a, b]).clusters;
    const [again] = clusterLinks([b, a]).clusters;
    expect(first.id.startsWith(CLUSTER_PREFIX)).toBe(true);
    expect(again.id).toBe(first.id);
    expect(clusterLinks([a, d]).clusters[0].id).not.toBe(first.id);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/modules/browser/__tests__/links.test.ts`
Expected: FAIL, `clusterLinks` is not exported from `../links`.

- [ ] **Step 3: Implement**

Append to `src/modules/browser/links.ts`:

```ts
/**
 * The shortest side (px) the eyes can reliably rest on with a webcam.
 * Accuracy differs per person and camera: this is the number to tune.
 */
export const GAZE_SAFE = 64;

/** How many links a cluster holds: the action surface has four slots, and one is Cancel. */
const CLUSTER_SIZE = 3;

/** Tops this close (px) are the same line of text. */
const LINE = 8;

export const CLUSTER_PREFIX = "browser.cluster.";

/** Links too small and close to look at one by one, offered together. */
export interface PageCluster {
  /** Focus-target id. Made from its links, so it survives the page being read again. */
  id: string;
  /** Two or three links, in reading order. */
  links: PageLink[];
  /** The area they cover, in the page's pixels. */
  rect: Box;
}

const small = (box: Box) => Math.min(box.width, box.height) < GAZE_SAFE;

const reading = (a: PageLink, b: PageLink) =>
  Math.abs(a.rect.top - b.rect.top) <= LINE ? a.rect.left - b.rect.left : a.rect.top - b.rect.top;

/**
 * Splits links into those big enough to look at (`direct`) and clusters of
 * small ones that sit closer together than the eyes can tell apart. A small
 * link with nothing near it stays direct: the gaze layer already takes the
 * nearest target within its tolerance.
 */
export function clusterLinks(links: PageLink[]): { direct: PageLink[]; clusters: PageCluster[] } {
  const direct = links.filter((link) => !small(link.rect));
  const clusters: PageCluster[] = [];
  const sets = join(links.filter((link) => small(link.rect)), (a, b) => gap(a.rect, b.rect) < GAZE_SAFE);
  for (const set of sets) {
    if (set.length === 1) {
      direct.push(set[0]);
      continue;
    }
    set.sort(reading);
    // The fewest runs that fit, as even as possible: four is two and two, not three and one.
    const runs = Math.ceil(set.length / CLUSTER_SIZE);
    for (let run = 0; run < runs; run++) {
      const members = set.slice(Math.round((run * set.length) / runs), Math.round(((run + 1) * set.length) / runs));
      clusters.push({
        id: CLUSTER_PREFIX + hash(members.map((link) => link.id).join("|")),
        links: members,
        rect: union(members.map((link) => link.rect)),
      });
    }
  }
  return { direct, clusters };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/modules/browser/__tests__/links.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add src/modules/browser/links.ts src/modules/browser/__tests__/links.test.ts
git commit -m "Browser: cluster links too small and close to look at"
```

---

### Task 3: Let the page outline several links at once

**Files:**
- Modify: `src-tauri/src/browser.rs` (the `browser_link` command, around line 196)
- Modify: `src/core/system/types.ts:165-169`
- Modify: `src/core/system/index.ts:101-103`
- Modify: `src/modules/browser/BrowserApp.tsx` (the two existing `system.browserLink` calls, around lines 230 and 262)

**Interfaces:**
- Consumes: nothing from earlier tasks
- Produces: `system.browserLink(indexes: number[], action: "open" | "mark", href?: string): Promise<void>`. `open` presses `indexes[0]`. `mark` outlines every index; an empty list removes the outline.

Behaviour is unchanged in this task: the two callers pass a one-element list.

- [ ] **Step 1: Change the native command**

In `src-tauri/src/browser.rs`, replace the doc comment and body of `browser_link` down to the end of the `match` with:

```rust
/// Presses (`open`) the first of `indexes`, or outlines (`mark`) all of
/// them, counted in the last list `browser_links` gave. `href` guards
/// against the page having changed in between: a link that is no longer the
/// one that was chosen is left alone. `mark` with no indexes removes the
/// outline.
#[tauri::command(async)]
pub fn browser_link(app: AppHandle, indexes: Vec<i64>, action: String, href: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(LABEL) else { return Ok(()) };
    let href = serde_json::to_string(&href).map_err(|e| e.to_string())?;
    let list = serde_json::to_string(&indexes).map_err(|e| e.to_string())?;
    let script = match action.as_str() {
        "open" => format!(
            "(() => {{ const e = (window.__brainosLinks || [])[{list}[0]]; \
             if (e && (!{href} || e.href === {href})) e.click(); }})()"
        ),
        "mark" => format!(
            "(() => {{ for (const was of [].concat(window.__brainosMarked || [])) \
             {{ was.style.outline = was.__brainosOutline || ''; was.style.outlineOffset = ''; }} \
             const all = window.__brainosLinks || []; \
             const now = {list}.map((i) => all[i]).filter(Boolean); window.__brainosMarked = now; \
             for (const e of now) {{ e.__brainosOutline = e.style.outline; \
             e.style.outline = '3px solid #5ce6d0'; e.style.outlineOffset = '2px'; }} }})()"
        ),
        other => return Err(format!("\"{other}\" is not something a link can do")),
    };
    webview.eval(script).map_err(|e| e.to_string())
}
```

`[].concat(...)` accepts both the old single element and the new list, so a page that was marked before the app reloaded is still cleaned up.

- [ ] **Step 2: Change the TypeScript bridge**

In `src/core/system/types.ts`, replace the `browserLink` doc comment and signature with:

```ts
  /**
   * Presses the first of `indexes`, or outlines all of them, counted in the
   * last list. `href` must still match for a press, so a page that changed
   * meanwhile is left alone. Marking nothing removes the outline.
   */
  browserLink(indexes: number[], action: "open" | "mark", href?: string): Promise<void>;
```

In `src/core/system/index.ts`, replace the native implementation with:

```ts
  browserLink: async (indexes, action, href) => {
    await succeeded("browser_link", { indexes, action, href: href ?? "" });
  },
```

The stub further down (`browserLink: async () => undefined`) stays as it is.

- [ ] **Step 3: Update the two callers**

In `src/modules/browser/BrowserApp.tsx`, in `openLink`:

```ts
    void system.browserLink([link.index], "open", link.href);
```

and in the marking effect:

```ts
    if (pageUrl) void system.browserLink(marked < 0 ? [] : [marked], "mark");
```

- [ ] **Step 4: Verify both sides build**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

Run: `cd src-tauri && cargo check`
Expected: `Finished`, with only the existing `block v0.1.6` future-incompatibility warning.

Run: `npx vitest run`
Expected: all test files pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/browser.rs src/core/system/types.ts src/core/system/index.ts src/modules/browser/BrowserApp.tsx
git commit -m "Browser: let the page outline several links at once"
```

---

### Task 4: Offer clusters in the page and pick from them

**Files:**
- Modify: `src/modules/browser/BrowserApp.tsx` (imports at lines 2 and 15; link state and provider around lines 201-262; overlay around lines 393-408)

**Interfaces:**
- Consumes:
  - `groupLinks(links: PageLink[]): PageLink[]` (Task 1)
  - `clusterLinks(links: PageLink[]): { direct: PageLink[]; clusters: PageCluster[] }`, `CLUSTER_PREFIX`, `PageCluster` (Task 2)
  - `system.browserLink(indexes: number[], action: "open" | "mark", href?: string)` (Task 3)
- Produces: the finished feature. Nothing later depends on it.

There is no DOM test environment in this repo (`vitest.config.ts` runs in node), so this task is verified by typecheck and by hand in the running app.

- [ ] **Step 1: Import what is needed**

Line 2 becomes:

```ts
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
```

Line 15 becomes:

```ts
import { CLUSTER_PREFIX, LINK_PREFIX, clusterLinks, groupLinks, parseAddress, parseLinks, type PageLink } from "./links";
```

- [ ] **Step 2: Shape the links**

Directly after the `useEffect` that polls `system.browserLinks()` (it ends with `}, [pageUrl]);`), add:

```ts
  // What the eyes are offered: one target per thing, and small links that
  // sit too close together as clusters to pick from.
  const { direct, clusters } = useMemo(() => clusterLinks(groupLinks(links)), [links]);
```

- [ ] **Step 3: Answer for a cluster in the context provider**

Replace the whole `useContextProvider("browser.link", ...)` call with:

```ts
  useContextProvider(
    "browser.link",
    ({ entityId }) => {
      const cluster = clusters.find((item) => item.id === entityId);
      if (cluster) {
        return {
          id: "browser.cluster.selected",
          label: "Links here",
          detail: `${cluster.links.length} links`,
          actions: [
            ...cluster.links.map((link, at) => ({
              id: `open-${at}`,
              label: link.text.slice(0, 28),
              icon: "open",
              execute: () => openLink(link),
            })),
            { id: "cancel", label: "Cancel", icon: "x", execute: () => contextEngine.setEntity(null) },
          ],
        };
      }
      const link = direct.find((item) => item.id === entityId);
      if (!link) return null;
      return {
        id: "browser.link.selected",
        label: link.text,
        detail: link.href ? link.href.replace(/^https?:\/\//, "") : "On this page",
        actions: [
          { id: "open", label: link.href ? "Open link" : "Press", icon: "open", execute: () => openLink(link) },
          ...(link.href
            ? [{ id: "outside", label: "Open outside", icon: "preview", execute: () => void system.openUrl(link.href) }]
            : []),
          { id: "cancel", label: "Cancel", icon: "x", execute: () => contextEngine.setEntity(null) },
        ],
      };
    },
    [direct, clusters],
    10,
  );
```

- [ ] **Step 4: Outline a cluster's links on the page**

Replace the block from `const attended = ...` through the marking `useEffect` with:

```ts
  const onPage = (id?: string | null) => !!id && (id.startsWith(LINK_PREFIX) || id.startsWith(CLUSTER_PREFIX));
  const attended = useFocusStore((s) => [s.focusedId, s.gazeTargetId, s.hoveredId].find(onPage));
  const markedId = [entityId, candidate, attended].find(onPage) ?? null;
  // As text, so the page is only told when the set really changes.
  const marked = (clusters.find((cluster) => cluster.id === markedId)?.links ?? direct.filter((link) => link.id === markedId))
    .map((link) => link.index)
    .join(",");
  useEffect(() => {
    if (pageUrl) void system.browserLink(marked ? marked.split(",").map(Number) : [], "mark");
  }, [marked, pageUrl]);
```

Leave the comment above it (`// The page draws over BrainOS, ...`) and the `entityId` and `candidate` lines as they are.

- [ ] **Step 5: Render clusters as targets**

In the overlay, replace `links.map((link) => (` and its `Focusable` with:

```tsx
            [...direct, ...clusters].map((target) => (
              <Focusable
                key={target.id}
                id={target.id}
                actions={["select-entity"]}
                active={entityId === target.id}
                onSelect={() => contextEngine.setEntity(target.id)}
                style={{
                  position: "absolute",
                  left: target.rect.left,
                  top: target.rect.top,
                  width: target.rect.width,
                  height: target.rect.height,
                }}
              />
            ))}
```

- [ ] **Step 6: Typecheck and run the tests**

Run: `npx tsc --noEmit`
Expected: no output, exit 0. If `links` is now reported unused, it is not: it feeds the `useMemo`.

Run: `npx vitest run`
Expected: all test files pass.

- [ ] **Step 7: Check by hand in the running app**

Run: `npm run app` (if it is already running, the frontend hot-reloads; the Rust change from Task 3 needs the restart `tauri dev` does on its own).

With the mouse first, since hover drives the same outline as gaze:

1. Open `https://en.wikipedia.org/wiki/Knot`. Hover a paragraph with several links.
   Expected: two or three links are outlined together.
2. Click there.
   Expected: the action row shows each link's text and Cancel.
3. Choose one.
   Expected: that article opens.
4. Open `https://www.youtube.com`. Hover a video.
   Expected: one outline for the video, and selecting it offers Open link.
   If the thumbnail and the title are still separate targets, their addresses differ. Record the two addresses and stop: that is the follow-up named under Known limits in the spec, not part of this plan.

Then with webcam eye tracking on, repeat steps 1 to 3 by dwelling.
Expected: a cluster can be held with the eyes long enough to select.

If clusters are hard to hold, raise `GAZE_SAFE` in `links.ts` (try 80) and repeat. If too much of the page turns into clusters, lower it (try 48).

- [ ] **Step 8: Commit**

```bash
git add src/modules/browser/BrowserApp.tsx src/modules/browser/links.ts
git commit -m "Browser: pick from a cluster of links with the eyes"
```
