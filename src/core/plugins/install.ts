import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import extract from "extract-zip";
import { verifySha256 } from "./checksum.js";
import { CatalogPlugin } from "./catalog.js";
import { parseManifest } from "./manifest.js";
import { readFileSync } from "node:fs";
import { isNewerVersion } from "../update/policy.js";

export async function installVerifiedArchive(
  archivePath: string,
  plugin: CatalogPlugin,
  pluginsDir: string,
  stagingDir: string,
): Promise<string> {
  const ok = await verifySha256(archivePath, plugin.sha256);
  if (!ok) throw new Error(`Checksum mismatch for ${plugin.id}. The existing plugin was left in place.`);
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  await extract(archivePath, { dir: stagingDir });
  const manifestPath = join(stagingDir, "plugin.json");
  if (!existsSync(manifestPath)) throw new Error(`Downloaded ${plugin.id} has no plugin.json.`);
  const manifest = parseManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
  if (manifest.id !== plugin.id) throw new Error(`Downloaded plugin id ${manifest.id} does not match ${plugin.id}.`);
  const target = join(pluginsDir, plugin.id);
  const backup = `${target}.bak`;
  rmSync(backup, { recursive: true, force: true });
  if (existsSync(target)) cpSync(target, backup, { recursive: true });
  try {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    cpSync(stagingDir, target, { recursive: true });
    rmSync(backup, { recursive: true, force: true });
  } catch (error) {
    if (existsSync(backup)) {
      rmSync(target, { recursive: true, force: true });
      cpSync(backup, target, { recursive: true });
      rmSync(backup, { recursive: true, force: true });
    }
    throw error;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
  return target;
}

export function installBundledPlugin(bundledDir: string, pluginsDir: string, id: string): boolean {
  const source = join(bundledDir, id);
  const target = join(pluginsDir, id);
  if (!existsSync(join(source, "plugin.json"))) return false;
  const bundledVersion = readPluginVersion(source);
  if (existsSync(join(target, "plugin.json"))) {
    const installedVersion = readPluginVersion(target);
    if (!bundledVersion || !isNewerVersion(bundledVersion, installedVersion || "0.0.0")) return false;
    rmSync(target, { recursive: true, force: true });
  }
  mkdirSync(pluginsDir, { recursive: true });
  cpSync(source, target, { recursive: true });
  return true;
}

function readPluginVersion(folder: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as { version?: string };
    return manifest.version?.trim() || null;
  } catch {
    return null;
  }
}
