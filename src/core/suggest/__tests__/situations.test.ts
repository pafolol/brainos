import { describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION } from "../../agent/sessionState";
import { START, addressOf, parseUrl, replace, step, titleOf, visit, withoutPrivateParts } from "../../../modules/browser/history";
import { parseAddress, parseLinks } from "../../../modules/browser/links";
import {
  parseArchive,
  parseBooks,
  parseDiscussions,
  parseImages,
  parsePictures,
  parseQuestions,
  parseRepositories,
  parseResults,
  parseVideos,
  parseYoutube,
  ASK_TIMEOUT_MS,
  searchWeb,
} from "../../../modules/browser/search";
import { browserMoves, browserSituation } from "../../../modules/browser/situation";
import type { CodeView } from "../../../modules/code/contexts";
import { codeSituation } from "../../../modules/code/situation";
import { tasksMoves, tasksSituation } from "../../../modules/files/reminders/situation";
import { filesMoves, filesSituation } from "../../../modules/files/situation";
import { listMoves, listSituation } from "../../../modules/notes/situation";
import { settingsMoves, settingsSituation } from "../../../modules/settings/situation";
import { homeSituation } from "../../../modules/home/situation";
import { storeMoves, storeSituation } from "../../../modules/store/situation";

const accepts = (moves: { id: string; accepts(arg: string): boolean }[], id: string, arg: string) =>
  moves.find((move) => move.id === id)!.accepts(arg);

describe("what each module tells the model, and what it lets it do", () => {
  it("Browser opens only https pages, and searches only for words", () => {
    const searched: string[] = [];
    const moves = browserMoves(() => undefined, (query) => searched.push(query));
    expect(accepts(moves, "open_url", "https://tauri.app")).toBe(true);
    expect(accepts(moves, "open_url", "http://tauri.app")).toBe(false);
    expect(accepts(moves, "open_url", "javascript:alert(1)")).toBe(false);
    expect(accepts(moves, "open_url", "file:///etc/passwd")).toBe(false);
    expect(accepts(moves, "search", "https://evil.example")).toBe(false);
    moves.find((move) => move.id === "search")!.run("eye tracking");
    expect(searched).toEqual(["eye tracking"]);
    expect(browserSituation(null, [], [], { query: "dogs", titles: ["Dog", "Dog breed"] })).toContain(
      'search results for "dogs": Dog, Dog breed',
    );
    expect(browserSituation("https://tauri.app", [], ["Tauri"])).toContain("Open page: https://tauri.app");
    expect(browserSituation(null, [], ["Tauri"])).toContain("start page");
    expect(browserSituation(null, [], [])).toContain("Most large sites refuse");
    expect(browserSituation(null, [], [], null, true)).not.toContain("Most large sites refuse");
  });

  it("Browser keeps what is private in an address to itself", () => {
    expect(withoutPrivateParts("https://me:secret@a.example/reset?token=abc&q=dogs&utm_source=x#section")).toBe(
      "https://a.example/reset?q=dogs",
    );
    expect(withoutPrivateParts("https://www.youtube.com/watch?v=3-WptTq0_3k&list=PL1&t=42")).toBe(
      "https://www.youtube.com/watch?v=3-WptTq0_3k",
    );
    expect(withoutPrivateParts("https://en.wikipedia.org/wiki/Special:Search?search=dogs")).toBe(
      "https://en.wikipedia.org/wiki/Special:Search?search=dogs",
    );
    expect(withoutPrivateParts("not an address?token=abc")).toBe("not an address");
    const told = browserSituation("https://a.example/inbox?session=abc#mail-7", ["https://b.example/?key=xyz"], []);
    expect(told).toContain("Open page: https://a.example/inbox\n");
    expect(told).toContain("newest first: https://b.example/\n");
    expect(parseUrl("https://a.example")?.hostname).toBe("a.example");
    expect(parseUrl("not an address")).toBeNull();
  });

  it("Browser stops waiting for a site that does not answer", async () => {
    vi.useFakeTimers();
    // Every site hangs until it is told to give up.
    vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    try {
      const done = vi.fn();
      const results = searchWeb("dogs").then((groups) => (done(), groups));
      await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS - 1);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await results).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("Browser reads search results in rank order, nine at most", () => {
    const pages = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        String(900 - i), // keyed by page id, which says nothing about rank
        { title: `Dog breed ${i}`, index: i + 1, extract: i === 0 ? " Bred for work. " : "", description: "A kind of dog" },
      ]),
    );
    const results = parseResults({ query: { pages } });
    expect(results).toHaveLength(12);
    expect(results[0]).toEqual({
      title: "Dog breed 0",
      snippet: "Bred for work.",
      url: "https://en.wikipedia.org/wiki/Dog_breed_0",
      thumbnail: null,
    });
    expect(results[1].snippet).toBe("A kind of dog");
    expect(parseResults({ error: "nope" })).toEqual([]);
    expect(parseResults(null)).toEqual([]);
  });

  it("Browser reads each site's answer, and trusts none of them", () => {
    expect(
      parseVideos({ list: [{ title: "Dogs", url: "https://www.dailymotion.com/video/x1", thumbnail_240_url: "https://t/1", "owner.screenname": "sam", duration: 94 }, { title: 3 }] }),
    ).toEqual([{ title: "Dogs", snippet: "sam · 1:34", url: "https://www.dailymotion.com/video/x1", thumbnail: "https://t/1" }]);
    expect(
      parseImages({ query: { pages: { "9": { title: "File:Two dogs.jpg", index: 2, imageinfo: [{ thumburl: "https://t/2" }] }, "4": { title: "File:A dog.png", index: 1 } } } }),
    ).toEqual([
      { title: "A dog", snippet: "Picture", url: "https://commons.wikimedia.org/wiki/File%3AA_dog.png", thumbnail: null },
      { title: "Two dogs", snippet: "Picture", url: "https://commons.wikimedia.org/wiki/File%3ATwo_dogs.jpg", thumbnail: "https://t/2" },
    ]);
    expect(parseBooks({ docs: [{ key: "/works/OL1W", title: "Dog Man", author_name: ["Dav Pilkey"], first_publish_year: 2015, cover_i: 7 }] })).toEqual([
      {
        title: "Dog Man",
        snippet: "Book by Dav Pilkey, 2015",
        url: "https://openlibrary.org/works/OL1W",
        thumbnail: "https://covers.openlibrary.org/b/id/7-M.jpg",
      },
    ]);
    expect(parseYoutube(JSON.stringify({ id: "3-WptTq0_3k", title: "Dogs at home", channel: "Relax My Dog" }))).toEqual([
      {
        title: "Dogs at home",
        snippet: "Relax My Dog",
        url: "https://www.youtube.com/watch?v=3-WptTq0_3k",
        thumbnail: "https://i.ytimg.com/vi/3-WptTq0_3k/mqdefault.jpg",
      },
    ]);
    // An id that is not an id never becomes part of an address.
    for (const bad of [null, "null", "not json", JSON.stringify({ id: "x&list=evil", title: "t" }), JSON.stringify({ id: "3-WptTq0_3k" })]) {
      expect(parseYoutube(bad)).toEqual([]);
    }
    expect(parseDiscussions({ hits: [{ title: "My dog codes", objectID: "47139675", points: 1106, num_comments: 12 }] })).toEqual([
      { title: "My dog codes", snippet: "1106 points · 12 comments", url: "https://news.ycombinator.com/item?id=47139675", thumbnail: null },
    ]);
    expect(
      parseRepositories({ items: [{ full_name: "a/dogs", html_url: "https://github.com/a/dogs", description: "Dogs", stargazers_count: 7 }, { full_name: "x/y", html_url: "https://evil.example/x" }] }),
    ).toEqual([{ title: "a/dogs", snippet: "Dogs · 7 stars", url: "https://github.com/a/dogs", thumbnail: null }]);
    expect(parseArchive({ response: { docs: [{ identifier: "dogs_1950", title: "Dogs", description: "<p>A  film</p>" }] } })[0]).toMatchObject({
      url: "https://archive.org/details/dogs_1950",
      snippet: "A film",
    });
    expect(
      parsePictures({ results: [{ title: "A cute dog", foreign_landing_url: "https://www.flickr.com/photos/1", thumbnail: "https://t/3", creator: "Chen" }, { title: "x", foreign_landing_url: "javascript:alert(1)" }] }),
    ).toEqual([{ title: "A cute dog", snippet: "Picture by Chen", url: "https://www.flickr.com/photos/1", thumbnail: "https://t/3" }]);
    expect(
      parseQuestions({ items: [{ title: "Why isn&#39;t my dog &quot;sorted&quot;?", link: "https://stackoverflow.com/questions/1/x", score: 12, answer_count: 3 }, { title: "x", link: "https://evil.example" }] }),
    ).toEqual([{ title: 'Why isn\'t my dog "sorted"?', snippet: "12 votes · 3 answers", url: "https://stackoverflow.com/questions/1/x", thumbnail: null }]);
    for (const parse of [parseVideos, parseImages, parseBooks, parseDiscussions, parseRepositories, parseArchive, parsePictures, parseQuestions]) {
      expect(parse(null)).toEqual([]);
      expect(parse({ error: "nope" })).toEqual([]);
    }
  });

  it("Browser goes back and forward like a tab does", () => {
    const page = (url: string) => ({ kind: "page" as const, url });
    let trail = visit(visit(START, page("https://a.example")), page("https://b.example"));
    trail = step(trail, -1);
    expect(addressOf(trail.entries[trail.index])).toBe("a.example");
    expect(step(trail, 1).index).toBe(2);
    // Going somewhere new from the middle drops what lay ahead.
    trail = visit(trail, page("https://c.example"));
    expect(trail.entries.map(addressOf)).toEqual(["", "a.example", "c.example"]);
    expect(step(trail, 1)).toBe(trail);
    expect(step(START, -1)).toBe(START);
    // A redirect keeps the stop and changes its address.
    const redirected = replace(trail, page("https://c.example/home"));
    expect(redirected.entries.map(addressOf)).toEqual(["", "a.example", "c.example/home"]);
    expect(redirected.index).toBe(trail.index);
    expect(titleOf("https://en.wikipedia.org/wiki/Eye_tracking")).toBe("Eye tracking");
    expect(titleOf("https://en.wikipedia.org/wiki/Special:Search?search=dogs")).toBe("Search: dogs");
    expect(titleOf("https://tauri.app")).toBe("tauri.app");
  });

  it("Browser reads a page's links without trusting the page", () => {
    const link = (text: unknown, href = "https://a.example/x") => ({ text, href, x: 10, y: 20, width: 100, height: 30 });
    const links = parseLinks(
      JSON.stringify([link("Read more"), link("  "), link(7), { text: "No box", href: "" }, link("Read more"), link("Sign in", "")]),
    );
    expect(links.map((item) => item.text)).toEqual(["Read more", "Read more", "Sign in"]);
    // Their place in the page's list is kept, gaps and all: that is how the page is told which.
    expect(links.map((item) => item.index)).toEqual([0, 4, 5]);
    // The same link twice is two targets, and reading the page again names them the same.
    expect(new Set(links.map((item) => item.id)).size).toBe(3);
    expect(parseLinks(JSON.stringify([link("Read more")]))[0].id).toBe(links[0].id);
    expect(links[0].rect).toEqual({ left: 10, top: 20, width: 100, height: 30 });
    for (const junk of ["", "not json", "{}", "null", JSON.stringify([null, 3, "x"])]) expect(parseLinks(junk)).toEqual([]);
    // An answer wrapped in a second layer of JSON is still read.
    expect(parseLinks(JSON.stringify(JSON.stringify([link("Home")])))).toHaveLength(1);
    // With the page's own address alongside, which is how a change of page without a load is noticed.
    const page = JSON.stringify({ url: "https://a.example/watch?v=1", links: [link("Home")] });
    expect(parseLinks(page)).toHaveLength(1);
    expect(parseAddress(page)).toBe("https://a.example/watch?v=1");
    expect(parseAddress(JSON.stringify(page))).toBe("https://a.example/watch?v=1");
    for (const junk of ["[]", "not json", "null", '{"url":7}', '{"url":"about:blank"}', '{"url":"javascript:alert(1)"}']) {
      expect(parseAddress(junk)).toBeNull();
    }
  });

  it("Files opens only what the folder lists, or the folder above", () => {
    const listing = {
      path: "/home/me/docs",
      parent: "/home/me",
      entries: [{ name: "a.txt", path: "/home/me/docs/a.txt", isDir: false, size: 1, modified: null }],
    };
    const moves = filesMoves(listing, () => undefined);
    expect(accepts(moves, "open", "/home/me/docs/a.txt")).toBe(true);
    expect(accepts(moves, "open", "/home/me")).toBe(true);
    expect(accepts(moves, "open", "/etc/passwd")).toBe(false);
    expect(filesSituation(listing)).toContain("/home/me/docs/a.txt");
  });

  it("Store opens only apps that are installed, and never installs", () => {
    const installed = [{ id: "pomodoro", name: "Pomodoro" }];
    const moves = storeMoves(installed, () => undefined);
    expect(moves.map((move) => move.id)).toEqual(["open"]);
    expect(accepts(moves, "open", "pomodoro")).toBe(true);
    expect(accepts(moves, "open", "author/other-app")).toBe(false);
    expect(storeSituation("installed", installed)).toContain("pomodoro (Pomodoro)");
    expect(storeSituation("community", [])).toContain("Nothing is installed");
  });

  it("Home names the apps and what was opened", () => {
    const text = homeSituation([{ id: "code", name: "Code", description: "Build pages" }], ["code"], 9);
    expect(text).toContain("code (Code: Build pages)");
    expect(text).toContain("newest first: code");
  });

  it("Code says what is pointed at, and nothing while the assistant is busy", () => {
    const view: CodeView = {
      availability: { available: true, detail: "" } as CodeView["availability"],
      connecting: false,
      agentName: "Agent",
      projectName: "site",
      hasProjects: true,
      hasEarlierSessions: false,
      testCommand: null,
      session: { ...EMPTY_SESSION, status: "tests_failed", lastTest: { passed: false, summary: "2 failed", output: "" } },
    };
    const heading = { id: "code.preview.el.0", tag: "h1", text: "Welcome", selector: "body>h1", rect: { left: 0, top: 0, width: 1, height: 1 } };
    expect(codeSituation(view, [heading], null)).toContain("Checks: 2 failed");
    expect(codeSituation(view, [heading], heading)).toContain('pointing at the <h1> element with the text "Welcome"');
    expect(codeSituation({ ...view, session: { ...view.session, status: "working" } }, [], null)).toBeNull();
    expect(codeSituation({ ...view, projectName: null }, [], null)).toBeNull();
  });

  it("Reminders tells the day's tasks, and adds, ticks and changes day only", () => {
    const lists = [{ id: "l1", name: "Escuela" }];
    const tasks = [
      { id: "t1", title: "Comprar leche", date: "2026-10-05", listId: "l1", category: "Compras" as const, completed: false },
      { id: "t2", title: "Otro día", date: "2026-10-06", listId: "l1", category: "Otro" as const, completed: true },
    ];
    const told = tasksSituation("2026-10-05", lists, tasks, "l1");
    expect(told).toContain('t1 "Comprar leche" (Escuela, not done)');
    expect(told).not.toContain("Otro día");
    expect(tasksSituation("2026-10-07", lists, tasks, "l1")).toContain("No tasks that day yet.");

    const done: string[] = [];
    const moves = tasksMoves(tasks, {
      add: (title) => done.push(`add ${title}`),
      toggle: (id) => done.push(`toggle ${id}`),
      goTo: (date) => done.push(`go ${date}`),
    });
    expect(moves.map((move) => move.id)).toEqual(["add_task", "toggle_task", "go_to_day"]);
    expect(accepts(moves, "add_task", "ab")).toBe(false);
    expect(accepts(moves, "add_task", "x".repeat(81))).toBe(false);
    expect(accepts(moves, "toggle_task", "nobody")).toBe(false);
    expect(accepts(moves, "go_to_day", "2026-02-30")).toBe(false);
    expect(accepts(moves, "go_to_day", "tomorrow")).toBe(false);
    moves[0].run("  Estudiar   biología ");
    moves[1].run("t1");
    moves[2].run("2026-10-06");
    expect(done).toEqual(["add Estudiar biología", "toggle t1", "go 2026-10-06"]);
  });

  it("Notes opens only notes that are listed and can be read", () => {
    const notes = [
      { name: "a.board.json", title: "Trip plan", nodes: 3 },
      { name: "b.board.json", title: "b", nodes: 0, error: "The note has no title" },
    ];
    expect(listSituation(notes)).toContain('a.board.json "Trip plan" (3 shapes)');
    expect(listSituation(notes)).not.toContain("b.board.json");
    expect(listSituation([])).toContain("There are no notes yet.");

    const done: string[] = [];
    const moves = listMoves(notes, { open: (name) => done.push(name), create: () => done.push("new") });
    expect(accepts(moves, "open_note", "a.board.json")).toBe(true);
    expect(accepts(moves, "open_note", "b.board.json")).toBe(false);
    expect(accepts(moves, "open_note", "../etc/passwd")).toBe(false);
    moves.find((move) => move.id === "new_note")!.run("");
    expect(done).toEqual(["new"]);
  });

  it("Settings says what is not set up, and opens only another section", () => {
    const told = settingsSituation({
      section: "appearance",
      eyeTracking: "off",
      bci: "on, but no decoder is connected",
      sound: "muted",
      agent: "not available",
      hiddenApps: 2,
    });
    expect(told).toContain("Open section: Appearance.");
    expect(told).toContain("Eye tracking: off. BCI: on, but no decoder is connected.");
    expect(told).toContain("2 apps are hidden");

    const opened: string[] = [];
    const moves = settingsMoves("appearance", (id) => opened.push(id));
    expect(accepts(moves, "open_section", "eye")).toBe(true);
    expect(accepts(moves, "open_section", "appearance")).toBe(false);
    expect(accepts(moves, "open_section", "nowhere")).toBe(false);
    moves[0].run("bci");
    expect(opened).toEqual(["bci"]);
  });
});
