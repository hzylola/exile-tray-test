import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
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
    dropFlavorModules(join(target, "lib", "core"));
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

/** The plugin scan library must not load flavor.js. That module reads the app flavor files, which are not in the plugin folder. */
function dropFlavorModules(coreDir) {
  const scanEntry = join(coreDir, "recognition", "scan.js");
  const reachable = reachableModules(scanEntry);
  const flavorFile = join(coreDir, "flavor.js");
  if (reachable.has(flavorFile)) throw new Error("Plugin scan library loads flavor.js.");
  for (const file of reachable) {
    const text = readFileSync(file, "utf8");
    if (/flavor\.js/.test(text)) throw new Error(`${file} reaches flavor from the plugin scan library.`);
  }
  for (const file of listJs(coreDir)) {
    const text = readFileSync(file, "utf8");
    if (file === flavorFile || /flavor\.js/.test(text)) rmSync(file, { force: true });
  }
}

function reachableModules(entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop();
    if (!file || seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const spec of text.matchAll(/from ["'](\.[^"']+)["']|require\(["'](\.[^"']+)["']\)/g)) {
      const rel = spec[1] || spec[2];
      const resolved = join(dirname(file), rel.endsWith(".js") ? rel : `${rel}.js`);
      stack.push(resolved);
    }
  }
  return seen;
}

function listJs(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...listJs(path));
    else if (name.endsWith(".js")) found.push(path);
  }
  return found;
}
