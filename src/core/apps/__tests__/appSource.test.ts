import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBacked, fetchBundle, fetchManifest, iconSrc, MAX_BUNDLE_BYTES, parseRepo, validateManifest } from "../appSource";

const SHA = "a".repeat(40);
const good = { sdk: 1, id: "pomodoro", name: "Pomodoro", entry: "dist/module.js" };
const none = new Map<string, string | null>();

afterEach(() => vi.unstubAllGlobals());

describe("parseRepo", () => {
  it.each([
    ["owner/name", "owner/name"],
    ["https://github.com/owner/name", "owner/name"],
    ["https://github.com/owner/name.git", "owner/name"],
    ["github.com/owner/name/tree/main", "owner/name"],
    ["  owner/na.me-2  ", "owner/na.me-2"],
  ])("accepts %s", (input, repo) => expect(parseRepo(input)).toBe(repo));

  it.each(["", "owner", "https://evil.example/owner/name", "owner/..", "../name", "javascript:alert(1)/x", "a b/c"])(
    "refuses %s",
    (input) => expect(parseRepo(input)).toBeNull(),
  );
});

describe("validateManifest", () => {
  it("keeps the known fields of a good manifest", () => {
    const manifest = validateManifest({ ...good, accent: "#f59e0b", extra: 1 }, "o/r", none);
    expect(manifest).toMatchObject({ ...good, accent: "#f59e0b" });
    expect(manifest).not.toHaveProperty("extra");
  });

  it.each([
    ["a newer sdk", { ...good, sdk: 2 }, "sdk"],
    ["an id with capitals", { ...good, id: "Pomodoro" }, "id"],
    ["a missing name", { ...good, name: " " }, "name"],
    ["an entry that climbs out", { ...good, entry: "../module.js" }, "entry"],
    ["an absolute entry", { ...good, entry: "/module.js" }, "entry"],
    ["an entry that is not JavaScript", { ...good, entry: "dist/module.wasm" }, "entry"],
    ["a percent-encoded climb", { ...good, entry: "%2e%2e/main/x.js" }, "entry"],
    ["an entry with a query", { ...good, entry: "dist/module.js?x=.js" }, "entry"],
    ["something that is not an object", "nope", "brainos.json"],
  ])("refuses %s", (_, raw, word) => expect(() => validateManifest(raw, "o/r", none)).toThrow(word));

  it("refuses the id of a built-in app", () => {
    expect(() => validateManifest({ ...good, id: "settings" }, "o/r", new Map([["settings", null]]))).toThrow("built-in");
  });

  it("refuses an id installed from another repository, but allows the same one", () => {
    const taken = new Map([["pomodoro", "first/repo"]]);
    expect(() => validateManifest(good, "second/repo", taken)).toThrow("first/repo");
    expect(validateManifest(good, "First/Repo", taken).id).toBe("pomodoro");
  });

  it("drops an accent that is not a hex colour", () => {
    expect(validateManifest({ ...good, accent: "red; background:url(x)" }, "o/r", none).accent).toBeUndefined();
  });
});

describe("fetching", () => {
  it("treats a missing official index as an empty one, and skips malformed entries", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    expect(await fetchBacked()).toEqual([]);

    const entry = { repo: "o/r", sha: SHA, id: "x", name: "X", description: "" };
    vi.stubGlobal("fetch", async () => Response.json({ apps: [entry, { repo: "o/r", sha: "main" }, 7] }));
    expect(await fetchBacked()).toEqual([entry]);
  });

  it("refuses a bundle over the size cap", async () => {
    vi.stubGlobal("fetch", async () => new Response("x".repeat(MAX_BUNDLE_BYTES + 1)));
    await expect(fetchBundle("o/r", SHA, "dist/module.js")).rejects.toThrow("5 MB");
  });

  it("fetches only at a commit, never a branch", async () => {
    const fetched = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetched);
    await expect(fetchManifest("o/r", "main", none)).rejects.toThrow("one commit");
    await expect(fetchBundle("o/r/../x", SHA, "dist/module.js")).rejects.toThrow("one commit");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("counts the size cap in bytes, and refuses on the declared length before reading", async () => {
    // 2 bytes each in UTF-8: under the cap in characters, over it in bytes.
    vi.stubGlobal("fetch", async () => new Response("é".repeat(MAX_BUNDLE_BYTES / 2 + 1)));
    await expect(fetchBundle("o/r", SHA, "dist/module.js")).rejects.toThrow("5 MB");

    const body = { arrayBuffer: vi.fn() };
    vi.stubGlobal("fetch", async () =>
      Object.assign(body, { ok: true, status: 200, headers: new Headers({ "content-length": String(MAX_BUNDLE_BYTES + 1) }) }),
    );
    await expect(fetchBundle("o/r", SHA, "dist/module.js")).rejects.toThrow("5 MB");
    expect(body.arrayBuffer).not.toHaveBeenCalled();
  });
});

it("an icon becomes an image address, not markup", () => {
  expect(iconSrc('<svg onload="x()"/>')).toBe("data:image/svg+xml;utf8,%3Csvg%20onload%3D%22x()%22%2F%3E");
});

describe("fetchBacked", () => {
  it.each([
    ["text that is not JSON", () => new Response("not json")],
    ["a body that is not an object", () => Response.json(null)],
  ])("says so for %s", async (_, body) => {
    vi.stubGlobal("fetch", async () => body());
    await expect(fetchBacked()).rejects.toThrow("The official app list is not valid JSON");
  });
});
