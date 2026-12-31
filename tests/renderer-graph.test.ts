import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, cpSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

describe("renderer module graph", () => {
  it("keeps every module loaded by the renderer free of flavor and Node built-ins", () => {
    const files = reachableFiles(join(root, "src", "renderer", "app.js"), sourceResolver);
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/flavor\.js/);
      expect(text, file).not.toMatch(/from ["']node:/);
      expect(text, file).not.toMatch(/require\(["']node:/);
    }
    expect(files.some((file) => file.endsWith(`${join("core", "hotkey.ts")}`))).toBe(true);
  });

  it("resolves the packaged renderer import graph", () => {
    const built = spawnSync("npx", ["tsc", "-p", "tsconfig.renderer.json"], { cwd: root, encoding: "utf8" });
    expect(built.status, built.stderr || built.stdout).toBe(0);
    const renderer = join(root, "dist", "renderer");
    cpSync(join(root, "src", "renderer", "app.js"), join(renderer, "app.js"));
    rmSync(join(renderer, "flavor.js"), { force: true });
    const entry = join(renderer, "app.js");
    const files = reachableFiles(entry, distResolver);
    expect(files).toContain(entry);
    expect(files.some((file) => file.endsWith("hotkey.js"))).toBe(true);
    for (const file of files) {
      expect(existsSync(file), file).toBe(true);
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/flavor\.js/);
      expect(text, file).not.toMatch(/node:/);
    }
  });
});

describe("expedition plugin scan library", () => {
  it("loads without flavor.json and without flavor.js", () => {
    const compiled = spawnSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: root, encoding: "utf8" });
    expect(compiled.status, compiled.stderr || compiled.stdout).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), "exile-plugin-"));
    try {
      const core = join(dir, "lib", "core");
      cpSync(join(root, "dist", "core"), core, { recursive: true });
      const packed = spawnSync("node", ["scripts/pack-plugins.mjs"], { cwd: root, encoding: "utf8" });
      expect(packed.status, packed.stderr || packed.stdout).toBe(0);
      const bundled = join(root, "dist", "resources", "bundled-plugins", "z-trade-expedition", "lib", "core");
      expect(existsSync(join(bundled, "flavor.js"))).toBe(false);
      expect(existsSync(join(dir, "flavor.json"))).toBe(false);
      const scan = join(bundled, "recognition", "scan.js");
      const require = createRequire(scan);
      const loaded = require(scan) as { scanRuneshapeImage?: unknown };
      expect(typeof loaded.scanRuneshapeImage).toBe("function");
      expect(Object.keys(require.cache).some((file) => file.endsWith(`${join("lib", "core", "flavor.js")}`))).toBe(false);
      for (const file of listJs(bundled)) {
        expect(readFileSync(file, "utf8"), file).not.toMatch(/flavor\.js/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function sourceResolver(from: string, spec: string): string {
  const bases = [resolve(dirname(from), spec)];
  if (from.includes(`${join("src", "renderer")}`)) {
    bases.push(resolve(root, "src", "core", spec));
  }
  const candidates = bases.flatMap((base) => [base, base.replace(/\.js$/, ".ts"), `${base}.ts`, `${base}.js`]);
  const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (!found) throw new Error(`Cannot resolve ${spec} from ${from}`);
  return found;
}

function distResolver(from: string, spec: string): string {
  const resolved = resolve(dirname(from), spec);
  if (!existsSync(resolved)) throw new Error(`Cannot resolve ${spec} from ${from}`);
  return resolved;
}

function reachableFiles(entry: string, resolveSpec: (from: string, spec: string) => string): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/from ["'](\.[^"']+)["']/g)) {
      stack.push(resolveSpec(file, match[1]));
    }
  }
  return [...seen];
}

function listJs(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...listJs(path));
    else if (name.endsWith(".js")) found.push(path);
  }
  return found;
}
