import { UPDATE_OWNER, UPDATE_REPO, isNewerVersion } from "../update/policy.js";

export const PLUGIN_CATALOG_URL = `https://raw.githubusercontent.com/${UPDATE_OWNER}/${UPDATE_REPO}/main/catalog/plugins.json`;

export const CATALOG_PLUGIN_IDS = ["z-trade-expedition", "z-trade-altars"] as const;

export interface CatalogPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  apiVersion: number;
  downloadUrl: string;
  sha256: string;
  size: number | null;
}

export interface PluginCatalog {
  schemaVersion: 1;
  plugins: CatalogPlugin[];
}

const SHA256 = /^[a-f0-9]{64}$/;
const DOWNLOAD_PREFIX = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download/`;

export function parsePluginCatalog(input: unknown): PluginCatalog {
  if (!input || typeof input !== "object") throw new Error("Plugin catalog must be an object.");
  const row = input as { schemaVersion?: unknown; plugins?: unknown };
  if (row.schemaVersion !== 1) throw new Error("Plugin catalog schemaVersion must be 1.");
  if (!Array.isArray(row.plugins)) throw new Error("Plugin catalog plugins must be a list.");
  return {
    schemaVersion: 1,
    plugins: row.plugins.map((entry, index) => parseCatalogPlugin(entry, index)),
  };
}

function parseCatalogPlugin(input: unknown, index: number): CatalogPlugin {
  if (!input || typeof input !== "object") throw new Error(`Catalog plugin ${index} must be an object.`);
  const row = input as Record<string, unknown>;
  const id = String(row.id ?? "").trim();
  const name = String(row.name ?? "").trim();
  const version = String(row.version ?? "").trim();
  const description = String(row.description ?? "").trim();
  const apiVersion = Number(row.apiVersion);
  const downloadUrl = String(row.downloadUrl ?? "").trim();
  const sha256 = String(row.sha256 ?? "").trim().toLowerCase();
  const size = row.size == null ? null : Number(row.size);
  if (!id || !name || !version) throw new Error(`Catalog plugin ${index} is missing id, name, or version.`);
  if (apiVersion !== 1) throw new Error(`Catalog plugin ${id} uses an unsupported apiVersion.`);
  if (!downloadUrl.startsWith(DOWNLOAD_PREFIX)) {
    throw new Error(`Catalog plugin ${id} must download from ${UPDATE_OWNER}/${UPDATE_REPO} releases.`);
  }
  if (!SHA256.test(sha256)) throw new Error(`Catalog plugin ${id} needs a SHA-256 checksum.`);
  return { id, name, version, description, apiVersion, downloadUrl, sha256, size: Number.isFinite(size) ? size : null };
}

export function catalogPlugin(catalog: PluginCatalog | null, id: string): CatalogPlugin | null {
  return catalog?.plugins.find((plugin) => plugin.id === id) ?? null;
}

export function pluginNeedsUpdate(installedVersion: string | null, remoteVersion: string): boolean {
  if (!installedVersion) return true;
  return isNewerVersion(remoteVersion, installedVersion);
}

export function isCatalogPluginId(id: string): boolean {
  return (CATALOG_PLUGIN_IDS as readonly string[]).includes(id);
}
