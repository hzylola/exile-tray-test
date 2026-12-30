import { cpSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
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
const helper = join(root, "resources", "exile-capture.exe");
const compiler = "x86_64-w64-mingw32-g++";
if (!existsSync(helper)) {
  const built = spawnSync(compiler, [
    "-O2", "-std=c++17", "-static", "-static-libgcc", "-static-libstdc++",
    "-o", helper, join(root, "native", "exile-capture.cpp"),
    "-ld3d11", "-ldxgi", "-lole32", "-lruntimeobject", "-luuid", "-lgdi32", "-luser32", "-ldwmapi",
  ], { stdio: "inherit" });
  if (built.status !== 0) console.warn("The capture helper was not rebuilt. The Windows build needs resources/exile-capture.exe.");
}
cpSync(join(root, "resources"), join(root, "dist", "resources"), { recursive: true });
mkdirSync(join(root, "dist", "resources", "plugin-template"), { recursive: true });
cpSync(join(root, "plugins", "example-hello"), join(root, "dist", "resources", "plugin-template"), { recursive: true });
mkdirSync(join(root, "dist", "resources", "bundled-plugins"), { recursive: true });
