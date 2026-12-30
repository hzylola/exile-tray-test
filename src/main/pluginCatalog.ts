import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import {
  catalogPlugin,
  parsePluginCatalog,
  PLUGIN_CATALOG_URL,
  pluginNeedsUpdate,
  PluginCatalog,
} from "../core/plugins/catalog.js";
import { installBundledPlugin, installVerifiedArchive } from "../core/plugins/install.js";
import { CATALOG_MANIFESTS, choiceFor, PluginStateFile } from "../core/plugins/state.js";

export interface CatalogStatus {
  id: string;
  installedVersion: string | null;
  availableVersion: string | null;
  updateAvailable: boolean;
}

export class PluginCatalogService {
  catalog: PluginCatalog | null = null;
  lastError: string | null = null;

  constructor(
    private readonly pluginsDir: string,
    private readonly bundledDir: string,
    private readonly cachePath: string,
    private readonly userAgent: string,
  ) {}

  installBundledDefaults(state: PluginStateFile): void {
    for (const manifest of CATALOG_MANIFESTS) {
      if (choiceFor(state, manifest.id).removed) continue;
      installBundledPlugin(this.bundledDir, this.pluginsDir, manifest.id);
    }
  }

  status(): CatalogStatus[] {
    return CATALOG_MANIFESTS.map((manifest) => {
      const installedVersion = readInstalledVersion(this.pluginsDir, manifest.id);
      const remote = catalogPlugin(this.catalog, manifest.id);
      return {
        id: manifest.id,
        installedVersion,
        availableVersion: remote?.version ?? null,
        updateAvailable: Boolean(remote && pluginNeedsUpdate(installedVersion, remote.version)),
      };
    });
  }

  async refreshCatalog(): Promise<PluginCatalog | null> {
    try {
      const response = await fetch(PLUGIN_CATALOG_URL, {
        headers: { Accept: "application/json", "User-Agent": this.userAgent },
      });
      if (!response.ok) throw new Error(`Plugin catalog returned HTTP ${response.status}.`);
      const catalog = parsePluginCatalog(await response.json());
      this.catalog = catalog;
      this.lastError = null;
      mkdirSync(dirname(this.cachePath), { recursive: true });
      writeFileSync(this.cachePath, JSON.stringify(catalog, null, 2), "utf8");
      return catalog;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.catalog = this.loadCachedCatalog();
      return this.catalog;
    }
  }

  async syncInstalled(state: PluginStateFile): Promise<string[]> {
    const notes: string[] = [];
    const catalog = this.catalog ?? this.loadCachedCatalog();
    if (!catalog) return notes;
    for (const manifest of CATALOG_MANIFESTS) {
      if (choiceFor(state, manifest.id).removed) continue;
      const remote = catalogPlugin(catalog, manifest.id);
      if (!remote) continue;
      const installed = readInstalledVersion(this.pluginsDir, manifest.id);
      if (!pluginNeedsUpdate(installed, remote.version)) continue;
      try {
        await this.installFromCatalog(remote.id);
        notes.push(`Updated ${remote.name} to ${remote.version}.`);
      } catch (error) {
        notes.push(error instanceof Error ? error.message : String(error));
      }
    }
    return notes;
  }

  async installFromCatalog(id: string): Promise<void> {
    const catalog = this.catalog ?? this.loadCachedCatalog() ?? (await this.refreshCatalog());
    const remote = catalogPlugin(catalog, id);
    if (!remote) throw new Error(`${id} is not in the plugin catalog.`);
    const tempDir = join(this.pluginsDir, ".downloads");
    mkdirSync(tempDir, { recursive: true });
    const archive = join(tempDir, `${id}.zip`);
    const response = await fetch(remote.downloadUrl, {
      headers: { "User-Agent": this.userAgent },
    });
    if (!response.ok || !response.body) throw new Error(`Could not download ${remote.name}.`);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(archive));
    await installVerifiedArchive(archive, remote, this.pluginsDir, join(tempDir, `${id}-staging`));
  }

  private loadCachedCatalog(): PluginCatalog | null {
    try {
      return parsePluginCatalog(JSON.parse(readFileSync(this.cachePath, "utf8")));
    } catch {
      return this.catalog;
    }
  }
}

function readInstalledVersion(pluginsDir: string, id: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(pluginsDir, id, "plugin.json"), "utf8")) as { version?: string };
    return manifest.version ?? null;
  } catch {
    return existsSync(join(pluginsDir, id)) ? "0.0.0" : null;
  }
}
