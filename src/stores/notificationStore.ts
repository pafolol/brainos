import { create } from "zustand";

export type NotificationTone = "info" | "success" | "signal" | "warning";

export interface Notification {
  id: number;
  title: string;
  detail?: string;
  tone: NotificationTone;
}

interface NotificationState {
  items: Notification[];
  push: (notification: Omit<Notification, "id" | "tone"> & { tone?: NotificationTone }, ttlMs?: number) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useNotifications = create<NotificationState>((set, get) => ({
  items: [],
  // Long enough to read: a line or two stays as before, a paragraph stays longer.
  push: (notification, ttlMs = Math.max(3600, 60 * (notification.title.length + (notification.detail?.length ?? 0)))) => {
    const id = nextId++;
    const item: Notification = { ...notification, tone: notification.tone ?? "info", id };
    set((state) => ({ items: [...state.items, item].slice(-4) }));
    setTimeout(() => get().dismiss(id), ttlMs);
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));

export function notify(title: string, detail?: string, tone: NotificationTone = "info"): void {
  useNotifications.getState().push({ title, detail, tone });
}
