import { PLUGIN_API_VERSION, PluginManifest } from "./types.js";

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseManifest(input: unknown): PluginManifest {
  if (!input || typeof input !== "object") throw new Error("plugin.json must be an object.");
  const row = input as Record<string, unknown>;
  const id = String(row.id ?? "").trim();
  const name = String(row.name ?? "").trim();
  const version = String(row.version ?? "").trim();
  const description = String(row.description ?? "").trim();
  const apiVersion = Number(row.apiVersion);
  const entry = row.entry == null ? undefined : String(row.entry).trim();
  if (!ID.test(id)) throw new Error("Plugin id must use lowercase letters, numbers, and hyphens.");
  if (!name) throw new Error("Plugin name is required.");
  if (!version) throw new Error("Plugin version is required.");
  if (apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`Plugin apiVersion ${apiVersion} is not supported. This host uses apiVersion ${PLUGIN_API_VERSION}.`);
  }
  if (entry && (entry.includes("..") || entry.startsWith("/") || entry.includes("\\"))) {
    throw new Error("Plugin entry must be a relative file name inside the plugin folder.");
  }
  return {
    id,
    name,
    version,
    description,
    apiVersion,
    entry,
    builtin: Boolean(row.builtin),
  };
}
