/**
 * What an installed app is given: the whole plugin API, and nothing else is
 * promised to stay. Changing or removing anything here breaks apps already
 * published, so that takes a new `SDK_VERSION` and a manifest check.
 *
 * An app uses the host's React through this object rather than bundling its
 * own, so its components share the shell's focus system and hooks.
 */
import * as React from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import { useSuggestedContext } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { Focusable } from "../focus/Focusable";
import { pushBackHandler } from "../shell/shell";
import { system } from "../system";
import { moduleRegistry } from "./registry";
import type { ModuleStatus } from "./types";

export const SDK_VERSION = 1;

export function createSdk(id: string) {
  return {
    version: SDK_VERSION,
    React,
    FocusButton,
    TextTarget,
    SectionTitle,
    Focusable,
    useSuggestedContext,
    pushBackHandler,
    system,
    notify,
    /** The status line and unread count on the app's own home tile. */
    setStatus: (status: ModuleStatus) => moduleRegistry.setStatus(id, status),
  };
}

export type BrainSdk = ReturnType<typeof createSdk>;
