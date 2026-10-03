import type { CommandTransport, TransportStatus } from "./transport";

const RETRY_MS = 2000;

/**
 * Browser-only transport for `npm run dev` without the desktop shell.
 *
 * A web page cannot host a WebSocket server, so it connects as a client to
 * the development relay (`npm run relay`), which stands in for the native
 * server and forwards frames between BrainOS and external controllers.
 */
export class RelaySocketTransport implements CommandTransport {
  private socket: WebSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  private handlers: Parameters<CommandTransport["start"]>[0] | null = null;

  constructor(private url: string) {}

  start(handlers: Parameters<CommandTransport["start"]>[0]): void {
    this.handlers = handlers;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.socket?.close();
    this.socket = null;
  }

  send(text: string): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(text);
  }

  private status(patch: Partial<TransportStatus>): void {
    this.handlers?.onStatus({ state: "offline", transport: "dev relay", clients: 0, endpoint: this.url, ...patch });
  }

  private connect(): void {
    if (this.stopped) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${this.url}?role=shell`);
    } catch {
      this.retry = setTimeout(() => this.connect(), RETRY_MS);
      return;
    }
    this.socket = socket;

    socket.onopen = () => this.status({ state: "listening" });
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      // The relay reports how many controllers are attached on a side channel.
      if (event.data.startsWith('{"relay":')) {
        try {
          const clients = Number((JSON.parse(event.data) as { relay: { clients: number } }).relay.clients) || 0;
          this.status({ state: clients > 0 ? "connected" : "listening", clients });
        } catch {
          /* not a relay frame after all */
        }
        return;
      }
      this.handlers?.onMessage(event.data);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.status({ state: "offline" });
      if (!this.stopped) this.retry = setTimeout(() => this.connect(), RETRY_MS);
    };
    socket.onerror = () => socket.close();
  }
}
