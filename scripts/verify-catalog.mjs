import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFlavor } from "./flavor.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const flavor = loadFlavor(root);
const catalog = JSON.parse(readFileSync(join(root, "catalog", "plugins.json"), "utf8"));
if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.plugins)) {
  throw new Error("catalog/plugins.json is not a schema 1 catalog.");
}

for (const plugin of catalog.plugins) {
  const zipName = `${plugin.id}-${plugin.version}.zip`;
  const zipPath = join(root, "release", "plugins", zipName);
  const bytes = readFileSync(zipPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== plugin.sha256) {
    throw new Error(`${zipName} checksum ${sha256} does not match catalog ${plugin.sha256}.`);
  }
  if (plugin.size != null && statSync(zipPath).size !== plugin.size) {
    throw new Error(`${zipName} size does not match the catalog.`);
  }
  const expectedUrl = `https://github.com/${flavor.owner}/${flavor.repo}/releases/download/v${plugin.version}/${zipName}`;
  if (plugin.downloadUrl !== expectedUrl) {
    throw new Error(`${plugin.id} download URL does not match the release file name.`);
  }
}

console.log(`Catalog checksums match ${catalog.plugins.length} plugin packages.`);
