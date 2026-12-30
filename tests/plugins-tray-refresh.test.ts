import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkerTrayActions, readOverlayKey, settingsLeagueMessage } from "../src/core/checkers/trayActions.js";
import { configLooksLikeChecker, parseNetstatListeners, portsForPids } from "../src/core/checkers/listenPort.js";
import { parseManifest } from "../src/core/plugins/manifest.js";
import { discoverUserPlugins } from "../src/core/plugins/loader.js";
import {
  BUILTIN_MANIFESTS,
  CATALOG_MANIFESTS,
  describePlugins,
  emptyPluginState,
  isPluginActive,
  removalKeepsOfficialApp,
  setPluginChoice,
  statusFor,
} from "../src/core/plugins/state.js";
import { formatUnit } from "../src/core/prices/displayCurrency.js";
import { pricesAreStale, sanitizeRefreshHours, scanNeedsPriceRefresh } from "../src/core/prices/refreshPolicy.js";
import { keepCachedBook, mergePriceSnapshot } from "../src/core/prices/snapshot.js";
import { formatMatchedPrice, matchPriceName } from "../src/core/recognition/matchPrice.js";
import { sanitizeSettings } from "../src/core/settings.js";
import { buildTrayMenuModel } from "../src/core/trayMenu.js";
import { PriceLine } from "../src/core/prices/types.js";
import { readFileSync } from "node:fs";

const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures/runeshape/poe2-prices.json"), "utf8")) as {
  lines: PriceLine[];
};

describe("plugin state", () => {
  it("keeps the checker wrappers built in and enables Altars on its own", () => {
    expect(BUILTIN_MANIFESTS.map((plugin) => plugin.id)).toEqual([
      "awakened-poe-trade",
      "exiled-exchange-2",
    ]);
    expect(CATALOG_MANIFESTS.map((plugin) => plugin.id)).toEqual([
      "z-trade-expedition",
      "z-trade-altars",
    ]);
    expect(statusFor(CATALOG_MANIFESTS[1], emptyPluginState(), null)).toBe("enabled");
    const altarsOff = setPluginChoice(emptyPluginState(), "z-trade-altars", { enabled: false });
    expect(statusFor(CATALOG_MANIFESTS[1], altarsOff, null)).toBe("disabled");
    expect(isPluginActive(CATALOG_MANIFESTS[0], altarsOff)).toBe(true);
  });

  it("can disable or remove one plugin without changing another", () => {
    let state = emptyPluginState();
    state = setPluginChoice(state, "z-trade-expedition", { enabled: false });
    expect(isPluginActive(CATALOG_MANIFESTS[0], state)).toBe(false);
    expect(isPluginActive(BUILTIN_MANIFESTS[0], state)).toBe(true);
    state = setPluginChoice(state, "awakened-poe-trade", { removed: true, enabled: false });
    const records = describePlugins(BUILTIN_MANIFESTS, state, {}, "builtin");
    expect(records.find((plugin) => plugin.manifest.id === "awakened-poe-trade")?.status).toBe("removed");
    expect(records.find((plugin) => plugin.manifest.id === "exiled-exchange-2")?.status).toBe("enabled");
    expect(removalKeepsOfficialApp("awakened-poe-trade")).toBe(true);
    expect(removalKeepsOfficialApp("z-trade-expedition")).toBe(false);
  });

  it("rejects a manifest that asks for another API version", () => {
    expect(() => parseManifest({ id: "bad", name: "Bad", version: "1", apiVersion: 2 })).toThrow(/apiVersion/);
  });

  it("loads a user plugin folder and reports a missing entry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-plugins-"));
    const good = join(dir, "example-hello");
    await mkdir(good);
    await writeFile(join(good, "plugin.json"), JSON.stringify({
      id: "example-hello",
      name: "Example Hello",
      version: "0.3.0",
      description: "Example",
      apiVersion: 1,
      entry: "index.cjs",
    }));
    await writeFile(join(good, "index.cjs"), "module.exports = { activate() {}, deactivate() {} };\n");
    const bad = join(dir, "broken");
    await mkdir(bad);
    await writeFile(join(bad, "plugin.json"), JSON.stringify({
      id: "broken-plugin",
      name: "Broken",
      version: "0.0.1",
      description: "Missing entry",
      apiVersion: 1,
      entry: "missing.cjs",
    }));
    const found = discoverUserPlugins(dir);
    expect(found.find((plugin) => plugin.manifest.id === "example-hello")?.error).toBeNull();
    expect(found.find((plugin) => plugin.manifest.id === "broken-plugin")?.error).toMatch(/missing\.cjs/);
  });
});

describe("price refresh policy", () => {
  it("defaults to 24 hours and keeps the interval inside 1 to 168", () => {
    expect(sanitizeSettings({}).priceRefreshHours).toBe(24);
    expect(sanitizeRefreshHours(0)).toBe(1);
    expect(sanitizeRefreshHours(200)).toBe(168);
    expect(sanitizeSettings({ priceRefreshHours: 12 }).priceRefreshHours).toBe(12);
  });

  it("asks a scan to refresh only after the saved download is older than the interval", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(scanNeedsPriceRefresh(null, now, 24)).toBe(true);
    expect(scanNeedsPriceRefresh("2026-12-27T11:00:00.000Z", now, 24)).toBe(false);
    expect(pricesAreStale("2026-12-26T11:00:00.000Z", now, 24)).toBe(true);
  });

  it("keeps the saved prices when a refresh returns no lines", () => {
    const previous = {
      game: "poe2" as const,
      league: { id: "Standard", name: "Standard" },
      leagues: [{ id: "Standard", name: "Standard" }],
      lines: fixture.lines.slice(0, 1),
      updatedAt: "2026-12-26T00:00:00.000Z",
      source: "https://poe.ninja",
      errors: [],
    };
    const failed = {
      ...previous,
      league: null,
      lines: [],
      updatedAt: null,
      errors: ["poe.ninja returned HTTP 503"],
    };
    expect(keepCachedBook(previous, failed).lines).toHaveLength(1);
    const merged = mergePriceSnapshot(
      { poe1: previous, poe2: previous, fetchedAt: previous.updatedAt },
      { poe1: failed, poe2: failed, fetchedAt: "2026-12-27T00:00:00.000Z" },
    );
    expect(merged.poe2.lines).toHaveLength(1);
    expect(merged.poe2.errors[0]).toMatch(/503/);
  });
});

describe("league and currency options", () => {
  it("stores the chosen league and display currency", () => {
    const settings = sanitizeSettings({
      leaguePoe1: "Standard",
      leaguePoe2: "Rise of the Abyssal",
      displayCurrency: "exalted",
      hotkey: "Ctrl+Shift+E",
    });
    expect(settings.leaguePoe1).toBe("Standard");
    expect(settings.leaguePoe2).toBe("Rise of the Abyssal");
    expect(settings.displayCurrency).toBe("exalted");
    expect(settings.hotkey).toBe("Ctrl+Shift+E");
  });

  it("formats a matched reward in the chosen currency", () => {
    const match = matchPriceName("Greater Exalted Orb", fixture.lines);
    const divine = formatMatchedPrice(match, 1, "divine");
    const exalted = formatMatchedPrice(match, 1, "exalted");
    expect(divine?.text).toMatch(/div$/);
    expect(exalted?.text).toMatch(/ex$/);
    expect(formatUnit({ divine: 2, exalted: 80, chaos: 200 }, "chaos")).toBe("200 chaos");
  });
});

describe("tray menu", () => {
  it("includes both checkers, Z Trade, a manual price update, and Options", () => {
    const records = [
      ...describePlugins(BUILTIN_MANIFESTS, emptyPluginState(), {}, "builtin"),
      ...describePlugins(CATALOG_MANIFESTS, emptyPluginState(), {}, "catalog"),
    ];
    const menu = buildTrayMenuModel(records);
    expect(menu.map((item) => item.label)).toEqual([
      "Awakened PoE Trade (PoE 1)",
      "Exiled Exchange 2 (PoE 2)",
      "Z Trade",
      "Update from poe.ninja",
      "Check for updates",
      "Options",
      "Quit",
    ]);
    const awakened = menu[0].submenu?.map((item) => item.label) ?? [];
    expect(awakened[0]).toBe("Settings/League");
    expect(awakened[1]).toBe("Open in Browser");
    expect(awakened[2]).toBe("Open config folder");
    expect(awakened[3]).toBe("Restart");
    expect(awakened[4]).toBe("Quit");
    expect(menu[0].submenu?.[3].enabled).toBe(true);
    expect(menu[0].submenu?.[4].enabled).toBe(true);
    expect(menu[2].submenu?.[1].label).toBe("Altars (Beta)");
  });

  it("hides a removed checker from the tray and leaves the other one", () => {
    const state = setPluginChoice(emptyPluginState(), "awakened-poe-trade", { removed: true, enabled: false });
    const menu = buildTrayMenuModel(describePlugins(BUILTIN_MANIFESTS, state, {}, "builtin"));
    expect(menu.some((item) => item.id === "awakened-poe-trade")).toBe(false);
    expect(menu.some((item) => item.id === "exiled-exchange-2")).toBe(true);
  });
});

describe("official checker tray actions", () => {
  it("offers Restart and Quit along with the other checker actions", () => {
    const actions = checkerTrayActions("poe1");
    expect(actions.filter((action) => action.available).map((action) => action.id)).toEqual([
      "settings-league",
      "open-browser",
      "open-config",
      "restart",
      "quit",
    ]);
    expect(settingsLeagueMessage("poe2", "Shift + Space")).toContain("Path of Exile 2");
    expect(readOverlayKey('{"overlayKey":"Ctrl + D"}')).toBe("Ctrl + D");
    expect(readOverlayKey(null)).toBe("Shift + Space");
  });

  it("finds a checker localhost port from netstat and accepts its config page", () => {
    const rows = parseNetstatListeners(`
  TCP    127.0.0.1:53122        0.0.0.0:0              LISTENING       4242
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       99
`);
    expect(portsForPids(rows, [4242])).toEqual([53122]);
    expect(configLooksLikeChecker({ version: "3.30.103", contents: { overlayKey: "Shift + Space" } })).toBe(true);
    expect(configLooksLikeChecker({ hello: true })).toBe(false);
  });
});
