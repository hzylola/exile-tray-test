import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseManifest } from "./manifest.js";
import { PluginManifest } from "./types.js";

export interface DiscoveredPlugin {
  manifest: PluginManifest;
  folder: string;
  entryPath: string | null;
  error: string | null;
}

export function discoverUserPlugins(pluginsDir: string): DiscoveredPlugin[] {
  if (!existsSync(pluginsDir)) return [];
  const found: DiscoveredPlugin[] = [];
  for (const name of readdirSync(pluginsDir)) {
    const folder = join(pluginsDir, name);
    try {
      if (!statSync(folder).isDirectory()) continue;
    } catch {
      continue;
    }
    const manifestPath = join(folder, "plugin.json");
    if (!existsSync(manifestPath)) {
      found.push({
        manifest: {
          id: safeId(name),
          name,
          version: "0.0.0",
          description: "",
          apiVersion: 1,
        },
        folder,
        entryPath: null,
        error: "This folder has no plugin.json.",
      });
      continue;
    }
    try {
      const manifest = parseManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
      if (manifest.builtin) {
        found.push({ manifest, folder, entryPath: null, error: "A user plugin cannot mark itself as built in." });
        continue;
      }
      const entry = manifest.entry || "index.js";
      const entryPath = join(folder, entry);
      if (!existsSync(entryPath)) {
        found.push({ manifest, folder, entryPath: null, error: `Entry file ${entry} was not found.` });
        continue;
      }
      found.push({ manifest, folder, entryPath, error: null });
    } catch (error) {
      found.push({
        manifest: {
          id: safeId(name),
          name,
          version: "0.0.0",
          description: "",
          apiVersion: 1,
        },
        folder,
        entryPath: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return found;
}

function safeId(name: string): string {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return id || "invalid-plugin";
}
