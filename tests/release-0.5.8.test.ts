import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cheapTargetFromImage } from "../src/core/cheapTarget.js";
import { expeditionWorthDrawing } from "../src/core/expeditionDraw.js";
import { cropRaster, decodeImage, encodePng, resizeBilinear } from "../src/core/recognition/image.js";
import { locateFavoursGrid } from "../src/core/recognition/altars/grid.js";
import { scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { classifyRaster, runeshapePresent } from "../src/core/router.js";
import { formatCurrentShot, formatLastScan, StateShotBuffer } from "../src/core/stateShot.js";
import { PriceLine } from "../src/core/prices/types.js";
import { favoursConfirmed, worldMapCues } from "../src/core/windowCues.js";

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

const missShots = [1, 2, 3, 4, 5].map((n) => `${INPUTS}/debug-056/altars-miss-${n}.png`);
const ritualShots = [
  `${INPUTS}/ritual-home-1.png`,
  `${INPUTS}/ritual-home-2.png`,
  `${INPUTS}/ritual-home-3.png`,
  "/tmp/ritual-full/ritual-3.png",
  "/tmp/ritual-full/ritual-4.png",
  "/tmp/ritual-full/ritual-5.png",
  "/tmp/ritual-full/ritual-6.png",
];
const falseTriggers = [
  `${INPUTS}/auto-bug8-false-trigger-map.png`,
  `${INPUTS}/auto-051-bug2-false-trigger-map.png`,
  `${INPUTS}/01-options.png`,
  `${INPUTS}/debug-052/a4/state-2026-12-30T06-17-35-957Z.png`,
  `${INPUTS}/debug-053/false-logbook-midrun.jpg`,
];

describe("0.5.8 state shot", () => {
  it("keeps one scan and names the current and last-scan reports", () => {
    const buffer = new StateShotBuffer();
    buffer.push({
      at: "t1",
      frame: Buffer.from("scan"),
      route: "altars",
      reason: "Ritual Favours window",
      changeDistance: 1,
      rows: ["The Surrender 1.9 ex"],
      recommendation: null,
      decision: "drew",
      overlayVisible: true,
      timings: { scanMs: 12 },
      stalls: [],
      badges: [],
      imageWidth: 1920,
      imageHeight: 1080,
    });
    expect(buffer.size).toBe(1);
    const current = formatCurrentShot("0.5.8", {
      at: "now",
      width: 1920,
      height: 1080,
      route: "altars",
      decision: "drew",
      reason: "Ritual Favours window",
    });
    expect(current).toContain("shot: current");
    expect(current).toContain("fresh full-resolution capture");
    expect(current).toContain("decision: drew");
    const last = formatLastScan(buffer.snapshot()[0], "0.5.8");
    expect(last).toContain("shot: last-scan");
    expect(last).toContain("The Surrender 1.9 ex");
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const shot = source.slice(source.indexOf("async function handleDebugShot"), source.indexOf("async function startDebugRecording"));
    expect(shot).toContain("captureFullPng");
    expect(shot).toContain("state-${stamp}-current");
    expect(shot).toContain("state-${stamp}-last-scan");
    expect(shot).not.toContain("overlay-shot");
    expect(shot).not.toContain("state-${stamp}-${index}");
    expect(source).toContain("if (!matched && settings.debugShot)");
    expect(source).not.toContain("overlay-shot");
  });
});

describe("0.5.8 single-row Runeshape", () => {
  it("auto-detects the one-row Ire of Aldur panel and prices it", async () => {
    const path = `${INPUTS}/debug-056/single-row-ire-of-aldur.png`;
    expect(existsSync(path), path).toBe(true);
    const image = decodeImage(readFileSync(path));
    const left = cropRaster(image, { x: 0, y: 0, width: Math.floor(image.width / 2), height: image.height });
    expect(classifyRaster(left).kind).toBe("expedition");
    const probe = left.width <= 640 ? left : resizeBilinear(left, 640, Math.max(1, Math.round(left.height * 640 / left.width)));
    expect(runeshapePresent(probe)).toBe(true);
    expect(cheapTargetFromImage(probe, { width: left.width, height: left.height }, flags, { expedition: null, altars: null }).target).toBe("expedition");
    const scan = await scanRuneshapeImage(encodePng(left), {
      prices: prices(),
      displayCurrency: "ecd",
      ocr: createTesseractEngine(),
    });
    expect(scan.rows.some((row) => /ire of aldur/i.test(`${row.cleaned} ${row.raw} ${row.name} ${row.matchedName ?? ""}`))).toBe(true);
    expect(scan.rows.some((row) => row.priceText && row.priceText !== "No poe.ninja data")).toBe(true);
    expect(expeditionWorthDrawing(scan.rows, scan.badges)).toBe(true);
  }, 60000);

  it("does not open the existing false-trigger fixtures", () => {
    for (const path of falseTriggers) {
      expect(existsSync(path), path).toBe(true);
      const { image, probe } = probeOf(path);
      expect(classifyRaster(image).kind, path).toBe("none");
      expect(cheapTargetFromImage(probe, { width: image.width, height: image.height }, flags, { expedition: null, altars: null }).target, path).toBeNull();
    }
  });
});

describe("0.5.8 Altars misses", () => {
  it("routes and locates every Deforestation Favours shot", () => {
    for (const path of missShots) {
      expect(existsSync(path), path).toBe(true);
      const { image, probe } = probeOf(path);
      const decision = classifyRaster(image);
      expect(decision.kind, `${path} ${decision.reason}`).toBe("altars");
      expect(cheapTargetFromImage(probe, { width: image.width, height: image.height }, flags, { expedition: null, altars: null }).target, path).toBe("altars");
      expect(favoursConfirmed(image) || favoursConfirmed(probe), path).toBe(true);
      const grid = locateFavoursGrid(image);
      expect(grid, path).toBeTruthy();
      expect(grid!.x, path).toBeGreaterThan(280);
      expect(grid!.x, path).toBeLessThan(330);
    }
  });

  it("prices every Deforestation Favours shot and reuses a valid saved grid", async () => {
    for (const path of missShots) {
      const started = Date.now();
      const scan = await scanRitualImage(readFileSync(path), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd" });
      expect(scan.found, path).toBe(true);
      expect(scan.items.filter((item) => item.name).length, path).toBeGreaterThan(0);
      expect(scan.items.some((item) => item.priceText && item.priceText !== "No poe.ninja data"), path).toBe(true);
      expect(scan.grid!.x, path).toBeGreaterThan(280);
      expect(scan.grid!.x, path).toBeLessThan(330);
      console.log(`${path} ${scan.items.length} items in ${Date.now() - started}ms grid ${scan.grid!.x.toFixed(1)},${scan.grid!.y.toFixed(1)}`);
    }
    const path = missShots[0];
    const image = decodeImage(readFileSync(path));
    const grid = locateFavoursGrid(image)!;
    const reused = await scanRitualImage(readFileSync(path), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd", grid });
    expect(reused.grid!.x).toBeCloseTo(grid.x, 0);
    const shifted = await scanRitualImage(readFileSync(path), {
      prices: prices(),
      iconDir: ICONS,
      displayCurrency: "ecd",
      grid: { ...grid, x: grid.x + grid.cell * 3 },
    });
    expect(shifted.grid!.x).toBeGreaterThan(280);
    expect(shifted.grid!.x).toBeLessThan(330);
  }, 180000);

  it("still finds the earlier home and work Ritual fixtures", async () => {
    for (const path of ritualShots) {
      expect(existsSync(path), path).toBe(true);
      const image = decodeImage(readFileSync(path));
      expect(classifyRaster(image).kind, path).toBe("altars");
      const grid = locateFavoursGrid(image);
      expect(grid, path).toBeTruthy();
      const scan = await scanRitualImage(readFileSync(path), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd" });
      expect(scan.found, path).toBe(true);
      expect(scan.items.some((item) => item.name), path).toBe(true);
    }
  }, 180000);

  it("keeps the covered world-map fixtures on the map route", () => {
    for (const path of [`${INPUTS}/logbook-bug2-world-covered.png`, `${INPUTS}/logbook-work-5.png`, `${INPUTS}/logbook-1.png`]) {
      const { image, probe } = probeOf(path);
      expect(classifyRaster(image).kind, path).toBe("logbook");
      expect(worldMapCues(probe).open || worldMapCues(image).open, path).toBe(true);
      expect(cheapTargetFromImage(probe, { width: image.width, height: image.height }, flags, { expedition: null, altars: null }).target, path).toBe("map");
    }
  });
});
