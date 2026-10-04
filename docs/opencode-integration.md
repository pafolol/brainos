# OpenCode as the BrainOS coding agent

Investigated on 2026-10-03 against the official docs (opencode.ai/docs: server,
SDK, CLI, permissions), the OpenAPI spec served by the binary itself, and by
driving a real server. Installed version on the development machine: **1.14.46**
(latest on npm at the time: 1.18.34). Where the docs and the binary disagree,
this document says so; everything under "verified" was observed, not read.

**Verdict: yes, OpenCode is a good backend for BrainOS, and it is integrated.**
It runs headlessly, has a documented HTTP API with streaming events, and gave
us every operation the Code module needs. The main cost is that its API moves
quickly, so the adapter needs a version check and a recorded-stream test,
both of which exist.

## What OpenCode exposes

| Surface | What it is | Use for BrainOS |
|---|---|---|
| `opencode serve` | Headless HTTP server, default `127.0.0.1:4096`, OpenAPI 3.1 spec at `/doc` | **Used.** |
| `@opencode-ai/sdk` | Typed JS client generated from that spec; can also start the server | Not used (see below) |
| `opencode run "…" --format json` | One-shot CLI, JSON events on stdout, `--session` / `--continue`, `--attach <url>` | Fallback only |
| `opencode acp` | Agent Client Protocol over stdin/stdout (nd-JSON) | Future option |
| `opencode web` / TUI | Browser and terminal front ends to the same server | Not relevant |

Answers to the questions we set out with:

| Question | Answer | How we know |
|---|---|---|
| Runs headlessly? | Yes, `opencode serve` | verified |
| API / SDK / events? | HTTP + SSE, OpenAPI spec, JS SDK, ACP, JSON CLI | verified (HTTP, SSE), docs (SDK, ACP) |
| Start or attach to a session? | Both. `POST /session` creates; any existing session id can be used again | verified |
| Send tasks programmatically? | `POST /session/{id}/prompt_async` (returns 204 at once) or `/message` (blocks until done) | verified |
| Streaming output? | SSE. Text and reasoning arrive as `message.part.delta` | verified |
| Inspect tool calls, edits, commands? | Yes. Tool parts carry tool name, input, state (`pending` → `running` → `completed`/`error`), output; `file.edited` and `session.diff` report changes | verified |
| Approve / reject actions? | Yes. `permission.asked` event, answered with `POST /permission/{id}/reply` (`once` / `always` / `reject`) | verified |
| Diffs? | `GET /session/{id}/diff` returns per-file unified patches with addition/deletion counts | verified |
| Choose the working directory? | Per request, with `?directory=<absolute path>`. One server serves any number of projects | verified |
| Sessions persist? | Yes, in OpenCode's own database; `GET /session?directory=` lists them, messages can be re-read | verified |
| Uses the user's providers and config? | Yes. It reads `~/.config/opencode` and stored credentials; `GET /provider` lists connected providers and models | verified |
| Undo? | `POST /session/{id}/revert {messageID}` restores files to before that message; `/unrevert` redoes | verified |
| Run a command ourselves? | `POST /session/{id}/shell {agent, command}` | verified |
| Model per task? | `model: {providerID, modelID}` in the prompt body | verified |
| Plan without editing? | Built-in `plan` agent (read-only) next to `build`; chosen per prompt with `agent` | verified |
| Licence | MIT | npm metadata / repository |
| Windows and macOS | Windows verified. macOS is supported upstream; not run here | verified / docs |

### Things the docs get wrong for 1.14.46 (verified)

These cost time and will bite anyone integrating from the docs alone:

1. **Events arrive on `/global/event`, not `/event`.** `/event?directory=…`
   delivered only `server.connected` and nothing else. The global stream
   wraps each event as `{ directory, project, payload }`.
2. **Permission replies go to `POST /permission/{requestID}/reply`** with
   `{ reply }`. The documented `POST /session/{id}/permissions/{permissionID}`
   with `{ response }` still exists but is the legacy route.
3. **"Always" outlives the session.** The docs say an `always` reply covers
   the current session. In practice it stayed in force for later sessions in
   the same project until the server was restarted.
4. **`/shell` reports no exit code.** Commands the agent runs carry
   `metadata.exit`; commands run through `/shell` do not. BrainOS appends
   `; echo __BRAINOS_EXIT__$?` and parses it.
5. **A missing file reads as empty text**, not as an error (`GET /file/content`).
6. **Sessions can ask questions** (`question.asked`, answered at
   `/question/{id}/reply`), which the server docs do not list.

## Best integration option

**Talk to `opencode serve` over HTTP + SSE, directly from the webview, with a
small hand-written client behind the `CodingAgent` interface.**

```
BrainOS Code module (React)
        ↓  never touches the agent
AgentController  ── session reducer ──> agent store ──> UI + contextual actions
        ↓
CodingAgent interface              src/core/agent/types.ts
        ↓
OpenCodeAgent                      src/core/agent/opencode/OpenCodeAgent.ts
   └─ OpenCodeEventMapper          provider events -> BrainOS AgentEvents
        ↓  HTTP + SSE on 127.0.0.1:4096
opencode serve                     started by BrainOS if not already running
        ↓
project files, shell, the user's model providers
```

Why this shape:

- **No bridge needed.** The server's default CORS policy already allows
  `http://localhost:*`, `http://127.0.0.1:*`, `tauri://localhost` and
  `http://tauri.localhost` (verified with preflight requests), and rejects
  other origins. The webview can call it directly in dev and in a packaged
  build.
- **Rust stays a capability, not product logic.** The only native piece is
  "start this allowlisted program and stop it when BrainOS exits"
  (`src-tauri/src/services.rs`). BrainOS first tries to attach; it starts a
  server only when nothing answers.
- **Hand-written client instead of the SDK.** The adapter uses about fifteen
  endpoints. A 300-line client keeps the dependency out of the bundle and,
  more importantly, kept working when the SDK-documented routes turned out
  to be stale for the installed version. If OpenCode stabilises, swapping in
  `@opencode-ai/sdk` is confined to one file.

## Alternative integration options

| Option | When it would be better | Why it is not the default |
|---|---|---|
| `@opencode-ai/sdk` | Once the API is stable and we want generated types | Tracks the latest server; mismatches with the installed binary surface as runtime errors rather than type errors |
| `opencode run --format json` as a subprocess | No server allowed, or one-shot batch tasks | No approvals mid-run, a process per task, needs Rust to pipe stdout, slower start. It works, but gives up exactly the interactive control BrainOS is about |
| ACP (`opencode acp`) | If BrainOS should speak one protocol to many agents (ACP adapters exist for several other coding agents; not verified here) | Stdio only, so it needs a native bridge; less direct access to diffs and revert. **The most interesting long-term alternative**: an `AcpAgent` adapter would cover several agents at once |
| Embedding OpenCode as a library | Never, at present | Not offered as a stable embedding API |

## Limitations

- **Diff and undo need git.** OpenCode snapshots through git; a project that
  is not a repository gets no diff and no revert. `npm run sample` creates a
  repository for this reason.
- **Undo is per task, not per file.** `revert` goes back to before a message.
  "Undo" in BrainOS means "undo the last task".
- **The preview runs no scripts.** BrainOS renders `index.html` in a
  sandboxed frame without script execution so that agent-written code cannot
  reach the shell. Static pages preview faithfully; apps that need a dev
  server do not preview yet.
- **One page.** The preview and element picking look at `index.html` only.
- **Model availability is the user's problem, surfaced honestly.** On the
  development machine the configured default model never answered, the free
  tier demanded a newer OpenCode, and a ChatGPT-account provider rejected
  most model ids. BrainOS shows these as agent errors with Retry and Change
  model. Nothing in BrainOS can fix a provider.
- **No authentication is configured.** The server binds to localhost. If it
  is ever exposed, set `OPENCODE_SERVER_PASSWORD` and teach the adapter basic
  auth.

## Risks

| Risk | Likelihood | Mitigation in place |
|---|---|---|
| API changes between versions (it already differs from the docs) | High | All OpenCode knowledge is in two files. `mapper.test.ts` replays a recorded real event stream; `npm run test:live` runs the adapter against the installed binary. Re-record the fixture when upgrading. |
| Event semantics drift (e.g. duplicate `session.diff`) | Medium | Found one such case already (a repeated diff was wiping the test result); the reducer now treats repeated summaries as no-ops, with a test |
| "Always allow" being broader than expected | Medium | Documented above. BrainOS's "Ask before running commands" is a per-session rule, not a global config change |
| Agent runs something destructive | Inherent | Optional approval gate for shell commands; project-scoped working directory; undo. Not a sandbox |
| Provider outage or quota | Medium | Surfaced as an `error` event with Retry / Change model / mock agent |
| Upstream project direction | Low to medium | The `CodingAgent` interface is the seam. A second adapter (ACP, or another agent) does not touch the Code module |

## Recommended architecture

Keep what is built:

1. **`CodingAgent`** (`src/core/agent/types.ts`): connect, list projects and
   sessions, start/continue a session, send a task (build or plan), respond
   to a request, cancel, run tests, get changes, undo, read a file, subscribe.
2. **`AgentEvent`**: `session_started`, `thinking`, `message`, `tool_started`,
   `tool_finished`, `file_read`, `file_changed`, `command_started`,
   `command_output`, `command_finished`, `test_started`, `test_result`,
   `error`, `waiting_for_user`, `completed`, `cancelled`. The UI and the
   contextual actions depend on these and nothing provider-specific.
3. **`reduceSession`** turns events into a status (`idle`, `working`,
   `waiting`, `plan_ready`, `changed`, `tests_passed`, `tests_failed`,
   `answered`, `error`). **Contextual actions are a pure function of that
   status** (`src/modules/code/contexts.ts`).
4. **Adapters**: `OpenCodeAgent` (real), `MockCodingAgent` (scripted, edits
   an in-memory project; for offline work and tests). Next candidates:
   `AcpAgent`, then direct adapters for other agents if ACP is not enough.

Event mapping, for reference:

| OpenCode | BrainOS |
|---|---|
| `message.part.updated` (text), `message.part.delta` | `message` (streamed; user vs assistant from `message.updated`) |
| `message.part.updated` (reasoning) | `thinking` |
| tool part `running` / `completed` / `error` | `tool_started` / `tool_finished` |
| tool `read` completed | `file_read` |
| tool `edit` / `write` / `apply_patch` completed, `session.diff` | `file_changed` |
| tool `bash` | `command_started` / `command_output` / `command_finished` |
| tool `bash` whose command is a test runner | `test_started` / `test_result` |
| `permission.asked`, `question.asked` | `waiting_for_user` |
| `session.error` | `error` (`MessageAbortedError` → `cancelled`) |
| `session.idle` after a turn BrainOS started | `completed` (or `cancelled`) |

## Minimal proof of concept

Implemented and exercised end to end:

```bash
npm run sample        # ~/BrainOS/projects/hello-site (one page, tests, git)
npm run app           # BrainOS starts `opencode serve` itself if needed
                      # (browser preview: run `npm run agent` first)
```

In BrainOS: open **Code** → the project is selected → pick a working model
with **Model** → choose "Change the heading to BrainOS". The agent reads and
edits `index.html` on disk; the status island says what it is doing in plain words, the
preview updates, and the action bar moves through
`Status / Stop / Details / Background` → `Accept / Test / Modify / Undo`.
**Test** runs `npm test` for real; **Undo** restores the file.

Automated:

- `npm test` — 95 unit tests, including the recorded OpenCode stream.
- `npm run test:live` — the adapter against a real server and model
  (`OPENCODE_URL`, `OPENCODE_MODEL`): asks permission, edits the file,
  reads the diff, runs tests, replays history, undoes, handles a provider
  error, cancels a running task.
