export interface SearchResult {
  title: string;
  /** The opening of the page, or failing that a one-line description. */
  snippet: string;
  url: string;
  /** A small picture from the page, when it has one. */
  thumbnail: string | null;
}

export function searchUrl(query: string): string {
  return `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(query.trim())}`;
}

interface Page {
  title?: unknown;
  /** Rank among the results; the answer itself is keyed by page id. */
  index?: number;
  extract?: string;
  description?: string;
  thumbnail?: { source?: string };
}

const text = (value: unknown): string => (Array.isArray(value) ? value.join(", ") : typeof value === "string" ? value : "");

/** Reads a Wikimedia site's answer to a search; anything unexpected is no results. */
export function parseResults(answer: unknown, host = "en.wikipedia.org"): SearchResult[] {
  const pages = (answer as { query?: { pages?: Record<string, Page> } } | null)?.query?.pages;
  if (!pages || typeof pages !== "object") return [];
  return Object.values(pages)
    .filter((page): page is Page & { title: string } => typeof page?.title === "string")
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((page) => ({
      title: page.title,
      snippet: (page.extract || page.description || "").trim(),
      url: `https://${host}/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      thumbnail: page.thumbnail?.source ?? null,
    }));
}

/** Books, from Open Library's catalogue. */
export function parseBooks(answer: unknown): SearchResult[] {
  const docs = (answer as { docs?: unknown } | null)?.docs;
  if (!Array.isArray(docs)) return [];
  return docs
    .filter((doc) => typeof doc?.key === "string" && typeof doc.title === "string")
    .map((doc) => ({
      title: doc.title,
      snippet: [`Book${text(doc.author_name) ? ` by ${text(doc.author_name)}` : ""}`, doc.first_publish_year]
        .filter(Boolean)
        .join(", "),
      url: `https://openlibrary.org${doc.key}`,
      thumbnail: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : null,
    }));
}

/** Videos, from Dailymotion's public catalogue. */
export function parseVideos(answer: unknown): SearchResult[] {
  const list = (answer as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((video) => typeof video?.url === "string" && typeof video.title === "string")
    .map((video) => {
      const seconds = Number(video.duration) || 0;
      const length = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";
      return {
        title: video.title,
        snippet: [text(video["owner.screenname"]), length].filter(Boolean).join(" · "),
        url: video.url,
        thumbnail: typeof video.thumbnail_240_url === "string" ? video.thumbnail_240_url : null,
      };
    });
}

/** Pictures, from Wikimedia Commons. */
export function parseImages(answer: unknown): SearchResult[] {
  const pages = (answer as { query?: { pages?: Record<string, Page & { imageinfo?: { thumburl?: string }[] }> } } | null)?.query
    ?.pages;
  if (!pages || typeof pages !== "object") return [];
  return Object.values(pages)
    .filter((page): page is typeof page & { title: string } => typeof page?.title === "string")
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((page) => ({
      // "File:Four dogs running.jpg" reads better as "Four dogs running".
      title: page.title.replace(/^File:/, "").replace(/\.\w{2,5}$/, ""),
      snippet: "Picture",
      url: `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      thumbnail: page.imageinfo?.[0]?.thumburl ?? null,
    }));
}

/** How long a site is given to answer; the results wait for the slowest one. */
export const ASK_TIMEOUT_MS = 6000;

async function ask(url: string): Promise<unknown> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), ASK_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: giveUp.signal });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function wiki(host: string) {
  return async (query: string, limit: number) => {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrlimit: String(limit),
      prop: "pageimages|description|extracts",
      piprop: "thumbnail",
      pithumbsize: "160",
      exintro: "1",
      explaintext: "1",
      exsentences: "2",
      exlimit: String(limit),
      format: "json",
      // Lets a page from another origin read the answer.
      origin: "*",
    });
    return parseResults(await ask(`https://${host}/w/api.php?${params}`), host);
  };
}

/** The top YouTube video, from the JSON the desktop app reads off YouTube's results page. */
export function parseYoutube(json: string | null): SearchResult[] {
  if (!json) return [];
  try {
    const video = JSON.parse(json) as { id?: unknown; title?: unknown; channel?: unknown } | null;
    if (!video || typeof video.id !== "string" || !/^[\w-]{11}$/.test(video.id) || typeof video.title !== "string") return [];
    return [
      {
        title: video.title,
        snippet: text(video.channel),
        url: `https://www.youtube.com/watch?v=${video.id}`,
        thumbnail: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`,
      },
    ];
  } catch {
    return [];
  }
}

/** Films, recordings, scans and old web pages, from the Internet Archive. */
export function parseArchive(answer: unknown): SearchResult[] {
  const docs = (answer as { response?: { docs?: unknown } } | null)?.response?.docs;
  if (!Array.isArray(docs)) return [];
  return docs
    .filter((doc) => typeof doc?.identifier === "string" && text(doc.title))
    .map((doc) => ({
      title: text(doc.title),
      snippet: text(doc.description).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220) || text(doc.mediatype),
      url: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
      thumbnail: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
    }));
}

/** What people linked to and talked about, from Hacker News. */
export function parseDiscussions(answer: unknown): SearchResult[] {
  const hits = (answer as { hits?: unknown } | null)?.hits;
  if (!Array.isArray(hits)) return [];
  return hits
    .filter((hit) => typeof hit?.title === "string" && typeof hit.objectID === "string")
    .map((hit) => ({
      title: hit.title,
      snippet: [Number(hit.points) ? `${hit.points} points` : "", Number(hit.num_comments) ? `${hit.num_comments} comments` : ""]
        .filter(Boolean)
        .join(" · "),
      // The discussion itself: the page it is about may be anywhere, the discussion is always there.
      url: `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`,
      thumbnail: null,
    }));
}

/** Code, from GitHub's public repositories. */
export function parseRepositories(answer: unknown): SearchResult[] {
  const items = (answer as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items
    .filter((repo) => typeof repo?.full_name === "string" && typeof repo.html_url === "string" && repo.html_url.startsWith("https://github.com/"))
    .map((repo) => ({
      title: repo.full_name,
      snippet: [text(repo.description), Number(repo.stargazers_count) ? `${repo.stargazers_count} stars` : ""].filter(Boolean).join(" · "),
      url: repo.html_url,
      thumbnail: typeof repo.owner?.avatar_url === "string" ? repo.owner.avatar_url : null,
    }));
}

/** Pictures free to reuse, gathered by Openverse from sites like Flickr. */
export function parsePictures(answer: unknown): SearchResult[] {
  const results = (answer as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results
    .filter((image) => typeof image?.title === "string" && typeof image.foreign_landing_url === "string" && image.foreign_landing_url.startsWith("https://"))
    .map((image) => ({
      title: image.title,
      snippet: text(image.creator) ? `Picture by ${text(image.creator)}` : "Picture",
      url: image.foreign_landing_url,
      thumbnail: typeof image.thumbnail === "string" ? image.thumbnail : null,
    }));
}

const ENTITIES: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#39;": "'" };

/** Programming questions and their answers, from Stack Overflow. */
export function parseQuestions(answer: unknown): SearchResult[] {
  const items = (answer as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => typeof item?.title === "string" && typeof item.link === "string" && item.link.startsWith("https://stackoverflow.com/"))
    .map((item) => ({
      // Titles arrive with their punctuation written as HTML entities.
      title: item.title.replace(/&[#\w]+;/g, (entity: string) => ENTITIES[entity] ?? entity),
      snippet: [`${Number(item.score) || 0} votes`, `${Number(item.answer_count) || 0} answers`].join(" · "),
      url: item.link,
      thumbnail: null,
    }));
}

const params = (values: Record<string, string>) => new URLSearchParams(values).toString();

type Source = (query: string) => Promise<SearchResult[]>;

const archive =
  (mediatype: string): Source =>
  async (query) =>
    parseArchive(
      await ask(
        `https://archive.org/advancedsearch.php?${params({ q: `${query} AND mediatype:${mediatype}`, rows: "1", output: "json" })}&fl[]=identifier&fl[]=title&fl[]=description&fl[]=mediatype`,
      ),
    );

/** One kind of result: the best from each site that has that kind, and where to go for the rest. */
export interface ResultGroup {
  id: string;
  title: string;
  items: SearchResult[];
  /** A full search of that kind somewhere larger, opened as a page. */
  more: { label: string; url: string };
}

const q = (query: string) => encodeURIComponent(query.trim());

/**
 * The kinds of result, in the order shown, and the sites asked for each.
 * Every site gives its single best match, so a kind never shows two results
 * from the same place. Each is asked without an account.
 */
function kinds(youtube: (query: string) => Promise<string | null>): {
  id: string;
  title: string;
  sites: Source[];
  more: (query: string) => { label: string; url: string };
}[] {
  return [
    {
      id: "pages",
      title: "Top pages",
      sites: [
        (query) => wiki("en.wikipedia.org")(query, 1),
        (query) => wiki("en.wiktionary.org")(query, 1),
        (query) => wiki("en.wikivoyage.org")(query, 1),
      ],
      more: (query) => ({ label: "More on Google", url: `https://www.google.com/search?q=${q(query)}` }),
    },
    {
      id: "videos",
      title: "Top videos",
      sites: [
        // Read from YouTube's own results page, which only the desktop app can do.
        async (query) => parseYoutube(await youtube(query)),
        async (query) =>
          parseVideos(
            await ask(`https://api.dailymotion.com/videos?${params({ search: query, limit: "1", fields: "title,url,thumbnail_240_url,owner.screenname,duration" })}`),
          ),
        archive("movies"),
      ],
      more: (query) => ({ label: "More on YouTube", url: `https://www.youtube.com/results?search_query=${q(query)}` }),
    },
    {
      id: "pictures",
      title: "Top pictures",
      sites: [
        async (query) =>
          parseImages(
            await ask(
              `https://commons.wikimedia.org/w/api.php?${params({ action: "query", generator: "search", gsrsearch: query, gsrnamespace: "6", gsrlimit: "1", prop: "imageinfo", iiprop: "url", iiurlwidth: "320", format: "json", origin: "*" })}`,
            ),
          ),
        async (query) => parsePictures(await ask(`https://api.openverse.org/v1/images/?${params({ q: query, page_size: "1" })}`)),
      ],
      more: (query) => ({ label: "More pictures", url: `https://duckduckgo.com/?q=${q(query)}&iax=images&ia=images` }),
    },
    {
      id: "books",
      title: "Top books",
      sites: [
        async (query) =>
          parseBooks(
            await ask(`https://openlibrary.org/search.json?${params({ q: query, limit: "1", fields: "key,title,author_name,first_publish_year,cover_i" })}`),
          ),
        archive("texts"),
      ],
      more: (query) => ({ label: "More books", url: `https://openlibrary.org/search?q=${q(query)}` }),
    },
    {
      id: "discussions",
      title: "Top discussions",
      sites: [
        async (query) =>
          parseDiscussions(await ask(`https://hn.algolia.com/api/v1/search?${params({ query, hitsPerPage: "1", tags: "story" })}`)),
        async (query) =>
          parseRepositories(await ask(`https://api.github.com/search/repositories?${params({ q: query, per_page: "1" })}`)),
        async (query) =>
          parseQuestions(
            await ask(
              `https://api.stackexchange.com/2.3/search/advanced?${params({ order: "desc", sort: "relevance", q: query, site: "stackoverflow", pagesize: "1" })}`,
            ),
          ),
      ],
      more: (query) => ({ label: "More on Reddit", url: `https://www.reddit.com/search/?q=${q(query)}` }),
    },
  ];
}

/**
 * The results, by kind: within a kind, one from each site and never two
 * from the same. Kinds with nothing are left out. `youtube` reads YouTube's
 * own results, where that is possible.
 */
export async function searchWeb(
  query: string,
  youtube: (query: string) => Promise<string | null> = async () => null,
): Promise<ResultGroup[]> {
  const groups = await Promise.all(
    kinds(youtube).map(async (kind) => ({
      id: kind.id,
      title: kind.title,
      // The first of each site's answer: its best, and its only one here.
      items: (await Promise.all(kind.sites.map(async (site) => (await site(query)).slice(0, 1)))).flat(),
      more: kind.more(query),
    })),
  );
  return groups.filter((group) => group.items.length > 0);
}
