import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CommandTransport, TransportStatus } from "./transport";

interface NativeSocketStatus {
  listening: boolean;
  port: number;
  clients: number;
  error: string | null;
}

function toStatus(native: NativeSocketStatus): TransportStatus {
  const state = native.error ? "error" : native.clients > 0 ? "connected" : native.listening ? "listening" : "offline";
  return {
    state,
    transport: "native websocket",
    clients: native.clients,
    endpoint: native.listening ? `ws://127.0.0.1:${native.port}` : undefined,
    error: native.error ?? undefined,
  };
}

/**
 * Desktop transport: the Rust side hosts the WebSocket server on localhost
 * and relays frames to and from the webview as Tauri events.
 */
export class TauriSocketTransport implements CommandTransport {
  private unlisten: UnlistenFn[] = [];
  private stopped = false;

  start(handlers: { onMessage: (text: string) => void; onStatus: (status: TransportStatus) => void }): void {
    this.stopped = false;
    const subscribe = async () => {
      const subscriptions = await Promise.all([
        listen<string>("brainos://inbound", (event) => handlers.onMessage(event.payload)),
        listen<NativeSocketStatus>("brainos://socket-status", (event) => handlers.onStatus(toStatus(event.payload))),
      ]);
      if (this.stopped) subscriptions.forEach((off) => off());
      else this.unlisten = subscriptions;
      handlers.onStatus(toStatus(await invoke<NativeSocketStatus>("socket_status")));
    };
    subscribe().catch((error) =>
      handlers.onStatus({ state: "error", transport: "native websocket", clients: 0, error: String(error) }),
    );
  }

  stop(): void {
    this.stopped = true;
    this.unlisten.forEach((off) => off());
    this.unlisten = [];
  }

  send(text: string): void {
    void invoke("socket_broadcast", { message: text }).catch(() => undefined);
  }
}
