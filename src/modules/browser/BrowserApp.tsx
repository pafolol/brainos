import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ExternalLink, Globe, Home, Lock, RotateCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { Focusable, useFocusScope } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { pushBackHandler } from "../../core/shell/shell";
import { contextEngine } from "../../core/runtime";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { useSelection } from "../../stores/selectionStore";
import { useSettings } from "../../stores/settingsStore";
import { SLOT_ARROWS, SLOT_COLORS } from "../../core/stimulus/ssvep";
import { system } from "../../core/system";
import type { LinkMark } from "../../core/system/types";
import { remember, useRecent } from "../../stores/recentStore";
import { useShell } from "../../stores/shellStore";
import { START, addressOf, parseUrl, replace, step, titleOf, visit, withoutPrivateParts, type Entry } from "./history";
import { CLUSTER_PREFIX, LINK_PREFIX, clusterLinks, groupLinks, parseAddress, parseLinks, type PageLink } from "./links";
import { searchUrl, searchWeb } from "./search";
import { browserMoves, browserSituation } from "./situation";

interface Site {
  id: string;
  title: string;
  url: string;
  color: string;
}

/**
 * Sites that refuse to be shown inside another page. In the desktop app the
 * page is a web view of its own and they open like any other; in a browser
 * preview, where it is a frame, they would come up blank and are left out.
 */
const ANYWHERE: Site[] = [
  { id: "google", title: "Google", url: "https://www.google.com", color: "#0a84ff" },
  { id: "youtube", title: "YouTube", url: "https://www.youtube.com", color: "#ff375f" },
  { id: "github", title: "GitHub", url: "https://github.com", color: "#8e8e93" },
  { id: "reddit", title: "Reddit", url: "https://www.reddit.com", color: "#ffd60a" },
  { id: "bbc", title: "BBC News", url: "https://www.bbc.com/news", color: "#ff375f" },
  { id: "hn", title: "Hacker News", url: "https://news.ycombinator.com", color: "#ffd60a" },
];

/** Sites that open either way. */
const FRAMEABLE: Site[] = [
  { id: "wikipedia", title: "Wikipedia", url: "https://en.wikipedia.org/wiki/Main_Page", color: "#8e8e93" },
  { id: "wiktionary", title: "Wiktionary", url: "https://en.wiktionary.org/wiki/Wiktionary:Main_Page", color: "#8e8e93" },
  { id: "wikivoyage", title: "Wikivoyage", url: "https://en.wikivoyage.org/wiki/Main_Page", color: "#63e6e2" },
  { id: "archive", title: "Internet Archive", url: "https://archive.org", color: "#ffd60a" },
  { id: "gutenberg", title: "Project Gutenberg", url: "https://www.gutenberg.org", color: "#ff375f" },
  { id: "openlibrary", title: "Open Library", url: "https://openlibrary.org", color: "#0a84ff" },
  { id: "khan", title: "Khan Academy", url: "https://www.khanacademy.org", color: "#63e6e2" },
  { id: "sciencedaily", title: "ScienceDaily", url: "https://www.sciencedaily.com", color: "#0a84ff" },
  { id: "plato", title: "Stanford Encyclopedia", url: "https://plato.stanford.edu", color: "#ff375f" },
  { id: "lobsters", title: "Lobsters", url: "https://lobste.rs", color: "#ff375f" },
  { id: "xkcd", title: "xkcd", url: "https://xkcd.com", color: "#8e8e93" },
  { id: "weather", title: "Weather", url: "https://wttr.in", color: "#0a84ff" },
  { id: "map", title: "Map", url: "https://www.openstreetmap.org/export/embed.html", color: "#63e6e2" },
  { id: "musicbrainz", title: "MusicBrainz", url: "https://musicbrainz.org", color: "#bf5af2" },
  { id: "python", title: "Python docs", url: "https://docs.python.org/3/", color: "#ffd60a" },
  { id: "rust", title: "Rust", url: "https://www.rust-lang.org", color: "#ffd60a" },
  {
    id: "bci",
    title: "Brain–computer interface",
    url: "https://en.wikipedia.org/wiki/Brain%E2%80%93computer_interface",
    color: "#0a84ff",
  },
  { id: "eye", title: "Eye tracking", url: "https://en.wikipedia.org/wiki/Eye_tracking", color: "#63e6e2" },
];

const SITES = system.native ? [...ANYWHERE, ...FRAMEABLE] : FRAMEABLE;

/** An address as typed, or null when the words are something to search for. */
function asAddress(input: string): string | null {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[\w-]+(\.[\w-]+)+/.test(text)) return `https://${text}`;
  return null;
}

const hostOf = (url: string) => parseUrl(url)?.hostname.replace(/^www\./, "") ?? url;

/** Remembers a page among those visited, without what in its address might be private. */
const rememberPage = (url: string) => remember("pages", withoutPrivateParts(url));

/** Fraction of the viewport moved per scroll step. */
const SCROLL_STEP = 0.7;
/** How often the page is asked what can be pressed on it; pages change under you. */
const LINKS_EVERY_MS = 1200;
/** How many earlier pages the start page offers again. */
const RECENT_SHOWN = 6;

/** A site's own icon, or its initial when it has none to give. */
function SiteIcon({ url, name, className = "" }: { url: string; name: string; className?: string }) {
  const [missing, setMissing] = useState(false);
  const origin = parseUrl(url)?.origin;
  return (
    <span
      className={`grid flex-none place-items-center overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--site,var(--accent))_18%,transparent)] font-display text-[var(--site,var(--accent))] ${className}`}
    >
      {missing || !origin ? (
        name.slice(0, 1)
      ) : (
        <img src={`${origin}/favicon.ico`} alt="" className="size-[60%] object-contain" onError={() => setMissing(true)} />
      )}
    </span>
  );
}

export default function BrowserApp() {
  const [trail, setTrail] = useState(START);
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  /** Bumped to load the same page afresh. */
  const [reloads, setReloads] = useState(0);
  const history = useRecent((s) => s.pages);
  const viewport = useRef<HTMLDivElement>(null);
  /** The last address the page view was sent to, or reported being at. */
  const sent = useRef<string | null>(null);
  /** A page was asked for and has not finished arriving yet. */
  const arriving = useRef(false);
  /** Counts searches, so a slow answer cannot replace a later one. */
  const searches = useRef(0);
  /** The address bar holds something typed and not yet submitted. */
  const typing = useRef(false);

  const current = trail.entries[trail.index];
  const url = current.kind === "page" ? current.url : null;
  const canGoBack = trail.index > 0;
  const canGoForward = trail.index < trail.entries.length - 1;

  /** Going somewhere on purpose: a search still under way, or words half typed, no longer matter. */
  const move = (to: (now: typeof trail) => typeof trail) => {
    searches.current++;
    typing.current = false;
    setLoading(false);
    setTrail(to);
  };
  const go = (entry: Entry) => move((now) => visit(now, entry));
  const back = () => move((now) => step(now, -1));
  const forward = () => move((now) => step(now, 1));

  // The address bar says where the browser is, unless something is being typed in it.
  useEffect(() => {
    if (!typing.current) setAddress(addressOf(current));
    // A frame says nothing until it has loaded; the page view reports for itself.
    if (!system.native) setLoading(current.kind === "page");
  }, [current, reloads]);

  // The page view sits on top of the window, so it has to step aside for
  // anything that takes the screen: another module, calibration, Home.
  const scope = useFocusScope();
  const inFront = useFocusStore((s) => s.scope === scope);
  const covered = useShell((s) => s.calibrating || s.recentring);
  const pageUrl = system.native && url && inFront && !covered ? url : null;
  useEffect(() => {
    const element = viewport.current;
    if (!system.native) return;
    if (!pageUrl || !element) {
      void system.browserHide();
      return;
    }
    const bounds = () => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height, viewport: window.innerHeight };
    };
    // An address the page reached by itself (a link, a redirect) is not asked for again.
    const navigate = sent.current !== pageUrl;
    if (navigate) arriving.current = true;
    sent.current = pageUrl;
    void system.browserShow(pageUrl, bounds(), navigate);
    const place = () => void system.browserPlace(bounds());
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    // The module's surroundings settle a moment after it opens.
    const settled = setTimeout(place, 400);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      clearTimeout(settled);
    };
  }, [pageUrl]);
  useEffect(() => () => void system.browserHide(), []);

  // What can be pressed on the page becomes something to look at and select,
  // like everything else in BrainOS. The page is asked again and again: it
  // scrolls, loads more, opens menus.
  /** The page view is somewhere: where it was sent, was redirected, or took itself. */
  const arrived = (address: string) => {
    const redirected = arriving.current;
    arriving.current = false;
    sent.current = address;
    rememberPage(address);
    setTrail((now) => {
      const at = now.entries[now.index];
      if (at.kind !== "page" || at.url === address) return now;
      // Where a requested page ended up is the same stop; a link followed
      // from it is a new one, so Back returns to the page it was on.
      const entry: Entry = { kind: "page", url: address };
      return redirected ? replace(now, entry) : visit(now, entry);
    });
  };

  const [links, setLinks] = useState<PageLink[]>([]);
  const lastLinks = useRef("");
  useEffect(() => {
    if (!pageUrl) {
      lastLinks.current = "";
      setLinks([]);
      return;
    }
    let over = false;
    const read = async () => {
      const json = await system.browserLinks();
      if (over || json === lastLinks.current) return;
      lastLinks.current = json;
      setLinks(parseLinks(json));
      // Some sites (YouTube, GitHub) change page without loading one, which
      // the page view does not report. While a page is loading it will.
      const address = parseAddress(json);
      if (address && !arriving.current && address !== sent.current) arrived(address);
    };
    void read();
    const timer = setInterval(() => void read(), LINKS_EVERY_MS);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [pageUrl]);

  // What the eyes are offered: one target per thing, and small links that
  // sit too close together as clusters to pick from.
  const { direct, clusters } = useMemo(() => clusterLinks(groupLinks(links)), [links]);

  const openLink = (link: PageLink) => {
    contextEngine.setEntity(null);
    void system.browserLink([link.index], "open", link.href);
  };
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
            { id: "cancel", label: "Cancel", icon: "x", exit: true, execute: () => contextEngine.setEntity(null) },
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
          { id: "cancel", label: "Cancel", icon: "x", exit: true, execute: () => contextEngine.setEntity(null) },
        ],
      };
    },
    [direct, clusters],
    10,
  );

  // The page draws over BrainOS, so what is attended is boxed inside the page,
  // on a layer of BrainOS's own: the one selected, else being selected, else
  // looked at. The eyes and the pointer only show while selecting is on, so
  // nothing chases them across the page; focus moved by hand always shows.
  const { entityId } = useContextState();
  const selecting = useSelection((s) => s.active);
  const candidate = useSelection((s) => s.candidate);
  const dwellMs = useSettings((s) => s.view.dwellMs);
  const onPage = (id?: string | null) => !!id && (id.startsWith(LINK_PREFIX) || id.startsWith(CLUSTER_PREFIX));
  const attended = useFocusStore((s) =>
    [s.focusedId, ...(selecting ? [s.gazeTargetId, s.hoveredId] : [])].find(onPage),
  );
  const linksOf = (id?: string | null) =>
    clusters.find((cluster) => cluster.id === id)?.links ?? direct.filter((link) => link.id === id);
  const states = [
    ["selected", entityId],
    ["dwell", candidate],
    ["look", attended],
  ] as const;
  // As text, so the page is only told when the set or its state really changes.
  const marked = states
    .map(([state, id]) => `${state}:${linksOf(id).map((link) => link.index).join(",")}`)
    .find((mark) => !mark.endsWith(":")) ?? "";
  useEffect(() => {
    if (!pageUrl) return;
    const [state, list] = marked.split(":") as [LinkMark["state"], string | undefined];
    const indexes = list ? list.split(",").map(Number) : [];
    // Links to choose between wear their slot: the picker lists them in this order.
    const tags = indexes.length > 1 ? indexes.map((_, at) => ({ color: SLOT_COLORS[at], arrow: SLOT_ARROWS[at] })) : [];
    void system.browserLink(indexes, "mark", "", { state, dwellMs, tags });
  }, [marked, pageUrl, dwellMs]);

  // What the page view does on its own: load, get redirected, follow a link.
  useEffect(
    () =>
      system.onBrowserPage((page) => {
        setLoading(page.loading);
        if (page.loading) return;
        arrived(page.url);
      }),
    [],
  );

  // Back retraces the browser's steps before it leaves the app.
  useEffect(() => {
    if (!canGoBack) return;
    return pushBackHandler(() => {
      back();
      return true;
    });
  }, [canGoBack]);

  const open = (target: string) => {
    go({ kind: "page", url: target });
    rememberPage(target);
  };

  /** Shows the pages that best match the words, to choose from. */
  const search = async (query: string) => {
    const ticket = ++searches.current;
    typing.current = false;
    setAddress(query);
    setLoading(true);
    const groups = await searchWeb(query, system.browserYoutube);
    if (ticket !== searches.current) return;
    setLoading(false);
    // What was searched for is part of what the user has been doing.
    rememberPage(searchUrl(query));
    // No list to show (offline, or nothing found): the search page itself says why.
    go(groups.length ? { kind: "results", query, groups } : { kind: "page", url: searchUrl(query) });
  };

  const submit = () => {
    typing.current = false;
    if (!address.trim()) return;
    const target = asAddress(address);
    if (target) open(target);
    else void search(address.trim());
  };

  useSuggestedContext("browser.suggestions", "Where next", {
    text: browserSituation(
      url,
      history,
      SITES.map((site) => site.title),
      current.kind === "results"
        ? { query: current.query, titles: current.groups.flatMap((group) => group.items.map((item) => item.title)) }
        : null,
      system.native,
    ),
    moves: browserMoves(open, (query) => void search(query)),
  });

  const scroll = (direction: 1 | -1) => {
    if (system.native) return void system.browserRun(direction === 1 ? "down" : "up");
    const element = viewport.current;
    element?.scrollBy({ top: element.clientHeight * SCROLL_STEP * direction, behavior: "smooth" });
  };

  // Pages worth returning to: real pages, not the searches that led to them.
  const recent = history.filter((page) => !page.includes("Special:Search")).slice(0, RECENT_SHOWN);

  return (
    <div className="flex h-full flex-col gap-[1rem]">
      <div className="relative flex flex-none items-center gap-2">
        <FocusButton id="browser.back" label="Back" icon={<ArrowLeft />} disabled={!canGoBack} onSelect={back} />
        <FocusButton id="browser.forward" label="Forward" icon={<ArrowRight />} disabled={!canGoForward} onSelect={forward} />
        <FocusButton
          id="browser.reload"
          label="Reload"
          icon={<RotateCw />}
          disabled={current.kind === "start"}
          onSelect={() => {
            if (current.kind === "results") void search(current.query);
            else if (system.native) void system.browserRun("reload");
            else setReloads((n) => n + 1);
          }}
        />
        <FocusButton
          id="browser.home"
          label="Home"
          icon={<Home />}
          disabled={current.kind === "start"}
          onSelect={() => go({ kind: "start" })}
        />
        <TextTarget
          id="browser.address"
          value={address}
          onChange={(next) => {
            typing.current = true;
            setAddress(next);
          }}
          onSubmit={submit}
          submitLabel="Go"
          plain
          prefix={
            url?.startsWith("https://") ? (
              <Lock className="size-[1.1rem]" />
            ) : current.kind === "results" ? (
              <Search className="size-[1.1rem]" />
            ) : (
              <Globe className="size-[1.1rem]" />
            )
          }
          placeholder="Search or enter an address"
          className="flex-1 !rounded-full"
        />
        {url && (
          <>
            <FocusButton id="browser.up" label="Up" icon={<ArrowUp />} onSelect={() => scroll(-1)} />
            <FocusButton id="browser.down" label="Down" icon={<ArrowDown />} onSelect={() => scroll(1)} />
            <FocusButton id="browser.external" label="Open outside" icon={<ExternalLink />} onSelect={() => void system.openUrl(url)} />
          </>
        )}
        <span className="browser-loading" data-loading={loading || undefined} />
      </div>

      {current.kind === "page" && system.native ? (
        // The page view is laid over this; it marks out where, and holds a
        // target over each thing on the page that can be pressed. The targets
        // are never seen (the page covers them) but they are what gets looked at.
        <div ref={viewport} className="panel relative min-h-0 flex-1 overflow-hidden bg-white">
          {pageUrl &&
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
        </div>
      ) : current.kind === "page" ? (
        <div ref={viewport} className="panel min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-white">
          {/*
            The page is laid out far taller than the viewport and never
            receives input itself: scrolling is done by moving this container,
            which works for any site and keeps focus inside BrainOS.
          */}
          <iframe
            key={`${current.url}#${reloads}`}
            src={current.url}
            title="Page"
            sandbox="allow-scripts allow-same-origin"
            onLoad={() => setLoading(false)}
            className="pointer-events-none block h-[600vh] w-full border-0 bg-white"
          />
        </div>
      ) : current.kind === "results" ? (
        // A row for each kind of result; within a row, each card is a different site.
        <div className="scroll-y flex min-h-0 flex-1 flex-col gap-[1.4rem] p-1">
          {current.groups.map((group, row) => (
            <section key={group.id}>
              <div className="mb-3 flex items-center justify-between gap-4">
                <span className="text-[1.15rem] font-semibold text-text">
                  {group.title} <span className="font-normal text-muted">for {current.query}</span>
                </span>
                {/* The rest of that kind is on a site that refuses a frame. */}
                {system.native && (
                  <FocusButton
                    id={`browser.more.${group.id}`}
                    label={group.more.label}
                    icon={<Search />}
                    onSelect={() => open(group.more.url)}
                    className="!min-h-[2.6rem]"
                  />
                )}
              </div>
              <div className="grid grid-cols-3 gap-[1.2rem]">
                {group.items.map((item, index) => (
                  <Focusable
                    key={item.url}
                    id={`browser.result.${group.id}.${index}`}
                    priority={row === 0 && index === 0 ? 1 : 0}
                    onSelect={() => open(item.url)}
                    className="fx-ring panel flex h-[8.5rem] gap-4 overflow-hidden p-4"
                  >
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt=""
                        className={`h-full flex-none rounded-xl object-cover ${group.id === "books" ? "w-[4.6rem]" : "w-[8.5rem]"}`}
                      />
                    ) : (
                      <SiteIcon url={item.url} name={item.title} className="size-[4.6rem] text-[1.5rem]" />
                    )}
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate text-[0.82rem] font-semibold text-muted">{hostOf(item.url)}</span>
                      <span className="line-clamp-2 text-[1.08rem] font-semibold leading-tight text-[var(--accent)]">{item.title}</span>
                      <span className="line-clamp-2 text-[0.9rem] leading-snug text-muted">{item.snippet}</span>
                    </span>
                  </Focusable>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="scroll-y flex min-h-0 flex-1 flex-col items-center gap-[2rem] pt-[2.5rem]">
          <div className="font-display text-[2.6rem] font-light leading-none text-text">Where to?</div>
          <div className="grid w-full max-w-[64rem] grid-cols-6 gap-[1.2rem]">
            {SITES.map((site, index) => (
              <Focusable
                key={site.id}
                id={`browser.site.${site.id}`}
                priority={index === 0 ? 1 : 0}
                onSelect={() => open(site.url)}
                className="fx-ring flex flex-col items-center gap-3 rounded-2xl p-4 text-center"
                style={{ "--site": site.color } as CSSProperties}
              >
                <SiteIcon url={site.url} name={site.title} className="size-[4rem] text-[1.5rem]" />
                <span className="line-clamp-2 text-[0.98rem] font-semibold leading-tight text-text">{site.title}</span>
              </Focusable>
            ))}
          </div>

          {recent.length > 0 && (
            <div className="w-full max-w-[64rem]">
              <div className="mb-3 text-[1.02rem] text-muted">Recently visited</div>
              <div className="grid grid-cols-3 gap-3">
                {recent.map((page, index) => (
                  <Focusable
                    key={page}
                    id={`browser.recent.${index}`}
                    onSelect={() => open(page)}
                    className="fx-ring panel flex items-center gap-3 !rounded-[1.1rem] px-4 py-3"
                  >
                    <SiteIcon url={page} name={titleOf(page)} className="size-[2.4rem] text-[1rem]" />
                    <span className="min-w-0">
                      <span className="block truncate text-[1.02rem] font-semibold text-text">{titleOf(page)}</span>
                      <span className="block truncate text-[0.85rem] text-muted">{hostOf(page)}</span>
                    </span>
                  </Focusable>
                ))}
              </div>
            </div>
          )}

          <p className="max-w-[60rem] text-center text-[0.95rem] text-faint">
            {system.native
              ? "Any site opens here. Scroll with Up and Down; links in a page take a pointer."
              : 'Pages open in a read-only frame. Some sites refuse to be framed; use "Open outside" for those.'}
          </p>
        </div>
      )}
    </div>
  );
}
