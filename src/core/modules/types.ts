import type { ComponentType, ReactNode } from "react";
import type { BrainCommandType } from "../input/commands";

/** One thing a module found for the home screen's search. */
export interface SearchResult {
  /** Unique within the module. */
  id: string;
  title: string;
  detail?: string;
  /** Opens the thing found. */
  open: () => void;
}

/**
 * A BrainOS application.
 *
 * Defining one of these and passing it to `moduleRegistry.register` is all it
 * takes to add an app: the home screen, the OPEN command, the launch
 * transition and the focus scope are derived from the registry.
 */
export interface BrainModule {
  /** Stable identifier; also the target of `OPEN` / `FOCUS` commands. */
  id: string;
  name: string;
  icon: ReactNode;
  /** The app itself. Use `lazyModule(() => import(...))` to keep the shell light. */
  component: ComponentType;
  description?: string;
  category?: string;
  /** Defaults to true. Disabled modules are registered but hidden. */
  enabled?: boolean;
  /** Position on the home screen; lower comes first. */
  order?: number;
  /** Accent colour for the tile, launch transition and ambient light. */
  accent?: string;
  /** Decorative background for the tile. */
  artwork?: ReactNode;
  /** Short status line shown on the tile until the module reports its own. */
  status?: string;
  /** Capabilities the module needs, for future sandboxing of third-party modules. */
  permissions?: string[];
  /** Commands the module handles itself, for external controllers. */
  commands?: BrainCommandType[];
  /** What this module has that fits the words typed into the home screen's search. */
  search?: (query: string) => SearchResult[] | Promise<SearchResult[]>;
}

/** Live, changeable state a module shows on its home tile. */
export interface ModuleStatus {
  status?: string;
  /** Unread count; shown as a notification indicator when above zero. */
  notifications?: number;
}
