import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { altarsCaptureForFrame, altarsRectForGrid, favoursRegionCutOff, savedAltarsFitsWindow } from "../src/core/altarsRegion.js";
import { planAutoScan } from "../src/core/autoScanPath.js";
import { cheapTargetFromImage } from "../src/core/cheapTarget.js";
import { decodeImage, resizeBilinear } from "../src/core/recognition/image.js";
import { locateFavoursGrid } from "../src/core/recognition/altars/grid.js";
import { gridFromFavoursChrome } from "../src/core/recognition/altars/favoursChrome.js";
import { ritualPanelPresent, scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { formatCurrentShot, formatLastScan, StateShotBuffer } from "../src/core/stateShot.js";
import { favoursCues } from "../src/core/windowCues.js";
import { PriceLine } from "../src/core/prices/types.js";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const ICONS = "/tmp/ritual-cache/png";
const flags = { runeshapeAuto: true, altarsAuto: true, logbookAuto: true };

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

function probeOf(path: string) {
  const image = decodeImage(readFileSync(path));
  const probe = image.width <= 640 ? image : resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
  return { image, probe };
}

const partialShots = [
  `${INPUTS}/debug-058/altars-partial-last-scan.jpg`,
  `${INPUTS}/debug-058/altars-partial-current.jpg`,
];
const friendCrop = `${INPUTS}/debug-058/friend-et056/state-2026-12-31T21-09-49-531Z-1.png`;

describe("0.5.9 Altars first-row lock", () => {
  it("prices every reward on the 3440x1440 partial Favours shots", async () => {
    for (const path of partialShots) {
      expect(existsSync(path), path).toBe(true);
      const image = decodeImage(readFileSync(path));
      const grid = locateFavoursGrid(image);
      expect(grid, path).toBeTruthy();
      expect(grid!.x, path).toBeGreaterThan(840);
      expect(grid!.x, path).toBeLessThan(856);
      expect(grid!.y, path).toBeGreaterThan(348);
      expect(grid!.y, path).toBeLessThan(362);
      const scan = await scanRitualImage(readFileSync(path), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd" });
      expect(scan.found, path).toBe(true);
      const named = scan.items.filter((item) => item.name);
      expect(named.length, path).toBe(scan.items.length);
      expect(named.some((item) => item.column === 0 && item.row === 0), path).toBe(true);
      expect(named.some((item) => item.column === 1 && item.row === 0), path).toBe(true);
      expect(named.every((item) => item.priceText && item.priceText !== "?"), path).toBe(true);
      console.log(`${path} ${named.map((item) => `${item.column},${item.row} ${item.name} ${item.priceText}`).join(" | ")}`);
    }
  }, 120000);
});

describe("0.5.9 saved Altars region", () => {
  it("does not treat the shifted friend crop as a Favours window", async () => {
    expect(existsSync(friendCrop), friendCrop).toBe(true);
    const bytes = readFileSync(friendCrop);
    const image = decodeImage(bytes);
    expect(image.width).toBe(851);
    expect(image.height).toBe(806);
    expect(favoursCues(image).open).toBe(false);
    expect(gridFromFavoursChrome(image)).toBeNull();
    const grid = locateFavoursGrid(image);
    expect(grid).toBeTruthy();
    expect(favoursRegionCutOff(image, grid!)).toBe(true);
    expect(ritualPanelPresent(bytes)).toBe(false);
    const scan = await scanRitualImage(bytes, { prices: prices(), iconDir: ICONS, displayCurrency: "ecd" });
    expect(scan.found).toBe(false);
    expect(scan.items).toEqual([]);
  }, 30000);

  it("keeps a matching saved region and relocates a shifted one", () => {
    const path = `${INPUTS}/ritual-home-1.png`;
    const { image, probe } = probeOf(path);
    const grid = locateFavoursGrid(image)!;
    const saved = {
      rect: altarsRectForGrid(grid, image),
      grid,
      windowWidth: image.width,
      windowHeight: image.height,
      dpiScale: 1,
    };
    expect(savedAltarsFitsWindow(image, saved)).toBe(true);
    expect(altarsCaptureForFrame(image, saved)?.reused).toBe(true);
    expect(planAutoScan(image, { expedition: null, altars: saved }).capture).toBe("region");

    const shifted = {
      ...saved,
      rect: { ...saved.rect, x: Math.max(0, saved.rect.x - 160), width: saved.rect.width - 40 },
      grid: { ...grid, x: grid.x - 160 },
    };
    expect(savedAltarsFitsWindow(image, shifted)).toBe(false);
    const recovered = altarsCaptureForFrame(image, shifted);
    expect(recovered?.reused).toBe(false);
    expect(recovered!.grid.x).toBeGreaterThan(280);
    expect(recovered!.grid.x).toBeLessThan(330);
    const plan = planAutoScan(image, { expedition: null, altars: shifted });
    expect(plan.route).toBe("altars");
    expect(plan.capture).toBe("full");
    expect(plan.rect!.x).toBeGreaterThan(180);
    expect(cheapTargetFromImage(probe, { width: image.width, height: image.height }, flags, { expedition: null, altars: shifted }).target).toBe("altars");
  });

  it("saves an Altars region only when the grid agrees with the window chrome", () => {
    const source = readFileSync(new URL("../src/main/watchWorker.ts", import.meta.url), "utf8");
    expect(source).toContain("gridAgreesWithChrome(grid, chrome)");
    expect(source).toContain("altars-fit");
    const host = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(host).toContain("altars saved region discarded");
    expect(host).toContain("finishStartedStateShot");
  });
});

describe("0.5.9 state shot", () => {
  it("records the latest Altars decision and real scan timings", () => {
    const buffer = new StateShotBuffer();
    buffer.push({
      at: "t1",
      frame: Buffer.from("scan"),
      route: "altars",
      reason: "Ritual Favours window",
      changeDistance: 1,
      rows: ["Omen of Sinistral Annulment 6.95 div"],
      recommendation: null,
      decision: "drew",
      overlayVisible: true,
      timings: { captureMs: 400, classifyMs: 1741, ocrMs: 0, scanMs: 6116 },
      stalls: [],
      badges: [],
      imageWidth: 3440,
      imageHeight: 1440,
    });
    buffer.rememberCheck({
      at: "t2",
      frame: Buffer.from("probe"),
      route: "altars",
      decision: "drew",
      reason: "Ritual Favours window",
      imageWidth: 640,
      imageHeight: 268,
    });
    const current = formatCurrentShot("0.5.9", {
      at: "now",
      width: 3440,
      height: 1440,
      route: buffer.latestCheck()!.route,
      decision: buffer.latestCheck()!.decision,
      reason: buffer.latestCheck()!.reason,
    });
    expect(current).toContain("decision: drew");
    expect(current).toContain("reason: Ritual Favours window");
    expect(current).not.toContain("no check yet");
    const last = formatLastScan(buffer.snapshot()[0], "0.5.9");
    expect(last).toContain("ocrMs: 0");
    expect(last).toContain("scanMs: 6116");
    expect(last).toContain("Omen of Sinistral Annulment 6.95 div");
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const note = source.slice(source.indexOf("function noteDebugCheck"), source.indexOf("function rememberStateDecision"));
    expect(note).toContain("rememberStateDecision");
    expect(note.indexOf("rememberStateDecision")).toBeLessThan(note.indexOf("if (!debugRecorder.active) return"));
    const shot = source.slice(source.indexOf("async function handleDebugShot"), source.indexOf("async function startDebugRecording"));
    expect(shot).toContain("failures.push");
    expect(shot).toContain("partial:");
    expect(shot).toContain("savedCurrent");
    expect(shot).toContain("savedLast");
    const result = source.slice(source.indexOf("function noteShotResult"), source.indexOf("function ocrTextInWorker"));
    expect(result).toContain("scan.items");
    expect(result).toContain("scan.elapsedMs");
    expect(result).toContain("rememberStateDecision");
  });
});
