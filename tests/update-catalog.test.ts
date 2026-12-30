import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKERS } from "../src/core/checkers.js";
import { parsePluginCatalog, pluginNeedsUpdate, PLUGIN_CATALOG_URL } from "../src/core/plugins/catalog.js";
import { sha256Buffer, verifySha256 } from "../src/core/plugins/checksum.js";
import { installBundledPlugin, installVerifiedArchive } from "../src/core/plugins/install.js";
import {
  isNewerVersion,
  isPortableBuild,
  parseLatestRelease,
  releasePageUrl,
  updateMode,
  UPDATE_OWNER,
  UPDATE_REPO,
} from "../src/core/update/policy.js";
import { zipDirectory } from "../scripts/zip-dir.mjs";
import { PluginCatalogService } from "../src/main/pluginCatalog.js";
import { readFileSync } from "node:fs";

const expedition = {
  id: "z-trade-expedition",
  name: "Z Trade: Expedition",
  version: "0.4.0",
  description: "Runeshape prices",
  apiVersion: 1,
  downloadUrl: `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download/v0.4.0/z-trade-expedition-0.4.0.zip`,
  sha256: "a".repeat(64),
  size: 12,
};

describe("app update policy", () => {
  it("updates the Setup build itself and only notifies the portable build", () => {
    expect(updateMode(true, false)).toBe("self-update");
    expect(updateMode(true, true)).toBe("notify-only");
    expect(updateMode(false, false)).toBe("disabled");
    expect(isPortableBuild({ PORTABLE_EXECUTABLE_DIR: "C:\\Exile Tray" })).toBe(true);
    expect(isPortableBuild({})).toBe(false);
  });

  it("compares release versions and reads a GitHub latest release", () => {
    expect(isNewerVersion("0.4.1", "0.4.0")).toBe(true);
    expect(isNewerVersion("v0.4.0", "0.4.0")).toBe(false);
    expect(parseLatestRelease({ tag_name: "v0.4.0", html_url: `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tag/v0.4.0` }).version).toBe("0.4.0");
    expect(releasePageUrl()).toBe(`https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`);
  });
});

describe("plugin catalog", () => {
  it("reads the public catalog address and rejects a foreign download", () => {
    expect(PLUGIN_CATALOG_URL).toBe(`https://raw.githubusercontent.com/${UPDATE_OWNER}/${UPDATE_REPO}/main/catalog/plugins.json`);
    const catalog = parsePluginCatalog({ schemaVersion: 1, plugins: [expedition] });
    expect(catalog.plugins[0].id).toBe("z-trade-expedition");
    expect(() => parsePluginCatalog({
      schemaVersion: 1,
      plugins: [{ ...expedition, downloadUrl: "https://example.test/plugin.zip" }],
    })).toThrow(new RegExp(`${UPDATE_OWNER}/${UPDATE_REPO}`));
  });

  it("asks for an update only when the catalog version is newer", () => {
    expect(pluginNeedsUpdate(null, "0.4.0")).toBe(true);
    expect(pluginNeedsUpdate("0.4.0", "0.4.0")).toBe(false);
    expect(pluginNeedsUpdate("0.4.0", "0.4.1")).toBe(true);
  });

  it("keeps the installed plugin when the checksum does not match", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-catalog-"));
    const pluginsDir = join(dir, "plugins");
    const installed = join(pluginsDir, "z-trade-expedition");
    await mkdir(installed, { recursive: true });
    await writeFile(join(installed, "plugin.json"), JSON.stringify({ id: "z-trade-expedition", version: "0.3.0" }));
    await writeFile(join(installed, "marker.txt"), "keep-me");
    const archive = join(dir, "plugin.zip");
    await writeFile(archive, "not-the-real-zip");
    await expect(installVerifiedArchive(archive, expedition, pluginsDir, join(dir, "staging"))).rejects.toThrow(/Checksum mismatch/);
    expect(await readFile(join(installed, "marker.txt"), "utf8")).toBe("keep-me");
    expect(await verifySha256(archive, sha256Buffer("not-the-real-zip"))).toBe(true);
  });

  it("installs a verified plugin archive and can seed a bundled copy", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-install-"));
    const source = join(dir, "src");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "plugin.json"), JSON.stringify({
      id: "z-trade-altars",
      name: "Z Trade: Altars",
      version: "0.4.0",
      description: "Slot",
      apiVersion: 1,
      entry: "index.cjs",
    }));
    await writeFile(join(source, "index.cjs"), "module.exports = { activate() {}, deactivate() {} };\n");
    const archive = join(dir, "altars.zip");
    zipDirectory(source, archive);
    const again = join(dir, "altars-again.zip");
    zipDirectory(source, again);
    expect(sha256Buffer(await readFile(archive))).toBe(sha256Buffer(await readFile(again)));
    const bytes = await readFile(archive);
    const plugin = {
      ...expedition,
      id: "z-trade-altars",
      name: "Z Trade: Altars",
      downloadUrl: `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download/v0.4.0/z-trade-altars-0.4.0.zip`,
      sha256: sha256Buffer(bytes),
    };
    const pluginsDir = join(dir, "plugins");
    await installVerifiedArchive(archive, plugin, pluginsDir, join(dir, "staging"));
    expect(JSON.parse(await readFile(join(pluginsDir, "z-trade-altars", "plugin.json"), "utf8")).version).toBe("0.4.0");

    const bundled = join(dir, "bundled");
    await mkdir(join(bundled, "z-trade-expedition"), { recursive: true });
    await writeFile(join(bundled, "z-trade-expedition", "plugin.json"), "{}");
    expect(installBundledPlugin(bundled, pluginsDir, "z-trade-expedition")).toBe(true);
    expect(installBundledPlugin(bundled, pluginsDir, "z-trade-expedition")).toBe(false);
  });

  it("replaces an installed default plugin when the bundled version is newer", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-bundled-upgrade-"));
    const bundled = join(dir, "bundled", "z-trade-expedition");
    const pluginsDir = join(dir, "plugins");
    const installed = join(pluginsDir, "z-trade-expedition");
    await mkdir(bundled, { recursive: true });
    await mkdir(installed, { recursive: true });
    await writeFile(join(installed, "plugin.json"), JSON.stringify({ id: "z-trade-expedition", version: "0.4.2" }));
    await writeFile(join(installed, "marker.txt"), "old");
    await writeFile(join(bundled, "plugin.json"), JSON.stringify({ id: "z-trade-expedition", version: "0.4.3" }));
    await writeFile(join(bundled, "marker.txt"), "new");
    expect(installBundledPlugin(join(dir, "bundled"), pluginsDir, "z-trade-expedition")).toBe(true);
    expect(await readFile(join(installed, "marker.txt"), "utf8")).toBe("new");
    expect(installBundledPlugin(join(dir, "bundled"), pluginsDir, "z-trade-expedition")).toBe(false);
  });
});

describe("offline catalog", () => {
  it("keeps the cached catalog when the public catalog cannot be downloaded", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-offline-"));
    const cachePath = join(dir, "plugin-catalog.json");
    await writeFile(cachePath, JSON.stringify({ schemaVersion: 1, plugins: [expedition] }));
    const service = new PluginCatalogService(join(dir, "plugins"), join(dir, "bundled"), cachePath, "ExileTray-test");
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    try {
      const catalog = await service.refreshCatalog();
      expect(catalog?.plugins[0]?.id).toBe("z-trade-expedition");
      expect(service.lastError).toMatch(/offline/);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("reads the committed catalog and keeps official checker downloads separate", () => {
    const catalog = parsePluginCatalog(JSON.parse(readFileSync(join(__dirname, "../catalog/plugins.json"), "utf8")));
    expect(catalog.plugins.map((plugin) => plugin.id)).toEqual(["z-trade-expedition", "z-trade-altars"]);
    expect(catalog.plugins.every((plugin) => plugin.downloadUrl.startsWith(`https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download/`))).toBe(true);
  });
});

describe("official checker downloads", () => {
  it("still uses the official checker GitHub releases", () => {
    expect(CHECKERS.poe1.githubOwner).toBe("SnosMe");
    expect(CHECKERS.poe1.githubRepo).toBe("awakened-poe-trade");
    expect(CHECKERS.poe2.githubOwner).toBe("Kvan7");
    expect(CHECKERS.poe2.githubRepo).toBe("Exiled-Exchange-2");
  });
});
