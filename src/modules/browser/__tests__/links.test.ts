import { describe, expect, it } from "vitest";
import { CLUSTER_PREFIX, LINK_PREFIX, clusterLinks, groupLinks, type PageLink } from "../links";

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

  it("reads a line left to right even when its links sit at slightly different heights", () => {
    // Tops 100, 106 and 112: each within 8 of the next, the first and last 12 apart.
    const left = link(0, "knot", "https://w/knot", [0, 112, 60, 18]);
    const middle = link(1, "rope", "https://w/rope", [90, 106, 60, 18]);
    const right = link(2, "sailing", "https://w/sailing", [180, 100, 60, 18]);
    const below = link(3, "climbing", "https://w/climbing", [0, 134, 60, 18]);
    for (const order of [[left, middle, right, below], [below, right, middle, left], [middle, below, left, right]]) {
      expect(clusterLinks(order).clusters.map((cluster) => cluster.links)).toEqual([[middle, right], [left, below]]);
    }
  });
});
