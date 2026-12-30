import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CheckerLocator } from "../src/main/checkerLocate.js";
import { shouldUsePluginScan } from "../src/core/plugins/scanLib.js";
import { sanitizeSettings } from "../src/core/settings.js";

describe("checker lookup cache", () => {
  it("keeps a missing checker path until the lookup is invalidated", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-locate-cache-"));
    const exe = join(dir, "Awakened PoE Trade.exe");
    let configured = "";
    const locator = new CheckerLocator(join(dir, "remembered.json"), join(dir, "missing.ps1"), () => configured);
    expect(locator.path("poe1", [])).toBeNull();
    writeFileSync(exe, "");
    configured = exe;
    expect(locator.path("poe1", [])).toBeNull();
    locator.invalidate();
    expect(locator.path("poe1", [])).toBe(exe);
  });
});

describe("installed plugin scan library", () => {
  it("does not use an older plugin scan library that does not know Chaos + Divine", () => {
    const oldSource = 'if (currency === "ecd") return formatTiered(value, rates);';
    const currentSource = 'if (currency === "cd") return formatChaosDivine(value);';
    expect(shouldUsePluginScan("0.4.4", "0.4.9", oldSource)).toBe(false);
    expect(shouldUsePluginScan("0.4.8", "0.4.9", currentSource)).toBe(false);
    expect(shouldUsePluginScan("0.4.9", "0.4.9", currentSource)).toBe(true);
    expect(sanitizeSettings({ displayCurrency: "cd" }).displayCurrency).toBe("cd");
  });
});

describe("options currency and refresh", () => {
  it("saves the display currency from the dropdown and renders Prices when that tab opens", () => {
    const renderer = readFileSync(new URL("../src/renderer/app.js", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(renderer).toContain("saveDisplayCurrency");
    expect(renderer).toContain('if (tab === "prices") renderPrices()');
    expect(renderer).toContain("statusRenderKey");
    expect(renderer).toContain("pluginRenderKey");
    expect(renderer).toContain("rowsUnchanged");
    expect(main).toContain("settings.displayCurrency");
    expect(main).not.toContain("settings = { ...settings, displayCurrency:");
    expect(main).toContain("prices:update");
    expect(main).toContain("mainWindow.isVisible()");
    expect(main).toContain("version: VERSION");
    const rendererStatus = readFileSync(new URL("../src/renderer/app.js", import.meta.url), "utf8");
    expect(rendererStatus).toContain("Installed version");
  });
});
