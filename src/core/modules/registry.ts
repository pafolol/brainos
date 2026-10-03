import { useSyncExternalStore } from "react";
import type { BrainModule, ModuleStatus } from "./types";

type Listener = () => void;

/**
 * The list of installed applications. The shell renders whatever is here;
 * nothing about a specific module is hardcoded outside its own folder.
 */
export class ModuleRegistry {
  private modules = new Map<string, BrainModule>();
  private statuses = new Map<string, ModuleStatus>();
  private listeners = new Set<Listener>();
  private cachedList: BrainModule[] = [];
  private cachedStatuses: ReadonlyMap<string, ModuleStatus> = new Map();

  /** Adds or replaces a module. Returns a function that removes it again. */
  register(module: BrainModule): () => void {
    if (!/^[a-z][a-z0-9-]*$/.test(module.id)) {
      throw new Error(`Module id "${module.id}" must be lowercase letters, digits and dashes`);
    }
    this.modules.set(module.id, module);
    this.emit();
    return () => this.unregister(module.id);
  }

  unregister(id: string): void {
    if (this.modules.delete(id)) {
      this.statuses.delete(id);
      this.emit();
    }
  }

  get(id: string): BrainModule | undefined {
    return this.modules.get(id);
  }

  /** Enabled modules in home-screen order. Stable between changes. */
  list = (): BrainModule[] => this.cachedList;

  /** Lets a module update the status line / notification count on its tile. */
  setStatus(id: string, status: ModuleStatus): void {
    if (!this.modules.has(id)) return;
    this.statuses.set(id, { ...this.statuses.get(id), ...status });
    this.emit();
  }

  getStatuses = (): ReadonlyMap<string, ModuleStatus> => this.cachedStatuses;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.cachedList = [...this.modules.values()]
      .filter((module) => module.enabled !== false)
      .sort((a, b) => (a.order ?? 1000) - (b.order ?? 1000) || a.name.localeCompare(b.name));
    this.cachedStatuses = new Map(this.statuses);
    for (const listener of this.listeners) listener();
  }
}

export const moduleRegistry = new ModuleRegistry();

/** Identity helper that gives module definitions type checking and autocomplete. */
export function defineModule(module: BrainModule): BrainModule {
  return module;
}

export function useModules(): BrainModule[] {
  return useSyncExternalStore(moduleRegistry.subscribe, moduleRegistry.list);
}

export function useModuleStatus(id: string): ModuleStatus | undefined {
  return useSyncExternalStore(moduleRegistry.subscribe, moduleRegistry.getStatuses).get(id);
}
