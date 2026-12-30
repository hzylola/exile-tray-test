import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipDirectory } from "./zip-dir.mjs";
import { loadFlavor } from "./flavor.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const flavor = loadFlavor(root);
const bundled = join(root, "dist", "resources", "bundled-plugins");
const releaseDir = join(root, "release", "plugins");
const catalogPath = join(root, "catalog", "plugins.json");

const plugins = [
  {
    id: "z-trade-expedition",
    name: "Z Trade: Expedition",
    description: "Reads Runeshape Combinations and Uncharted Waters rumours, then shows cached prices and rumour ranks.",
    withScanLib: true,
  },
  {
    id: "z-trade-altars",
    name: "Z Trade: Altars (Beta)",
    description: "Beta. Reads the Ritual Favours window and shows cached prices.",
    withScanLib: false,
  },
];

mkdirSync(bundled, { recursive: true });
mkdirSync(releaseDir, { recursive: true });
mkdirSync(join(root, "catalog"), { recursive: true });

const catalogPlugins = [];
for (const plugin of plugins) {
  const source = join(root, "plugins", plugin.id);
  const target = join(bundled, plugin.id);
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  if (plugin.withScanLib) {
    cpSync(join(root, "dist", "core"), join(target, "lib", "core"), { recursive: true });
    copyPackage(join(root, "node_modules", "pngjs"), join(target, "node_modules", "pngjs"));
    copyPackage(join(root, "node_modules", "jpeg-js"), join(target, "node_modules", "jpeg-js"));
  }
  const zipName = `${plugin.id}-${version}.zip`;
  const zipPath = join(releaseDir, zipName);
  rmSync(zipPath, { force: true });
  zipDirectory(target, zipPath);
  const bytes = readFileSync(zipPath);
  catalogPlugins.push({
    id: plugin.id,
    name: plugin.name,
    version,
    description: plugin.description,
    apiVersion: 1,
    downloadUrl: `https://github.com/${flavor.owner}/${flavor.repo}/releases/download/v${version}/${zipName}`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: statSync(zipPath).size,
  });
}

writeFileSync(catalogPath, JSON.stringify({ schemaVersion: 1, plugins: catalogPlugins }, null, 2) + "\n", "utf8");
console.log(`Packed ${catalogPlugins.length} catalog plugins for ${version}.`);

function copyPackage(from, to) {
  if (!existsSync(from)) throw new Error(`Missing ${from}`);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
}
