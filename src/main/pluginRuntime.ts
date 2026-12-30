import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { discoverUserPlugins } from "../core/plugins/loader.js";
import {
  BUILTIN_MANIFESTS,
  choiceFor,
  describePlugins,
  isPluginActive,
  parsePluginState,
  PluginStateFile,
  setPluginChoice,
} from "../core/plugins/state.js";
import { isCatalogPluginId } from "../core/plugins/catalog.js";
import { ExilePlugin, PluginHost, PluginManifest, PluginRecord, TrayMenuItem } from "../core/plugins/types.js";

export interface BuiltinPlugin {
  manifest: PluginManifest;
  plugin: ExilePlugin;
}

export class PluginRuntime {
  private state: PluginStateFile;
  private failures: Record<string, string> = {};
  private active = new Map<string, ExilePlugin>();
  private trayItems = new Map<string, TrayMenuItem[]>();
  private userManifests: PluginManifest[] = [];

  constructor(
    private readonly pluginsDir: string,
    private readonly builtins: BuiltinPlugin[],
    private readonly makeHost: (pluginId: string, setTray: (items: TrayMenuItem[]) => void) => PluginHost,
    state: PluginStateFile,
    private readonly beforeReload?: () => void,
  ) {
    this.state = state;
  }

  getState(): PluginStateFile {
    return this.state;
  }

  records(): PluginRecord[] {
    const builtins = describePlugins(
      this.builtins.map((item) => item.manifest),
      this.state,
      this.failures,
      "builtin",
    );
    const catalog = describePlugins(
      this.userManifests.filter((manifest) => isCatalogPluginId(manifest.id)),
      this.state,
      this.failures,
      "catalog",
    );
    const users = describePlugins(
      this.userManifests.filter((manifest) => !isCatalogPluginId(manifest.id)),
      this.state,
      this.failures,
      "user",
    );
    return [...builtins, ...catalog, ...users];
  }

  extraTrayItems(): TrayMenuItem[] {
    return [...this.trayItems.values()].flat();
  }

  isActive(id: string): boolean {
    const manifest = this.manifestFor(id);
    return Boolean(manifest && isPluginActive(manifest, this.state) && !this.failures[id]);
  }

  pluginFolder(id: string): string | null {
    const folder = join(this.pluginsDir, id);
    return existsSync(join(folder, "plugin.json")) ? folder : null;
  }

  async reload(): Promise<void> {
    this.beforeReload?.();
    await this.stopAll();
    this.failures = {};
    this.trayItems.clear();
    const discovered = discoverUserPlugins(this.pluginsDir);
    this.userManifests = discovered.map((item) => item.manifest);
    for (const builtin of this.builtins) {
      if (!isPluginActive(builtin.manifest, this.state)) continue;
      await this.start(builtin.manifest.id, builtin.plugin);
    }
    const builtinIds = new Set(this.builtins.map((item) => item.manifest.id));
    for (const item of discovered) {
      if (builtinIds.has(item.manifest.id)) {
        const originalId = item.manifest.id;
        const conflictId = `${originalId}-user`;
        item.manifest = { ...item.manifest, id: conflictId, name: `${item.manifest.name} (id conflict)` };
        this.failures[conflictId] = "A user plugin cannot reuse a built-in plugin id.";
        this.userManifests = this.userManifests.map((manifest) => (manifest.id === originalId ? item.manifest : manifest));
        continue;
      }
      if (item.error) {
        this.failures[item.manifest.id] = item.error;
        continue;
      }
      if (!isPluginActive(item.manifest, this.state) || !item.entryPath) continue;
      try {
        const plugin = await loadUserPlugin(item.entryPath);
        await this.start(item.manifest.id, plugin);
      } catch (error) {
        this.failures[item.manifest.id] = error instanceof Error ? error.message : String(error);
      }
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    this.state = setPluginChoice(this.state, id, { enabled, removed: false });
    await this.reload();
  }

  async remove(id: string): Promise<void> {
    this.state = setPluginChoice(this.state, id, { enabled: false, removed: true });
    await this.reload();
  }

  async restore(id: string): Promise<void> {
    this.state = setPluginChoice(this.state, id, { enabled: true, removed: false });
    await this.reload();
  }

  choice(id: string) {
    return choiceFor(this.state, id);
  }

  private manifestFor(id: string): PluginManifest | undefined {
    return this.builtins.find((item) => item.manifest.id === id)?.manifest
      ?? this.userManifests.find((item) => item.id === id);
  }

  private async start(id: string, plugin: ExilePlugin): Promise<void> {
    const host = this.makeHost(id, (items) => {
      this.trayItems.set(id, items);
    });
    try {
      await plugin.activate(host);
      this.active.set(id, plugin);
    } catch (error) {
      this.failures[id] = error instanceof Error ? error.message : String(error);
      try {
        await plugin.deactivate();
      } catch {
        // A failed plugin must not stop the host.
      }
    }
  }

  private async stopAll(): Promise<void> {
    for (const [id, plugin] of this.active) {
      try {
        await plugin.deactivate();
      } catch (error) {
        this.failures[id] = error instanceof Error ? error.message : String(error);
      }
    }
    this.active.clear();
  }
}

export function loadPluginState(raw: unknown): PluginStateFile {
  return parsePluginState(raw);
}

export { BUILTIN_MANIFESTS };

async function loadUserPlugin(entryPath: string): Promise<ExilePlugin> {
  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(entryPath).href);
  } catch {
    const require = createRequire(entryPath);
    loaded = require(entryPath);
  }
  const record = loaded as { default?: ExilePlugin; activate?: ExilePlugin["activate"]; deactivate?: ExilePlugin["deactivate"] };
  const plugin = record.default ?? record;
  if (typeof plugin.activate !== "function" || typeof plugin.deactivate !== "function") {
    throw new Error("The plugin must export activate(host) and deactivate().");
  }
  return plugin as ExilePlugin;
}
