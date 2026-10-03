#!/usr/bin/env node
/**
 * Development relay for running BrainOS in a browser (`npm run dev`).
 *
 * The desktop app hosts its own WebSocket server in Rust. A browser tab
 * cannot, so this script takes that role: BrainOS connects as the "shell",
 * controllers connect normally, and frames are forwarded between the two.
 * Controllers see exactly what they would see from the desktop app.
 *
 *   node scripts/relay.mjs [port]
 */
import { WebSocketServer } from "ws";

const port = Number(process.argv[2] ?? process.env.BRAINOS_WS_PORT ?? 8765);
const server = new WebSocketServer({ host: "127.0.0.1", port });

const shells = new Set();
const controllers = new Set();

function reportControllers() {
  const frame = JSON.stringify({ relay: { clients: controllers.size } });
  for (const shell of shells) shell.send(frame);
}

server.on("connection", (socket, request) => {
  const isShell = new URL(request.url ?? "/", "ws://localhost").searchParams.get("role") === "shell";
  const peers = isShell ? shells : controllers;
  const others = isShell ? controllers : shells;
  peers.add(socket);
  console.log(`${isShell ? "shell" : "controller"} connected (${shells.size} shell, ${controllers.size} controller)`);
  reportControllers();

  socket.on("message", (data, isBinary) => {
    if (isBinary) return;
    const text = data.toString();
    for (const other of others) other.send(text);
  });

  socket.on("close", () => {
    peers.delete(socket);
    console.log(`${isShell ? "shell" : "controller"} disconnected`);
    reportControllers();
  });
  socket.on("error", () => socket.close());
});

server.on("listening", () => console.log(`BrainOS dev relay on ws://127.0.0.1:${port}`));
server.on("error", (error) => {
  console.error(`Relay could not start: ${error.message}`);
  process.exit(1);
});
