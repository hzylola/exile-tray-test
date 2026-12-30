import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const helper = join(root, "resources", "exile-capture.exe");
const source = join(root, "native", "exile-capture.cpp");
const compiler = "x86_64-w64-mingw32-g++";
const probe = spawnSync(compiler, ["--version"], { stdio: "ignore" });
if (probe.status !== 0) {
  if (!existsSync(helper)) {
    console.error("resources/exile-capture.exe is missing and the MinGW compiler is not installed.");
    process.exit(1);
  }
  process.exit(0);
}
const built = spawnSync(compiler, [
  "-O2", "-std=c++17", "-static", "-static-libgcc", "-static-libstdc++",
  "-o", helper, source,
  "-ld3d11", "-ldxgi", "-lole32", "-lruntimeobject", "-luuid", "-lgdi32", "-luser32", "-ldwmapi",
], { stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);
