#!/usr/bin/env node
/**
 * Creates a small project for the Code module's agent to work on:
 *
 *   ~/BrainOS/projects/hello-site
 *
 * One self-contained index.html (so BrainOS can preview it), a test script,
 * and a git repository — the agent's diff and undo rely on git.
 *
 *   node scripts/create-sample-project.mjs [--force]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(homedir(), "BrainOS", "projects");
const dir = join(root, "hello-site");
const force = process.argv.includes("--force");

if (existsSync(dir)) {
  if (!force) {
    console.log(`${dir} already exists. Use --force to recreate it.`);
    process.exit(0);
  }
  rmSync(dir, { recursive: true, force: true });
}
mkdirSync(dir, { recursive: true });

const files = {
  "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Hello Site</title>
    <style>
      :root { --ink: #10131c; --paper: #f6f4ef; --accent: #3b5bdb; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; color: var(--ink); background: var(--paper); }
      nav { display: flex; justify-content: space-between; align-items: center; padding: 20px 48px; }
      nav .brand { font-weight: 700; }
      nav .links a { margin-left: 24px; color: inherit; text-decoration: none; }
      .hero { padding: 72px 48px 56px; }
      .hero h1 { margin: 0 0 16px; font-size: 56px; line-height: 1.05; }
      .hero p { margin: 0 0 28px; max-width: 46ch; font-size: 20px; line-height: 1.5; }
      .button { display: inline-block; padding: 14px 22px; border-radius: 10px; background: var(--accent); color: white; text-decoration: none; font-weight: 600; }
      .features { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; padding: 0 48px 56px; }
      .card { padding: 22px; border-radius: 14px; background: white; }
      .card h2 { margin: 0 0 8px; font-size: 20px; }
      .card p { margin: 0; line-height: 1.5; }
      footer { padding: 24px 48px; color: #5d6373; }
    </style>
  </head>
  <body>
    <nav>
      <span class="brand">Hello Site</span>
      <span class="links"><a href="#features">Features</a><a href="#contact">Contact</a></span>
    </nav>
    <section class="hero">
      <h1>Hello World</h1>
      <p>A tiny page for trying out an AI coding agent. Ask it to change anything you see here.</p>
      <a class="button" href="#features">Get started</a>
    </section>
    <section class="features" id="features">
      <div class="card"><h2>Fast</h2><p>One file, no build step.</p></div>
      <div class="card"><h2>Simple</h2><p>Plain HTML and CSS.</p></div>
      <div class="card"><h2>Yours</h2><p>Change it however you like.</p></div>
    </section>
    <footer id="contact">Made with an agent.</footer>
  </body>
</html>
`,
  "test.mjs": `// Minimal checks so the agent has something to run: \`npm test\`.
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const checks = [
  ["has a doctype", /^<!doctype html>/i.test(html)],
  ["has exactly one h1", (html.match(/<h1[\\s>]/g) ?? []).length === 1],
  ["has a title", /<title>[^<]+<\\/title>/.test(html)],
  ["has a nav", /<nav[\\s>]/.test(html)],
  ["closes the html element", /<\\/html>\\s*$/.test(html)],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(\`\${ok ? "ok  " : "FAIL"} \${name}\`);
  if (!ok) failed++;
}
console.log(\`\\n\${checks.length - failed} passed, \${failed} failed\`);
process.exit(failed ? 1 : 0);
`,
  "package.json": `${JSON.stringify(
    { name: "hello-site", private: true, type: "module", scripts: { test: "node test.mjs" } },
    null,
    2,
  )}\n`,
  "README.md": "# hello-site\n\nA one-page site used as a playground for the BrainOS coding agent.\n\n`npm test` runs the checks in `test.mjs`.\n",
};

for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);

const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
try {
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=BrainOS", "-c", "user.email=brainos@localhost", "commit", "-q", "-m", "Initial page");
} catch {
  console.warn("git is not available; the agent's diff and undo need a git repository.");
}

console.log(`Created ${dir}`);
