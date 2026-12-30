import { PluginManifest, PluginRecord, PluginStatus } from "./types.js";

export interface PluginChoice {
  enabled: boolean;
  removed: boolean;
}

export interface PluginStateFile {
  version: 1;
  plugins: Record<string, PluginChoice>;
}

export const BUILTIN_MANIFESTS: PluginManifest[] = [
  {
    id: "awakened-poe-trade",
    name: "Awakened PoE Trade",
    version: "0.5.6",
    description: "Starts and manages the official Awakened PoE Trade install for Path of Exile. The official app is not modified.",
    apiVersion: 1,
    builtin: true,
  },
  {
    id: "exiled-exchange-2",
    name: "Exiled Exchange 2",
    version: "0.5.6",
    description: "Starts and manages the official Exiled Exchange 2 install for Path of Exile 2. The official app is not modified.",
    apiVersion: 1,
    builtin: true,
  },
];

export const CATALOG_MANIFESTS: PluginManifest[] = [
  {
    id: "z-trade-expedition",
    name: "Z Trade: Expedition",
    version: "0.5.6",
    description: "Reads Runeshape Combinations and Uncharted Waters rumours, then shows cached prices and rumour ranks.",
    apiVersion: 1,
    entry: "index.cjs",
  },
  {
    id: "z-trade-altars",
    name: "Z Trade: Altars (Beta)",
    version: "0.5.6",
    description: "Beta. Reads the Ritual Favours window and shows cached prices.",
    apiVersion: 1,
    entry: "index.cjs",
  },
];

export function emptyPluginState(): PluginStateFile {
  return { version: 1, plugins: {} };
}

export function parsePluginState(input: unknown): PluginStateFile {
  if (!input || typeof input !== "object") return emptyPluginState();
  const row = input as { plugins?: Record<string, Partial<PluginChoice>> };
  const plugins: Record<string, PluginChoice> = {};
  for (const [id, choice] of Object.entries(row.plugins ?? {})) {
    plugins[id] = {
      enabled: choice?.enabled !== false,
      removed: Boolean(choice?.removed),
    };
  }
  return { version: 1, plugins };
}

export function choiceFor(state: PluginStateFile, id: string): PluginChoice {
  return state.plugins[id] ?? { enabled: true, removed: false };
}

export function setPluginChoice(state: PluginStateFile, id: string, choice: Partial<PluginChoice>): PluginStateFile {
  const current = choiceFor(state, id);
  return {
    version: 1,
    plugins: {
      ...state.plugins,
      [id]: {
        enabled: choice.enabled ?? current.enabled,
        removed: choice.removed ?? current.removed,
      },
    },
  };
}

export function statusFor(manifest: PluginManifest, state: PluginStateFile, failed: string | null): PluginStatus {
  const choice = choiceFor(state, manifest.id);
  if (choice.removed) return "removed";
  if (failed) return "failed";
  if (!choice.enabled) return "disabled";
  return "enabled";
}

export function isPluginActive(manifest: PluginManifest, state: PluginStateFile): boolean {
  const choice = choiceFor(state, manifest.id);
  return !choice.removed && choice.enabled;
}

export function describePlugins(
  manifests: PluginManifest[],
  state: PluginStateFile,
  failures: Record<string, string>,
  source: PluginRecord["source"],
): PluginRecord[] {
  return manifests.map((manifest) => ({
    manifest,
    status: statusFor(manifest, state, failures[manifest.id] ?? null),
    source,
    error: failures[manifest.id] ?? null,
  }));
}

/** Removing a checker plugin only stops Exile Tray from managing it. */
export function removalKeepsOfficialApp(pluginId: string): boolean {
  return pluginId === "awakened-poe-trade" || pluginId === "exiled-exchange-2";
}
