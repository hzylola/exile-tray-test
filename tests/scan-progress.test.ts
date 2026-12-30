import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scanRuneshapeImage, ScanProgress } from "../src/core/recognition/scan.js";
import { PriceLine } from "../src/core/prices/types.js";
import { OcrEngine } from "../src/core/recognition/ocr.js";
import { Raster } from "../src/core/recognition/image.js";

const fixtureDir = join(__dirname, "fixtures/runeshape");
const prices = (JSON.parse(readFileSync(join(fixtureDir, "poe2-prices.json"), "utf8")) as { lines: PriceLine[] }).lines;
const screenshot = [join(fixtureDir, "combinations-3.jpg"), "/tmp/office-shots/combinations-3.jpg"].find((path) => existsSync(path));
const skillPanel = ["/tmp/office-skills/office-skills.jpg", "/tmp/office-shots/combinations-2.jpg"].find((path) => existsSync(path));

describe("scan progress", () => {
  it.skipIf(!screenshot)("reports detected rows before each finished reward", async () => {
    let reads = 0;
    const ocr: OcrEngine = {
      async recognize(_image: Raster, psm) {
        reads += 1;
        if (psm === "11") return "Runeshape Combinations";
        if (reads < 4) return "1x Vorana's Saga";
        return "3x Greater Exalted Orb";
      },
    };
    const events: ScanProgress[] = [];
    const scan = await scanRuneshapeImage(readFileSync(screenshot!), {
      prices,
      ocr,
      onProgress: (progress) => events.push(progress),
    });
    expect(scan.found).toBe(true);
    expect(events[0]?.type).toBe("rows");
    if (events[0]?.type === "rows") expect(events[0].anchors.length).toBe(scan.rows.length);
    const finished = events.filter((event) => event.type === "row");
    expect(finished.length).toBe(scan.rows.length);
    expect(finished.some((event) => event.type === "row" && event.badge)).toBe(true);
  });

  it.skipIf(!skillPanel)("replaces a skill-row placeholder with its label", async () => {
    const events: ScanProgress[] = [];
    const scan = await scanRuneshapeImage(readFileSync(skillPanel!), {
      prices,
      onProgress: (progress) => events.push(progress),
    });
    expect(scan.found).toBe(true);
    expect(scan.status).toBeNull();
    expect(scan.badges.length).toBe(scan.rows.length);
    expect(scan.badges.every((badge) => badge.label === "no-data" || badge.label === "not-tradeable")).toBe(true);
    expect(scan.badges.some((badge) => badge.priceText === "Not tradeable" && badge.sizePx === 12 && badge.trend == null)).toBe(true);
    const finished = events.filter((event) => event.type === "row");
    expect(finished.length).toBe(scan.rows.length);
    expect(finished.every((event) => event.type === "row" && event.badge && event.row.raw)).toBe(true);
    expect(scan.rows.every((row) => row.unpricedReason)).toBe(true);
  }, 30000);

  it("keeps the overlay out of the capture path", () => {
    const overlay = readFileSync(join(__dirname, "../src/main/overlay.ts"), "utf8");
    const main = readFileSync(join(__dirname, "../src/main/index.ts"), "utf8");
    const renderer = readFileSync(join(__dirname, "../src/renderer/overlay.js"), "utf8");
    const worker = readFileSync(join(__dirname, "../src/main/scanWorker.ts"), "utf8");
    expect(worker).toContain("forgetPluginModules");
    expect(worker).toContain("require.cache");
    expect(overlay).not.toContain("setContentProtection");
    expect(overlay).toContain("hideForCapture");
    expect(main).toContain("beginScanSession");
    expect(main).toContain("hideForCapture");
    expect(main).toContain("CAPTURE_SETTLE_MS");
    expect(main).toContain("scanDismissed");
    expect(main).toContain("Scanning");
    expect(renderer).toContain("Scanning…");
    expect(renderer).toContain("placeholder");
    expect(renderer).toContain("gamble");
    expect(renderer).toContain("badge.low && badge.high");
    const css = readFileSync(join(__dirname, "../src/renderer/overlay.css"), "utf8");
    expect(css).toContain("#b04cff");
    expect(main).toContain("progress.badge.low");
    expect(overlay).toContain("low: badge.low");
    expect(overlay).toContain("trend: badge.trend");
    expect(overlay).toContain("sizePx: badge.sizePx");
    expect(renderer).toContain("badge.trend");
    expect(renderer).not.toContain("badge.detail");
    expect(renderer).not.toContain("totalChange");
    expect(worker).toContain("withoutQuantityBreakdown");
    expect(worker).toContain("detail: null");
    expect(renderer).not.toContain("+46");
    const prices = readFileSync(join(__dirname, "../src/renderer/app.js"), "utf8");
    expect(prices).toContain("ratesFromLines(lines)");
    expect(prices).toContain("Chaos + Divine");
    expect(renderer).toContain("No poe.ninja data");
    expect(renderer).toContain("Not tradeable");
    expect(css).toContain("label-not-tradeable");
    expect(css).toContain("font-size: 12px");
    const scanSource = readFileSync(join(__dirname, "../src/core/recognition/scan.ts"), "utf8");
    expect(scanSource).toContain("No poe.ninja data");
    expect(scanSource).not.toContain('priceText = "?"');
    const plugin = readFileSync(join(__dirname, "../plugins/z-trade-expedition/index.cjs"), "utf8");
    expect(plugin).toContain("!badge.label");
  });
});
