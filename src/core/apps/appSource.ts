/**
 * Where apps come from: GitHub, and nowhere else.
 *
 * An app is a repository at one commit. Everything is fetched by that
 * commit's SHA, so what the user agreed to install is what runs. Nothing here
 * runs app code; see `installed.ts`.
 */
import type { AppManifest, BackedApp, CommunityRepo } from "./types";

export const BACKED_INDEX = "https://raw.githubusercontent.com/Emidolo/brainos-apps/main/index.json";
export const COMMUNITY_TOPIC = "brainos-app";
export const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/;
const ENTRY = /^[A-Za-z0-9._\/-]+$/;

/** `owner/name` from what the user typed or pasted, or null when it is not a GitHub repository. */
export function parseRepo(input: string): string | null {
  const match = REPO.exec(input.trim());
  if (!match) return null;
  const name = match[2].replace(/\.git$/, "");
  if (!name || /^\.+$/.test(name)) return null;
  return `${match[1]}/${name}`;
}

/** An app's icon as an image address. An image cannot run script; inline SVG can. */
export function iconSrc(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

/**
 * Checks a `brainos.json` and returns only the fields BrainOS knows.
 * `taken` maps an id in use to the repository it came from; null is a
 * built-in app, whose id no installed app may take.
 */
export function validateManifest(raw: unknown, repo: string, taken: ReadonlyMap<string, string | null>): AppManifest {
  if (typeof raw !== "object" || raw === null) throw new Error("brainos.json is not an object");
  const m = raw as Record<string, unknown>;
  if (m.sdk !== 1) throw new Error('This app was made for a different BrainOS ("sdk" must be 1)');

  const id = text(m.id, 64);
  if (!id || !ID.test(id)) throw new Error('"id" must be lowercase letters, digits and dashes');
  if (taken.has(id)) {
    const owner = taken.get(id);
    if (owner == null) throw new Error(`"${id}" is the id of a built-in app`);
    if (owner.toLowerCase() !== repo.toLowerCase()) throw new Error(`"${id}" is already installed from ${owner}`);
  }

  const name = text(m.name, 60)?.trim();
  if (!name) throw new Error('"name" is missing');

  const entry = text(m.entry, 200);
  const parts = entry?.split("/") ?? [];
  if (!entry || !entry.endsWith(".js") || entry.includes("\\") || !ENTRY.test(entry) || parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new Error('"entry" must be a relative path to a .js file inside the repository');
  }

  return {
    sdk: 1,
    id,
    name,
    entry,
    description: text(m.description, 200),
    version: text(m.version, 20),
    // Ends up in a CSS variable, so only a plain hex colour is let through.
    accent: typeof m.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(m.accent) ? m.accent : undefined,
    icon: text(m.icon, 20_000),
    permissions: Array.isArray(m.permissions)
      ? m.permissions.filter((p): p is string => typeof p === "string" && p.length <= 40).slice(0, 20)
      : undefined,
  };
}

async function get(url: string, what: string, accept?: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, accept ? { headers: { Accept: accept } } : undefined);
  } catch {
    throw new Error("GitHub cannot be reached. Check the connection and try again.");
  }
  if (response.status === 403 || response.status === 429) {
    throw new Error("GitHub is rate-limiting requests, try again in a minute");
  }
  if (response.status === 404) throw new Error(`${what} was not found`);
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${what}`);
  return response;
}

function raw(repo: string, sha: string, path: string): string {
  if (!SHA.test(sha) || parseRepo(repo) !== repo) throw new Error("Apps are fetched from a GitHub repository at one commit");
  return `https://raw.githubusercontent.com/${repo}/${sha}/${path}`;
}

/** The commit a branch or tag points at right now; the default branch when no ref is given. */
export async function resolveSha(repo: string, ref = "HEAD"): Promise<string> {
  const response = await get(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`,
    `The repository ${repo}`,
    "application/vnd.github.sha",
  );
  const sha = (await response.text()).trim();
  if (!SHA.test(sha)) throw new Error(`GitHub did not name a commit for ${repo}`);
  return sha;
}

export async function fetchManifest(
  repo: string,
  sha: string,
  taken: ReadonlyMap<string, string | null>,
): Promise<AppManifest> {
  const response = await get(raw(repo, sha, "brainos.json"), `brainos.json in ${repo}`);
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error("brainos.json is not valid JSON");
  }
  return validateManifest(json, repo, taken);
}

export async function fetchBundle(repo: string, sha: string, entry: string): Promise<string> {
  const response = await get(raw(repo, sha, entry), `${entry} in ${repo}`);
  const tooLarge = new Error("The app is larger than 5 MB");
  if (Number(response.headers.get("content-length")) > MAX_BUNDLE_BYTES) throw tooLarge;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_BUNDLE_BYTES) throw tooLarge;
  return new TextDecoder().decode(bytes);
}

/** The body as an object; anything else is reported as `unreadable`, never as a raw parse error. */
async function readObject(response: Response, unreadable: string): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(unreadable);
  }
  if (typeof body !== "object" || body === null) throw new Error(unreadable);
  return body as Record<string, unknown>;
}

/** The apps BrainOS backs. A missing index is an empty one, not an error. */
export async function fetchBacked(): Promise<BackedApp[]> {
  let response: Response;
  try {
    response = await get(BACKED_INDEX, "The official app list");
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("was not found")) return [];
    throw error;
  }
  const body = await readObject(response, "The official app list is not valid JSON");
  return (Array.isArray(body.apps) ? body.apps : []).flatMap((entry) => {
    const e = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const repo = typeof e.repo === "string" ? parseRepo(e.repo) : null;
    if (!repo || typeof e.sha !== "string" || !SHA.test(e.sha) || typeof e.id !== "string" || typeof e.name !== "string") {
      return [];
    }
    return [{ repo, sha: e.sha, id: e.id, name: e.name, description: text(e.description, 200) ?? "" }];
  });
}

let community: CommunityRepo[] | null = null;

/**
 * Repositories carrying the community topic. Unauthenticated search allows
 * about ten requests a minute, so the answer is kept for the session.
 */
export async function searchCommunity(refresh = false): Promise<CommunityRepo[]> {
  if (community && !refresh) return community;
  const response = await get(
    `https://api.github.com/search/repositories?q=topic:${COMMUNITY_TOPIC}&sort=stars&per_page=50`,
    "The community app search",
  );
  const body = (await readObject(response, "GitHub's search answer could not be read")) as {
    items?: { full_name: string; description: string | null; stargazers_count: number }[];
  };
  community = (body.items ?? []).map((item) => ({
    repo: item.full_name,
    description: item.description ?? "",
    stars: item.stargazers_count,
  }));
  return community;
}
