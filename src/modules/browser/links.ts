/** Something on a page that can be pressed: a link, a button. */
export interface PageLink {
  /** Focus-target id. Made from what the link is, so it survives the page being read again. */
  id: string;
  /** Its place in the page's own list, which is how the page is told which one. */
  index: number;
  text: string;
  /** Where it leads; empty for a button. */
  href: string;
  /** Position inside the page, in the page's pixels. */
  rect: { left: number; top: number; width: number; height: number };
}

export const LINK_PREFIX = "browser.link.";

/** A short, stable stand-in for a string. */
function hash(text: string): string {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = ((value * 33) ^ text.charCodeAt(i)) >>> 0;
  return value.toString(36);
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Where the page says it is, when that is a web address. */
export function parseAddress(json: string): string | null {
  const url = (read(json) as { url?: unknown } | null)?.url;
  return typeof url === "string" && /^https?:\/\//.test(url) ? url : null;
}

function read(json: string): unknown {
  try {
    const answer: unknown = JSON.parse(json);
    // Some engines hand back the answer as JSON inside a JSON string.
    return typeof answer === "string" ? JSON.parse(answer) : answer;
  } catch {
    return null;
  }
}

/**
 * Reads the page's account of what can be pressed: `{links}`, or the bare
 * list. It comes from a web page, so nothing about its shape is taken on
 * trust; what does not fit is dropped.
 */
export function parseLinks(json: string): PageLink[] {
  const answer = read(json);
  const list = Array.isArray(answer) ? answer : (answer as { links?: unknown } | null)?.links;
  if (!Array.isArray(list)) return [];
  const seen = new Map<string, number>();
  const links: PageLink[] = [];
  list.forEach((item: unknown, index) => {
    const link = item as { text?: unknown; href?: unknown; x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    if (!link || typeof link.text !== "string" || !link.text.trim()) return;
    if (!finite(link.x) || !finite(link.y) || !finite(link.width) || !finite(link.height)) return;
    const href = typeof link.href === "string" ? link.href : "";
    // The same link twice on a page (a logo, a repeated "Read more") gets a count.
    const key = hash(`${href}|${link.text}`);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    links.push({
      id: `${LINK_PREFIX}${key}${nth ? `.${nth}` : ""}`,
      index,
      text: link.text.trim().slice(0, 80),
      href,
      rect: { left: link.x, top: link.y, width: link.width, height: link.height },
    });
  });
  return links;
}
