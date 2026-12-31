import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadFlavor } from "./flavor.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "dist", "renderer"), { recursive: true });
mkdirSync(join(root, "dist", "resources"), { recursive: true });
cpSync(join(root, "src", "renderer"), join(root, "dist", "renderer"), { recursive: true });
const appName = loadFlavor(root).productName;
for (const file of ["index.html", "overlay.html"]) {
  const path = join(root, "dist", "renderer", file);
  const html = readFileSync(path, "utf8").replaceAll("Exile Tray", appName);
  writeFileSync(path, html, "utf8");
}
cpSync(join(root, "resources"), join(root, "dist", "resources"), { recursive: true });
rmSync(join(root, "dist", "resources", "exile-capture.exe"), { force: true });
mkdirSync(join(root, "dist", "resources", "plugin-template"), { recursive: true });
cpSync(join(root, "plugins", "example-hello"), join(root, "dist", "resources", "plugin-template"), { recursive: true });
mkdirSync(join(root, "dist", "resources", "bundled-plugins"), { recursive: true });
