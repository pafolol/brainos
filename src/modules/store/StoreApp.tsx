import { Download, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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
import type { AppManifest, AppSource, BackedApp, CommunityRepo } from "../../core/apps/types";
import { Focusable } from "../../core/focus/Focusable";
import { openModule, pushBackHandler } from "../../core/shell/shell";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { storeMoves, storeSituation } from "./situation";

type Tab = "backed" | "community" | "installed";

const TABS: { id: Tab; label: string }[] = [
  { id: "backed", label: "Backed by BrainOS" },
  { id: "community", label: "Community" },
  { id: "installed", label: "Installed" },
];

/** An app the user is deciding whether to install. */
interface Pending extends AppSource {
  manifest: AppManifest;
  backed: boolean;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const same = (a: AppSource, b: AppSource) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.sha === b.sha;

function Badge({ backed }: { backed: boolean }) {
  return (
    <span
      className={`flex-none rounded-full px-3 py-1 text-[0.85rem] font-semibold ${
        backed ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]" : "bg-panel-strong text-muted"
      }`}
    >
      {backed ? "Backed by BrainOS" : "Community · unreviewed"}
    </span>
  );
}

function Row({
  id,
  title,
  detail,
  aside,
  priority,
  onSelect,
}: {
  id: string;
  title: string;
  detail: string;
  aside?: ReactNode;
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
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[1.12rem] font-semibold text-text">{title}</span>
        <span className="block truncate text-[0.9rem] text-muted">{detail}</span>
      </span>
      {aside}
    </Focusable>
  );
}

export default function StoreApp() {
  const installed = useSyncExternalStore(apps.subscribe, apps.list);
  const [tab, setTab] = useState<Tab>("backed");
  const [backed, setBacked] = useState<BackedApp[] | null>(null);
  const [community, setCommunity] = useState<CommunityRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  // State is stale inside a running lookup; the ref is what a second one checks.
  const working = useRef(false);

  const load = useCallback((which: Tab, refresh = false) => {
    setError(null);
    const failed = (cause: unknown) => setError(reason(cause));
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

  /** Fetches what would be installed and shows it; nothing is installed yet. */
  const review = async (input: string, pinnedSha?: string) => {
    // A slower lookup must not swap the screen the user is already deciding on.
    if (working.current) return;
    const repo = parseRepo(input);
    if (!repo) {
      setError("That is not a GitHub repository. Use owner/name, or its github.com address.");
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const sha = pinnedSha ?? (await resolveSha(repo));
      const manifest = await fetchManifest(repo, sha, apps.taken());
      setPending({ repo, sha, manifest, backed: Boolean(pinnedSha) });
    } catch (cause) {
      setError(reason(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const install = async () => {
    if (!pending || working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const bundle = await fetchBundle(pending.repo, pending.sha, pending.manifest.entry);
      await apps.install({ manifest: pending.manifest, source: { repo: pending.repo, sha: pending.sha } }, bundle);
      notify("Installed", pending.manifest.name, "success");
      setPending(null);
      setDraft("");
      setTab("installed");
    } catch (cause) {
      setError(reason(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  /** The commit BrainOS backs for a repository, if it backs it at all. */
  const pinned = (repo: string) => backed?.find((app) => app.repo.toLowerCase() === repo.toLowerCase())?.sha;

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

  const problem = error && (
    <div className="panel flex flex-none items-center gap-4 px-5 py-4 text-[1.02rem] text-[var(--sig-websocket)]">
      <span className="min-w-0 flex-1">{error}</span>
    </div>
  );

  if (pending) {
    const { manifest } = pending;
    return (
      <div className="flex h-full flex-col gap-[1.2rem]">
        <div className="panel flex flex-none items-center gap-5 px-7 py-6">
          {manifest.icon && <img src={iconSrc(manifest.icon)} alt="" className="size-[4rem] flex-none" />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[1.5rem] font-semibold text-text">{manifest.name}</div>
            <div className="truncate font-mono text-[0.95rem] text-muted">
              {pending.repo} @ {pending.sha.slice(0, 7)}
              {manifest.version ? `, version ${manifest.version}` : ""}
            </div>
            {manifest.description && <div className="mt-1 text-[1.02rem] text-text/75">{manifest.description}</div>}
          </div>
          <Badge backed={pending.backed} />
        </div>

        <div className="panel min-h-0 flex-1 px-7 py-5 text-[1.05rem]">
          <SectionTitle>Says it needs</SectionTitle>
          <div className="font-mono text-text/85">{manifest.permissions?.join(", ") || "Nothing declared"}</div>
          {!pending.backed && (
            <p className="mt-5 max-w-[46rem] text-[var(--sig-websocket)]">
              Nobody at BrainOS has reviewed this app. Once installed it runs with the same access to this computer as
              BrainOS itself, whatever it says it needs. Install it only if you trust {pending.repo.split("/")[0]}.
            </p>
          )}
        </div>

        {problem}

        <div className="flex flex-none gap-3">
          <FocusButton
            id="store.confirm.cancel"
            label="Cancel"
            size="lg"
            priority={1}
            disabled={busy}
            onSelect={() => setPending(null)}
          />
          <FocusButton
            id="store.confirm.install"
            label={busy ? "Installing…" : pending.backed ? "Install" : "Install anyway"}
            icon={<Download />}
            size="lg"
            disabled={busy}
            onSelect={() => void install()}
          />
        </div>
      </div>
    );
  }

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
        <span className="flex-1" />
        {tab !== "installed" && (
          <FocusButton id="store.refresh" label="Refresh" icon={<RefreshCw />} onSelect={() => load(tab, true)} />
        )}
      </div>

      <TextTarget
        id="store.url"
        value={draft}
        onChange={setDraft}
        onSubmit={() => void review(draft)}
        placeholder={busy ? "Looking at the repository…" : "Install from GitHub: owner/name or its address"}
        mono
        className="!min-h-[4rem] flex-none !text-[1.1rem]"
      />

      {problem}

      <div className="scroll-y min-h-0 flex-1 p-2">
        {tab === "backed" &&
          (backed?.length ? (
            <div className="grid grid-cols-2 gap-3">
              {backed.map((app, index) => {
                const have = installed.some((item) => same(item.source, app));
                return (
                  <Row
                    key={app.repo}
                    id={`store.backed.${index}`}
                    priority={index === 0 ? 1 : 0}
                    title={app.name}
                    detail={app.description || app.repo}
                    aside={<span className="text-[0.9rem] text-faint">{have ? "Installed" : app.repo}</span>}
                    onSelect={() => (have ? void openModule(app.id) : void review(app.repo, app.sha))}
                  />
                );
              })}
            </div>
          ) : (
            // Not loaded and failed: the banner above already says why, so show nothing here.
            (backed || !error) && (
              <Empty>{backed ? "BrainOS does not back any apps yet." : "Loading…"}</Empty>
            )
          ))}

        {tab === "community" &&
          (community?.length ? (
            <div className="grid grid-cols-2 gap-3">
              {community.map((repo, index) => (
                <Row
                  key={repo.repo}
                  id={`store.community.${index}`}
                  priority={index === 0 ? 1 : 0}
                  title={repo.repo}
                  detail={repo.description || "No description"}
                  aside={<span className="text-[0.9rem] text-faint">★ {repo.stars}</span>}
                  // BrainOS may back this repository too; then its reviewed commit is the one to install.
                  onSelect={() => void review(repo.repo, pinned(repo.repo))}
                />
              ))}
            </div>
          ) : (
            (community || !error) && (
              <Empty>
                {community ? "No repository on GitHub carries the topic brainos-app yet." : "Searching GitHub…"}
              </Empty>
            )
          ))}

        {tab === "installed" &&
          (installed.length ? (
            <div className="flex flex-col gap-3">
              {installed.map((app, index) => (
                <div key={app.manifest.id} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <Row
                      id={`store.installed.${index}.open`}
                      priority={index === 0 ? 1 : 0}
                      title={app.manifest.name}
                      detail={
                        app.error
                          ? `Could not start: ${app.error}`
                          : `${app.source.repo} @ ${app.source.sha.slice(0, 7)}`
                      }
                      aside={<Badge backed={pinned(app.source.repo) === app.source.sha} />}
                      onSelect={() => !app.error && void openModule(app.manifest.id)}
                    />
                  </div>
                  <FocusButton
                    id={`store.installed.${index}.update`}
                    label="Update"
                    icon={<RefreshCw />}
                    onSelect={() => void review(app.source.repo, pinned(app.source.repo))}
                  />
                  <FocusButton
                    id={`store.installed.${index}.remove`}
                    label="Remove"
                    icon={<Trash2 />}
                    onSelect={() =>
                      void apps.remove(app.manifest.id).then(
                        () => notify("Removed", app.manifest.name, "info"),
                        (cause) => notify("Could not remove", reason(cause), "warning"),
                      )
                    }
                  />
                </div>
              ))}
            </div>
          ) : (
            <Empty>Nothing is installed yet.</Empty>
          ))}
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center text-[1.2rem] text-muted">{children}</div>;
}
