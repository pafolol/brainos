import {
  BookOpen,
  CloudSun,
  Download,
  ExternalLink,
  Music,
  NotebookPen,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Volume2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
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
import type { InstalledApp } from "../../core/apps/installed";
import type { AppManifest, AppSource, BackedApp, CommunityRepo } from "../../core/apps/types";
import { Focusable } from "../../core/focus/Focusable";
import { openModule, pushBackHandler } from "../../core/shell/shell";
import { matches } from "../../core/search/match";
import { system } from "../../core/system";
import { useContextProvider } from "../../hooks/useContextActions";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { useStoreQuery } from "./query";
import { storeMoves, storeSituation } from "./situation";

type Tab = "backed" | "community" | "installed";

const TABS: { id: Tab; label: string; about: string }[] = [
  {
    id: "backed",
    label: "Backed by BrainOS",
    about: "Apps BrainOS has reviewed, each at the exact version that was checked.",
  },
  {
    id: "community",
    label: "Community",
    about: "Apps anyone has published on GitHub. Nobody at BrainOS has reviewed them.",
  },
  {
    id: "installed",
    label: "Installed",
    about: "Apps on this computer. Select one to open it; Update and Remove are in its actions.",
  },
];

/**
 * Shown on the Backed tab while the official list is empty, so the tab says
 * what it is for. They are not apps: nothing here can be installed or
 * selected. Delete this once Emidolo/brainos-apps lists real ones.
 */
const PLACEHOLDERS = [
  { name: "Notes", description: "Write and keep short notes", Icon: NotebookPen },
  { name: "Pomodoro", description: "A focus timer", Icon: Timer },
  { name: "Weather", description: "Today and the week ahead", Icon: CloudSun },
  { name: "Music", description: "Play and pause what is playing", Icon: Music },
  { name: "Reader", description: "Read articles one screen at a time", Icon: BookOpen },
  { name: "Speak", description: "Type a phrase and have it spoken", Icon: Volume2 },
];

/** An app the user is deciding whether to install. */
interface Pending extends AppSource {
  manifest: AppManifest;
  backed: boolean;
  /** How many people starred the repository, when the list it came from said. */
  stars?: number;
  /** The version on this computer now, when this is an update. */
  previous?: AppSource;
}

/** Something that went wrong, shown at the thing that caused it. */
interface Problem {
  /** A row's id, `url`, `list` or `confirm`. */
  at: string;
  text: string;
}

const INSTALLED = "store.installed.";

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const short = (sha: string) => sha.slice(0, 7);

/** Typing is slow for the people BrainOS is for; an address survives leaving the Store. */
let keptDraft = "";

function Badge({ backed }: { backed: boolean }) {
  return (
    <span
      className={`flex-none rounded-full px-3 py-1 text-[0.85rem] font-semibold ${
        backed
          ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]"
          : "bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] text-[var(--danger)]"
      }`}
    >
      {backed ? "Backed by BrainOS" : "Not reviewed"}
    </span>
  );
}

function AppIcon({ svg }: { svg?: string }) {
  return (
    <span className="grid size-[3rem] flex-none place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]">
      {/* An image, never markup: the icon comes from a stranger's repository. */}
      {svg ? <img src={iconSrc(svg)} alt="" className="size-[1.9rem]" /> : <Package className="size-[1.5rem]" />}
    </span>
  );
}

function Row({
  id,
  icon,
  title,
  detail,
  aside,
  problem,
  looking,
  priority,
  onSelect,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  detail: string;
  aside?: ReactNode;
  /** Replaces the detail line: what went wrong with this row. */
  problem?: string;
  /** This row was chosen and is being looked up. */
  looking?: boolean;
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
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[1.12rem] font-semibold text-text">{title}</span>
        {problem ? (
          <span className="block text-[0.95rem] text-[var(--danger)]">{problem}</span>
        ) : (
          <span className="block truncate text-[0.95rem] text-muted">{detail}</span>
        )}
      </span>
      {looking ? <span className="flex-none text-[0.95rem] text-text">Looking…</span> : aside}
    </Focusable>
  );
}

const Aside = ({ children }: { children: ReactNode }) => (
  <span className="flex-none text-[0.95rem] text-muted">{children}</span>
);

export default function StoreApp() {
  const installed = useSyncExternalStore(apps.subscribe, apps.list);
  const [tab, setTab] = useState<Tab>("backed");
  const [backed, setBacked] = useState<BackedApp[] | null>(null);
  const [community, setCommunity] = useState<CommunityRepo[] | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [draft, setDraftState] = useState(keptDraft);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  /** Which row, or `url`, a lookup is running for. */
  const [lookingAt, setLookingAt] = useState<string | null>(null);
  const query = useStoreQuery((s) => s.query);
  const setQuery = useStoreQuery((s) => s.setQuery);
  // State is stale inside a running lookup; the ref is what a second one checks.
  const working = useRef(false);

  const setDraft: Dispatch<SetStateAction<string>> = useCallback((next) => {
    setDraftState((current) => (keptDraft = typeof next === "function" ? next(current) : next));
    // The complaint was about what the field held before this keystroke.
    setProblem((current) => (current?.at === "url" ? null : current));
  }, []);

  const load = useCallback((which: Tab, refresh = false) => {
    setProblem(null);
    const failed = (cause: unknown) => setProblem({ at: "list", text: reason(cause) });
    // The official list also decides the badge on installed apps, so it is always loaded.
    if (which !== "community") void fetchBacked().then(setBacked, failed);
    else void searchCommunity(refresh).then(setCommunity, failed);
  }, []);

  useEffect(() => load(tab), [tab, load]);

  // Back leaves the confirm screen before leaving the app.
  useEffect(() => {
    if (!pending) return;
    return pushBackHandler(() => {
      // An install under way cannot be called off, so Back waits for it.
      if (!busy) setPending(null);
      return true;
    });
  }, [pending, busy]);

  /** The commit BrainOS backs for a repository, if it backs it at all. */
  const pinned = (repo: string) => backed?.find((app) => sameRepo(app.repo, repo))?.sha;

  const onThisComputer = (repo: string) => installed.find((app) => sameRepo(app.source.repo, repo));

  /**
   * Fetches what would be installed and shows it; nothing is installed yet.
   * `at` is the row or field the request came from, where progress and any
   * failure are shown.
   */
  const review = async (input: string, at: string, from: { sha?: string; stars?: number } = {}) => {
    // A slower lookup must not swap the screen the user is already deciding on.
    if (working.current) return;
    const repo = parseRepo(input);
    if (!repo) {
      setProblem({ at, text: "That is not a GitHub repository. Use owner/name, or its github.com address." });
      return;
    }
    working.current = true;
    setBusy(true);
    setLookingAt(at);
    setProblem(null);
    try {
      const sha = from.sha ?? (await resolveSha(repo));
      const current = onThisComputer(repo);
      if (current && !current.error && current.source.sha === sha) {
        notify("Up to date", `${current.manifest.name} is already at this version`, "info");
        return;
      }
      const manifest = await fetchManifest(repo, sha, apps.taken());
      setPending({ repo, sha, manifest, backed: Boolean(from.sha), stars: from.stars, previous: current?.source });
    } catch (cause) {
      setProblem({ at, text: reason(cause) });
    } finally {
      working.current = false;
      setBusy(false);
      setLookingAt(null);
    }
  };

  const install = async () => {
    if (!pending || working.current) return;
    working.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const bundle = await fetchBundle(pending.repo, pending.sha, pending.manifest.entry);
      await apps.install({ manifest: pending.manifest, source: { repo: pending.repo, sha: pending.sha } }, bundle);
      notify(pending.previous ? "Updated" : "Installed", pending.manifest.name, "success");
      setPending(null);
      setDraft("");
      setTab("installed");
    } catch (cause) {
      setProblem({ at: "confirm", text: reason(cause) });
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const remove = (app: InstalledApp) =>
    apps.remove(app.manifest.id).then(
      () => notify("Removed", app.manifest.name, "info"),
      // On the row, and it stays: a toast would be gone before it was read.
      (cause) => setProblem({ at: INSTALLED + app.manifest.id, text: `Could not remove it: ${reason(cause)}` }),
    );

  const open = (app: InstalledApp) => {
    if (!app.error) void openModule(app.manifest.id);
    else notify(`${app.manifest.name} cannot start`, "Update it, or remove it, from its actions", "warning");
  };

  const fits = <T,>(items: T[] | null | undefined, text: (item: T) => (string | undefined)[]) =>
    (items ?? []).map((item, index) => ({ item, index })).filter(({ item }) => matches(query, ...text(item)));
  const backedShown = fits(backed, (app) => [app.name, app.description, app.repo]);
  const communityShown = fits(community, (repo) => [repo.repo, repo.description]);
  const installedShown = fits(installed, (app) => [app.manifest.name, app.manifest.description, app.source.repo]);
  const noMatch = <Empty>Nothing matches “{query.trim()}”</Empty>;

  // An installed app is one thing to look at; what can be done with it is in
  // the action slots, where Remove is asked about before it runs.
  useContextProvider(
    "store.installed",
    ({ entityId }) => {
      if (tab !== "installed" || pending || !entityId?.startsWith(INSTALLED)) return null;
      const app = installedShown.find(({ item }) => INSTALLED + item.manifest.id === entityId)?.item;
      if (!app) return null;
      return {
        id: `store.installed.${app.error ? "broken" : "ready"}`,
        label: app.manifest.name,
        detail: app.manifest.description,
        actions: [
          { id: "open", label: "Open", icon: "open", disabled: Boolean(app.error), execute: () => open(app) },
          {
            id: "update",
            label: "Update",
            icon: "retry",
            execute: () => review(app.source.repo, INSTALLED + app.manifest.id, { sha: pinned(app.source.repo) }),
          },
          { id: "remove", label: "Remove", icon: "delete", danger: true, execute: () => remove(app) },
        ],
      };
    },
    [installed, query, tab, pending, backed],
    1,
  );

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

  const complaint = (at: string) =>
    problem?.at === at && (
      <div className="panel flex-none px-5 py-4 text-[1.02rem] text-[var(--danger)]">{problem.text}</div>
    );

  if (pending) {
    const { manifest } = pending;
    const owner = pending.repo.split("/")[0];
    const verb = pending.previous ? "Update" : "Install";
    return (
      <div className="flex h-full flex-col gap-[1.2rem]">
        <div className="flex flex-none items-center gap-5">
          <AppIcon svg={manifest.icon} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-[1.6rem] font-semibold text-text">
              {verb} {manifest.name}?
            </h1>
            {manifest.description && <p className="truncate text-[1.05rem] text-muted">{manifest.description}</p>}
          </div>
          <Badge backed={pending.backed} />
        </div>

        <div className="scroll-y flex min-h-0 flex-1 flex-col gap-[1.2rem]">
          {pending.backed ? (
            <div className="panel flex flex-none items-start gap-5 px-7 py-6">
              <ShieldCheck className="mt-1 size-[2.2rem] flex-none text-[var(--accent)]" />
              <div className="max-w-[60ch]">
                <div className="text-[1.3rem] font-semibold text-text">BrainOS reviewed this exact version.</div>
                <p className="mt-1 text-[1.05rem] text-muted">
                  It still runs with the same access to this computer as BrainOS itself.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-none items-start gap-5 rounded-[1.5rem] border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger)_9%,transparent)] px-7 py-6">
              <ShieldAlert className="mt-1 size-[2.2rem] flex-none text-[var(--danger)]" />
              <div className="max-w-[60ch]">
                <div className="text-[1.3rem] font-semibold text-text">
                  Nobody at BrainOS has reviewed this app. It can do anything BrainOS can.
                </div>
                <p className="mt-1 text-[1.05rem] text-text/80">
                  That is true whatever it says it needs below. {verb} it only if you trust {owner}.
                </p>
              </div>
            </div>
          )}

          <div className="panel flex-none px-7 py-5 text-[1.05rem]">
            <SectionTitle>Where it comes from</SectionTitle>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
              <dt className="text-muted">Published by</dt>
              <dd className="truncate text-text">
                {owner}
                {pending.stars !== undefined && (
                  <span className="text-muted">, starred by {pending.stars.toLocaleString()} on GitHub</span>
                )}
              </dd>
              <dt className="text-muted">Repository</dt>
              <dd className="truncate font-mono text-text">{pending.repo}</dd>
              <dt className="text-muted">Version</dt>
              <dd className="truncate text-text">
                {manifest.version ? `${manifest.version}, ` : ""}
                <span className="font-mono">{short(pending.sha)}</span>
                {pending.previous && (
                  <span className="text-muted">
                    {" "}
                    (on this computer now: <span className="font-mono">{short(pending.previous.sha)}</span>)
                  </span>
                )}
              </dd>
            </dl>

            <div className="mt-6">
              <SectionTitle>Says it needs</SectionTitle>
              {manifest.permissions?.length ? (
                <ul className="flex flex-col gap-1 font-mono text-text">
                  {manifest.permissions.map((permission) => (
                    <li key={permission} className="truncate">
                      {permission}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-text">It lists nothing. That does not limit what it can do.</p>
              )}
            </div>
          </div>
        </div>

        {complaint("confirm")}

        <div className="flex flex-none items-center gap-3">
          <FocusButton
            id="store.confirm.cancel"
            label="Cancel"
            size="lg"
            priority={1}
            disabled={busy}
            onSelect={() => setPending(null)}
          />
          <FocusButton
            id="store.confirm.source"
            label="Look at the repository"
            icon={<ExternalLink />}
            size="lg"
            onSelect={() => void system.openUrl(`https://github.com/${pending.repo}/tree/${pending.sha}`)}
          />
          {/* Far from Cancel, so one cannot be chosen for the other. */}
          <FocusButton
            id="store.confirm.install"
            label={busy ? `${verb === "Update" ? "Updating" : "Installing"}…` : pending.backed ? verb : `${verb} anyway`}
            icon={<Download />}
            size="lg"
            disabled={busy}
            onSelect={() => void install()}
            className={`ml-auto ${
              pending.backed
                ? "!border-[color-mix(in_srgb,var(--accent)_55%,transparent)] !text-text"
                : "!border-[color-mix(in_srgb,var(--danger)_60%,transparent)] !text-[var(--danger)]"
            }`}
          />
        </div>
      </div>
    );
  }

  const failedToLoad = problem?.at === "list";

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
        <TextTarget
          id="store.search"
          value={query}
          onChange={setQuery}
          placeholder="Search the Store"
          prefix={<Search className="size-5" />}
          className="min-w-0 flex-1"
        />
        {tab !== "installed" && (
          <FocusButton
            id="store.refresh"
            label={failedToLoad ? "Try again" : "Refresh"}
            icon={<RefreshCw />}
            onSelect={() => load(tab, true)}
          />
        )}
      </div>

      <p className="flex-none px-2 text-[1.05rem] text-muted">{TABS.find((item) => item.id === tab)?.about}</p>

      {complaint("list")}

      <div className="scroll-y min-h-0 flex-1 p-2">
        {tab === "backed" &&
          (backedShown.length ? (
            <div className="grid grid-cols-2 gap-3">
              {backedShown.map(({ item: app, index }, position) => {
                const have = onThisComputer(app.repo);
                const current = have && !have.error && have.source.sha === app.sha;
                const id = `store.backed.${index}`;
                return (
                  <Row
                    key={app.repo}
                    id={id}
                    priority={position === 0 ? 1 : 0}
                    icon={<AppIcon svg={have?.manifest.icon} />}
                    title={app.name}
                    detail={app.description || app.repo}
                    problem={problem?.at === id ? problem.text : undefined}
                    looking={lookingAt === id}
                    aside={<Aside>{current ? "Installed" : have ? "Update ready" : "Not installed"}</Aside>}
                    onSelect={() => (have && current ? open(have) : void review(app.repo, id, { sha: app.sha }))}
                  />
                );
              })}
            </div>
          ) : backed?.length ? (
            noMatch
          ) : backed ? (
            <>
              <p className="mb-4 px-1 text-[1.05rem] text-text">
                BrainOS has not reviewed any apps yet. These are on the way and cannot be installed.
              </p>
              <div className="grid grid-cols-2 gap-3">
                {PLACEHOLDERS.map((app) => (
                  // Not a focus target: there is nothing to do with it yet.
                  <div
                    key={app.name}
                    className="flex items-center gap-4 rounded-[1.1rem] border border-dashed border-line-strong px-5 py-4"
                  >
                    <span className="grid size-[3rem] flex-none place-items-center rounded-xl bg-panel-strong text-muted">
                      <app.Icon className="size-[1.5rem]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[1.12rem] font-semibold text-muted">{app.name}</span>
                      <span className="block truncate text-[0.95rem] text-muted">{app.description}</span>
                    </span>
                    <Aside>Coming soon</Aside>
                  </div>
                ))}
              </div>
            </>
          ) : (
            // Not loaded and failed: the message above already says why.
            !failedToLoad && <Empty>Loading…</Empty>
          ))}

        {tab === "community" && (
          <>
            {communityShown.length ? (
              <div className="grid grid-cols-2 gap-3">
                {communityShown.map(({ item: repo, index }, position) => {
                  const id = `store.community.${index}`;
                  return (
                    <Row
                      key={repo.repo}
                      id={id}
                      priority={position === 0 ? 1 : 0}
                      icon={<AppIcon svg={onThisComputer(repo.repo)?.manifest.icon} />}
                      title={repo.repo}
                      detail={repo.description || "No description"}
                      problem={problem?.at === id ? problem.text : undefined}
                      looking={lookingAt === id}
                      aside={<Aside>{repo.stars.toLocaleString()} stars</Aside>}
                      // BrainOS may back this repository too; then its reviewed commit is the one to install.
                      onSelect={() => void review(repo.repo, id, { sha: pinned(repo.repo), stars: repo.stars })}
                    />
                  );
                })}
              </div>
            ) : community?.length ? (
              <p className="px-1 py-6 text-[1.2rem] text-muted">Nothing matches “{query.trim()}”</p>
            ) : (
              !failedToLoad && (
                <p className="px-1 py-6 text-[1.2rem] text-muted">
                  {community ? "Nobody has published a BrainOS app on GitHub yet." : "Searching GitHub…"}
                </p>
              )
            )}

            <div className="mt-6 flex flex-col gap-3">
              <SectionTitle>Know where an app is?</SectionTitle>
              <TextTarget
                id="store.url"
                value={draft}
                onChange={setDraft}
                // Selecting the empty field puts the caret in it; that is not a request.
                onSubmit={() => draft.trim() && void review(draft, "url")}
                placeholder={lookingAt === "url" ? "Looking…" : "Its GitHub address, like owner/name"}
                mono
                className="!min-h-[4rem] !text-[1.1rem]"
              />
              {complaint("url")}
            </div>
          </>
        )}

        {tab === "installed" &&
          (installedShown.length ? (
            <div className="grid grid-cols-2 gap-3">
              {installedShown.map(({ item: app }, position) => {
                const id = INSTALLED + app.manifest.id;
                const reviewed = pinned(app.source.repo) === app.source.sha;
                return (
                  <Row
                    key={app.manifest.id}
                    id={id}
                    priority={position === 0 ? 1 : 0}
                    icon={<AppIcon svg={app.manifest.icon} />}
                    title={app.manifest.name}
                    detail={app.manifest.description || app.source.repo}
                    problem={problem?.at === id ? problem.text : app.error ? `Could not start: ${app.error}` : undefined}
                    looking={lookingAt === id}
                    // Until the official list has loaded nobody knows which it is, so say neither.
                    aside={backed && <Badge backed={reviewed} />}
                    onSelect={() => open(app)}
                  />
                );
              })}
            </div>
          ) : installed.length ? (
            noMatch
          ) : (
            <Empty>Nothing is installed yet. Apps you install appear here.</Empty>
          ))}
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center text-[1.2rem] text-muted">{children}</div>;
}
