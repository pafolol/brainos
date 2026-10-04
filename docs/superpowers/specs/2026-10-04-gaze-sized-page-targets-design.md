# Gaze-sized targets in web pages

Date: 2026-10-04
Status: approved design, not yet built

## Problem

The browser module turns every pressable element in view (up to 80) into its
own focus target at its real size and position. With webcam gaze and dwell
this fails in two ways:

- **Dense small links (Wikipedia).** Inline links are one text line tall and
  packed together, smaller than webcam gaze can separate.
- **One thing, several links (YouTube).** A video is a thumbnail link, a
  title link and a channel link stacked together. The same destination
  competes with itself.

## Goal

Every target a page offers to gaze is either big enough to hit, or is reached
through a second step that is. Opening any link takes two dwells, the same as
today (select, then act).

Designed for webcam gaze with dwell. Keyboard, gamepad, mouse and SSVEP keep
working because the result is still ordinary focus targets and ordinary
context actions.

## The rule

One constant, `GAZE_SAFE = 64` (px, in `links.ts`). A target is *small* when
its shorter side is under `GAZE_SAFE`. The constant is the tuning knob:
webcam accuracy differs per person and per camera.

## Step 1: group

`groupLinks(links: PageLink[]): PageLink[]`

Links are merged into one when they have the same non-empty destination and
their rectangles are within `GROUP_GAP = 24` px of each other (edge to edge,
0 when overlapping). Destinations are compared exactly, fragment included: a
table of contents and a run of citations are many places on one page, not
one link.

The merged link has:

- `rect`: the union of its members' rectangles
- `text`: the longest member text
- `index`, `href`, `id`: those of the member with the largest area, which is
  the element that gets pressed

Buttons (empty `href`) are never merged. The same destination far apart
(a logo in the header and the footer) stays as separate links.

## Step 2: cluster

`clusterLinks(links: PageLink[]): { direct: PageLink[]; clusters: PageCluster[] }`

```ts
export interface PageCluster {
  /** `browser.cluster.` + a hash of the member ids. */
  id: string;
  /** Two or three links, in reading order. */
  links: PageLink[];
  rect: { left: number; top: number; width: number; height: number };
}
```

- Links that are not small go to `direct` untouched.
- Small links are neighbours when their rectangles are less than `GAZE_SAFE`
  apart. Neighbours are joined transitively.
- Each joined set is put in reading order (top, then left; tops within 8 px
  count as the same line) and cut into the fewest runs of at most
  `CLUSTER_SIZE = 3`, as even as possible (four links make two and two, not
  three and one).
- Each run becomes a cluster whose `rect` is the union of its members. A set
  of one goes to `direct`.

A small link with no small neighbour stays direct at its real size. The gaze
layer already snaps to the nearest target within its tolerance, so no padding
is added here.

`CLUSTER_SIZE` is 3 because the context surface has four slots: three links
and Cancel fit on one page with no MORE step.

## Step 3: pick

In `BrowserApp.tsx`:

- The overlay renders one `Focusable` per direct link (as now) and one per
  cluster, at the cluster's `rect`, selecting the cluster id as the entity.
- The existing `browser.link` context provider also answers for a cluster
  entity:
  - `label`: "Links here", `detail`: the number of links
  - one action per member: label is the link text cut to 28 characters,
    icon `open`, runs the existing `openLink`
  - a last action, Cancel
- A direct link keeps today's actions (Open link, Open outside, Cancel).

## Marking on the page

The page draws over BrainOS, so what is attended is shown inside the page,
on a layer of BrainOS's own: one fixed, click-through element with a box per
marked link, placed from `getBoundingClientRect` and moved again on scroll
and resize. The page's own elements are never styled. Each box is a dark
ring inside a bright one, so it shows on any page. Styles are set through
the style object and `element.animate`, which a strict content policy
allows.

| State | When | Drawn |
|---|---|---|
| look | focused by hand; or looked at or hovered while selecting is on | thin ring |
| dwell | the selection candidate | a ring closing in over `dwellMs` |
| selected | the context entity | solid ring |
| selected cluster | the entity is a cluster | each member in its slot colour, with its slot arrow |

With selecting off, the eyes and the pointer draw nothing.

`browser_link` takes a list and, for `mark`, how the boxes look:

- Rust: `browser_link(indexes: Vec<i64>, action, href, mark)`
  - `open` presses `indexes[0]`, guarded by `href` as now
  - `mark` replaces the boxes with one per index; an empty list removes them
  - `mark` is `{state, dwellMs, tags: [{color, arrow}]}`
- `System.browserLink(indexes, action, href?, mark?)` in
  `core/system/types.ts` and `core/system/index.ts`; colours and arrows come
  from `SLOT_COLORS` and `SLOT_ARROWS` in `core/stimulus/ssvep.ts`

The page-reading script (`LINKS_SCRIPT`) does not change.

## Data flow

```
browser_links (unchanged) -> parseLinks -> groupLinks -> clusterLinks
  -> direct   -> Focusable -> entity -> Open link / Open outside / Cancel
  -> clusters -> Focusable -> entity -> link 1 / link 2 / link 3 / Cancel
```

`groupLinks` and `clusterLinks` run in a `useMemo` over the parsed links, so
they run only when the page's answer changes (it is polled every 1200 ms and
compared as text first).

## Errors and edges

- Page content is untrusted data; `parseLinks` already drops what does not
  fit. The new functions take only its output.
- If the page changes between selecting a cluster and choosing a link, the
  entity id no longer matches any cluster and the provider answers `null`,
  as it does today for a vanished link. A press is still guarded by `href`.
- A cluster id is made from its members' ids, so it is stable across polls
  while the same links are in view, and changes when the page scrolls.

## Testing

`src/modules/browser/__tests__/links.test.ts` (vitest, node, no DOM):

- group: thumbnail + title with one destination become one link with the
  union rectangle and the longest text, pressing the larger element
- group: same destination far apart stays two links
- group: buttons are never merged; different fragments stay separate
- cluster: a big link is direct
- cluster: five small links on two lines become a cluster of three and a
  cluster of two, in reading order
- cluster: a lone small link is direct
- cluster: four small links become two and two
- cluster: ids are stable for the same members

Manual, in the running app with webcam gaze:

- YouTube home and a results page: one target per video
- A Wikipedia article: paragraph links reachable through a cluster, the
  three links outlined on the page, the chosen one opens

## Known limits

- Very dense text yields adjacent clusters that may themselves be close
  together. Raising `CLUSTER_SIZE` needs a wider picker than the four slots.
- Open outside is not offered from a cluster.
- Sites that give the thumbnail and the title different addresses for the
  same thing (tracking parameters) are not merged. Checked on YouTube in the
  manual pass; if they differ, only the query parameters that identify the
  page should be compared, as a follow-up.
- A link that wraps over two lines gets one box around both.

## Not doing

- Numbered hint labels: need a discrete input to say the number.
- Per-site adapters: one per site, forever.
- Zooming the page: reflows it and loses the place.
