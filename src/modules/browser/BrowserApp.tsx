import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, Globe, LayoutGrid } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { pushBackHandler } from "../../core/shell/shell";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { system } from "../../core/system";
import { browserMoves, browserSituation } from "./situation";

interface Site {
  id: string;
  title: string;
  host: string;
  url: string;
  color: string;
}

const SITES: Site[] = [
  {
    id: "bci",
    title: "Brain–computer interface",
    host: "en.wikipedia.org",
    url: "https://en.wikipedia.org/wiki/Brain%E2%80%93computer_interface",
    color: "#4fc3f7",
  },
  {
    id: "ssvep",
    title: "SSVEP (neuroscience)",
    host: "en.wikipedia.org",
    url: "https://en.wikipedia.org/wiki/Steady-state_visually_evoked_potential",
    color: "#ffc46b",
  },
  {
    id: "eye",
    title: "Eye tracking",
    host: "en.wikipedia.org",
    url: "https://en.wikipedia.org/wiki/Eye_tracking",
    color: "#5ce6d0",
  },
  {
    id: "eeg",
    title: "Electroencephalography",
    host: "en.wikipedia.org",
    url: "https://en.wikipedia.org/wiki/Electroencephalography",
    color: "#ff7eb6",
  },
  { id: "tauri", title: "Tauri", host: "tauri.app", url: "https://tauri.app", color: "#c58bff" },
  { id: "example", title: "Example Domain", host: "example.com", url: "https://example.com", color: "#9aa3b8" },
];

function normalise(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[\w-]+(\.[\w-]+)+/.test(text)) return `https://${text}`;
  return `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(text)}`;
}

/** How many visited addresses the suggestions are told about. */
const HISTORY_LENGTH = 8;

/** Fraction of the viewport moved per scroll step. */
const SCROLL_STEP = 0.7;

export default function BrowserApp() {
  const [url, setUrl] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const viewport = useRef<HTMLDivElement>(null);

  // Back leaves the page before it leaves the app.
  useEffect(() => {
    if (!url) return;
    return pushBackHandler(() => {
      setUrl(null);
      return true;
    });
  }, [url]);

  const open = (target: string) => {
    setUrl(target);
    setAddress(target.replace(/^https?:\/\//, ""));
    setHistory((visited) => [target, ...visited.filter((item) => item !== target)].slice(0, HISTORY_LENGTH));
  };

  useSuggestedContext("browser.suggestions", "Where next", {
    text: browserSituation(url, history, SITES.map((site) => site.title)),
    moves: browserMoves(open),
  });

  const scroll = (direction: 1 | -1) => {
    const element = viewport.current;
    element?.scrollBy({ top: element.clientHeight * SCROLL_STEP * direction, behavior: "smooth" });
  };

  return (
    <div className="flex h-full flex-col gap-[1.2rem]">
      <div className="flex flex-none items-center gap-3">
        <FocusButton
          id="browser.back"
          label="Start"
          icon={url ? <ArrowLeft /> : <LayoutGrid />}
          disabled={!url}
          onSelect={() => setUrl(null)}
        />
        <TextTarget
          id="browser.address"
          value={address}
          onChange={setAddress}
          onSubmit={() => {
            const target = normalise(address);
            if (target) open(target);
          }}
          submitLabel="Go"
          prefix={<Globe className="size-[1.2rem]" />}
          placeholder="Search or enter an address"
          plain
          className="flex-1"
        />
        {url && (
          <>
            <FocusButton id="browser.up" label="Up" icon={<ArrowUp />} onSelect={() => scroll(-1)} />
            <FocusButton id="browser.down" label="Down" icon={<ArrowDown />} onSelect={() => scroll(1)} />
            <FocusButton
              id="browser.external"
              label="Open in system browser"
              icon={<ExternalLink />}
              onSelect={() => void system.openUrl(url)}
            />
          </>
        )}
      </div>

      {url ? (
        <div ref={viewport} className="panel min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-white">
          {/*
            The page is laid out far taller than the viewport and never
            receives input itself: scrolling is done by moving this container,
            which works for any site and keeps focus inside BrainOS.
          */}
          <iframe
            key={url}
            src={url}
            title="Page"
            sandbox="allow-scripts allow-same-origin"
            className="pointer-events-none block h-[600vh] w-full border-0 bg-white"
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <div className="mb-4 text-[1.05rem] text-muted">Start page</div>
          <div className="grid grid-cols-3 gap-[1.4rem]">
            {SITES.map((site, index) => (
              <Focusable
                key={site.id}
                id={`browser.site.${site.id}`}
                priority={index === 0 ? 1 : 0}
                onSelect={() => open(site.url)}
                className="fx-ring panel flex h-[11rem] flex-col justify-between p-6"
                style={{ "--site": site.color } as CSSProperties}
              >
                <span className="grid size-[3rem] place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--site)_18%,transparent)] font-display text-[1.2rem] text-[var(--site)]">
                  {site.title.slice(0, 1)}
                </span>
                <span>
                  <span className="block text-[1.3rem] font-semibold text-text">{site.title}</span>
                  <span className="block text-[0.98rem] text-muted">{site.host}</span>
                </span>
              </Focusable>
            ))}
          </div>
          <p className="mt-6 max-w-[60rem] text-[0.98rem] text-faint">
            Pages open in a read-only frame. Some sites refuse to be framed; use "Open in system browser" for those.
          </p>
        </div>
      )}
    </div>
  );
}
