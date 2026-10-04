#!/usr/bin/env node
/**
 * Send commands and signals to a running BrainOS, without any hardware.
 *
 *   node scripts/send.mjs MOVE_RIGHT
 *   node scripts/send.mjs OPEN code
 *   node scripts/send.mjs FOCUS brain SELECT          several in one go
 *   node scripts/send.mjs TEXT "hello"
 *   node scripts/send.mjs gaze 0.52 0.31 0.94         normalised x y [confidence]
 *   node scripts/send.mjs ssvep W 0.9                  N, W, S or E [confidence]
 *   node scripts/send.mjs ssvep 10hz 0.9               the frequency the decoder found
 *   node scripts/send.mjs look code.preview.el.0      simulated gaze onto a target
 *   node scripts/send.mjs ssvep context-action-2 0.92  the same slot, by target id
 *   node scripts/send.mjs ACTIVATE context-action-1   run an action in place
 *   node scripts/send.mjs state                       print targets, focus, module
 *   node scripts/send.mjs listen                      print everything BrainOS emits
 *   node scripts/send.mjs '{"type":"OPEN","target":"files"}'   raw JSON
 *
 * Options: --url ws://127.0.0.1:8765   --delay 400 (ms between messages)
 */
import WebSocket from "ws";

const args = process.argv.slice(2);
let url = process.env.BRAINOS_WS_URL ?? "ws://127.0.0.1:8765";
let delay = 350;
const words = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--url") url = args[++i];
  else if (args[i] === "--delay") delay = Number(args[++i]);
  else words.push(args[i]);
}

const WITH_TARGET = new Set(["FOCUS", "OPEN", "ACTIVATE"]);
const BARE = new Set(["MOVE_UP", "MOVE_DOWN", "MOVE_LEFT", "MOVE_RIGHT", "SELECT", "BACK", "HOME"]);
const number = (text) => (text !== undefined && text !== "" && !Number.isNaN(Number(text)) ? Number(text) : undefined);

/** Turns the argument list into protocol messages. */
function parse(tokens) {
  const messages = [];
  let listen = false;
  const queue = [...tokens];
  while (queue.length) {
    const token = queue.shift();
    const upper = token.toUpperCase();
    if (token.startsWith("{") || token.startsWith("[")) messages.push(JSON.parse(token));
    else if (upper === "LISTEN") listen = true;
    else if (upper === "STATE") {
      messages.push({ request: "state" });
      listen = "once";
    } else if (upper === "GAZE") {
      const [x, y] = [number(queue.shift()), number(queue.shift())];
      const confidence = number(queue[0]) !== undefined ? number(queue.shift()) : 0.95;
      if (x === undefined || y === undefined) throw new Error("gaze needs x and y between 0 and 1");
      messages.push({ signal: "gaze", x, y, confidence });
    } else if (upper === "LOOK") {
      const target = queue.shift();
      if (!target) throw new Error("look needs a target id");
      messages.push({ simulate: "gaze", target });
    } else if (upper === "SSVEP") {
      // What was detected: a compass point (N W S E), "10hz", or a target id.
      const what = queue.shift();
      const confidence = number(queue[0]) !== undefined ? number(queue.shift()) : 0.9;
      if (!what) throw new Error("ssvep needs N, W, S or E, a frequency like 10hz, or a target id");
      const hertz = /^(\d+(?:\.\d+)?)hz$/i.exec(what);
      if (hertz) messages.push({ signal: "ssvep", frequency: Number(hertz[1]), confidence });
      else if (/^[nwse]$/i.test(what)) messages.push({ signal: "ssvep", position: what.toUpperCase(), confidence });
      else messages.push({ signal: "ssvep", target: what, confidence });
    } else if (WITH_TARGET.has(upper)) {
      const target = queue.shift();
      if (!target) throw new Error(`${upper} needs a target`);
      messages.push({ type: upper, target });
    } else if (upper === "CLOSE") {
      const next = queue[0];
      const hasTarget = next && !BARE.has(next.toUpperCase()) && !WITH_TARGET.has(next.toUpperCase());
      messages.push(hasTarget ? { type: "CLOSE", target: queue.shift() } : { type: "CLOSE" });
    } else if (upper === "TEXT") messages.push({ type: "TEXT", value: queue.shift() ?? "" });
    else if (upper === "SYSTEM") messages.push({ type: "SYSTEM", action: queue.shift() });
    else if (BARE.has(upper)) messages.push({ type: upper });
    else throw new Error(`Unknown command "${token}"`);
  }
  return { messages, listen };
}

let plan;
try {
  plan = parse(words);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (plan.messages.length === 0 && !plan.listen) {
  console.error("Nothing to send. Example: node scripts/send.mjs OPEN code");
  process.exit(2);
}

const socket = new WebSocket(url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

socket.on("error", (error) => {
  console.error(`Could not reach BrainOS at ${url}: ${error.message}`);
  console.error("Start the desktop app, or `npm run relay` when using the browser preview.");
  process.exit(1);
});

socket.on("message", (data) => {
  const text = data.toString();
  if (plan.listen === "once") {
    const message = JSON.parse(text);
    if (message.event !== "state") return;
    console.log(JSON.stringify(message, null, 2));
    socket.close();
  } else {
    console.log(`< ${text}`);
  }
});

socket.on("open", async () => {
  for (const [index, message] of plan.messages.entries()) {
    if (index > 0) await sleep(delay);
    socket.send(JSON.stringify(message));
    if (plan.listen !== "once") console.log(`> ${JSON.stringify(message)}`);
  }
  if (plan.listen === true) return;
  // Give replies (state, errors) a moment to arrive before leaving.
  await sleep(plan.listen === "once" ? 1500 : 400);
  socket.close();
});
