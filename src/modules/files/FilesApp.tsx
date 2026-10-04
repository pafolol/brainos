import { ArrowUp, File, Folder, Home } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FocusButton } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { pushBackHandler } from "../../core/shell/shell";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { system, type DirectoryListing, type FileEntry } from "../../core/system";
import { notify } from "../../stores/notificationStore";
import { filesMoves, filesSituation } from "./situation";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function formatDate(ms: number | null): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function FilesApp() {
  const [listing, setListing] = useState<DirectoryListing | null>(null);

  const load = useCallback((path?: string) => {
    void system.listDirectory(path).then(setListing);
  }, []);

  useEffect(() => load(), [load]);

  // Back climbs to the parent folder before leaving the app.
  const parent = listing?.parent ?? null;
  useEffect(() => {
    if (!parent) return;
    return pushBackHandler(() => {
      load(parent);
      return true;
    });
  }, [parent, load]);

  const open = async (entry: FileEntry) => {
    if (entry.isDir) {
      load(entry.path);
      return;
    }
    const opened = await system.openFile(entry.path);
    if (opened) notify("Opened", entry.name, "success");
    else notify("Preview only", "Files open in their own app in the desktop build", "info");
  };

  useSuggestedContext(
    "files.suggestions",
    "Worth opening",
    listing && {
      text: filesSituation(listing),
      moves: filesMoves(listing, (path) => {
        const entry = listing.entries.find((item) => item.path === path);
        if (entry) void open(entry);
        else load(path);
      }),
    },
  );

  if (!listing) return null;

  return (
    <div className="flex h-full flex-col gap-[1.2rem]">
      <div className="flex flex-none items-center gap-3">
        <FocusButton id="files.home" label="Home" icon={<Home />} onSelect={() => load()} />
        <FocusButton
          id="files.up"
          label="Up"
          icon={<ArrowUp />}
          disabled={!listing.parent}
          onSelect={() => listing.parent && load(listing.parent)}
        />
        <div className="panel flex min-h-[3.4rem] min-w-0 flex-1 items-center px-5 font-mono text-[1rem] text-muted">
          <span className="truncate">{listing.path}</span>
        </div>
        <span className="text-[0.95rem] text-faint">
          {listing.entries.length} items{listing.mock ? ", sample data" : ""}
        </span>
      </div>

      <div className="scroll-y min-h-0 flex-1 p-2">
        {listing.entries.length === 0 ? (
          <div className="grid h-full place-items-center text-[1.2rem] text-muted">This folder is empty.</div>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            {listing.entries.map((entry, index) => (
              <Focusable
                // Paths contain separators and spaces; ids stay simple and stable per listing.
                key={entry.path}
                id={`files.entry.${index}`}
                priority={index === 0 ? 1 : 0}
                onSelect={() => void open(entry)}
                className="fx-ring panel flex items-center gap-4 !rounded-[1.1rem] px-5 py-4"
              >
                <span
                  className={`grid size-[3rem] flex-none place-items-center rounded-xl ${
                    entry.isDir ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]" : "bg-panel-strong text-muted"
                  }`}
                >
                  {entry.isDir ? <Folder className="size-[1.5rem]" /> : <File className="size-[1.5rem]" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[1.12rem] font-semibold text-text">{entry.name}</span>
                  <span className="block truncate text-[0.9rem] text-muted">
                    {entry.isDir ? "Folder" : formatSize(entry.size)}
                    {entry.modified ? `, ${formatDate(entry.modified)}` : ""}
                  </span>
                </span>
              </Focusable>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
