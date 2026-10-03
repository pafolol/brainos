export type TransportState = "offline" | "listening" | "connected" | "error";

export interface TransportStatus {
  state: TransportState;
  /** Which transport is in use, for display. */
  transport: string;
  /** External controllers currently connected. */
  clients: number;
  /** e.g. `ws://127.0.0.1:8765` */
  endpoint?: string;
  error?: string;
}

/**
 * A bidirectional text channel to external controllers.
 *
 * The command adapter only speaks this interface, so WebSockets can be
 * replaced (named pipe, serial, HTTP…) without touching the Input Engine.
 */
export interface CommandTransport {
  start(handlers: { onMessage: (text: string) => void; onStatus: (status: TransportStatus) => void }): void;
  stop(): void;
  send(text: string): void;
}

export const DEFAULT_SOCKET_PORT = 8765;
