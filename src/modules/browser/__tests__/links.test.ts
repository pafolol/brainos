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
