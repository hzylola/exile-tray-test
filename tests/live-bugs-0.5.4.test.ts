import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyImageBytes, classifyRaster, ritualSignature } from "../src/core/router.js";
import { cropRaster, decodeImage, encodePng, resizeBilinear } from "../src/core/recognition/image.js";
import { favoursCues, probeFromParts, worldMapCues } from "../src/core/windowCues.js";
import { runeshapePresent } from "../src/core/router.js";
import { locateFavoursGrid } from "../src/core/recognition/altars/grid.js";
import { scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { detectRuneshapePanelDetailed } from "../src/core/recognition/panel.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { scanLogbookImage } from "../src/core/recognition/logbook.js";
import { calibrationForSize, clearCalibration } from "../src/core/calibration.js";
import { emptyConfirm, noteCheapCheck, noteFalseTrigger } from "../src/core/confirmTarget.js";
import { DebugRecorder } from "../src/core/debugRecord.js";
import { PriceLine } from "../src/core/prices/types.js";
import { mkdtempSync, readFileSync as read } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const ICONS = "/tmp/ritual-cache/png";

const home = {
  ritual: [`${INPUTS}/ritual-home-1.png`, `${INPUTS}/ritual-home-2.png`, `${INPUTS}/ritual-home-3.png`],
  logbook: [
    `${INPUTS}/logbook-1.png`,
    `${INPUTS}/logbook-2.png`,
    `${INPUTS}/logbook-3.png`,
    `${INPUTS}/logbook-bug2-world-covered.png`,
    `${INPUTS}/src-logbook-1-left.png`,
    `${INPUTS}/src-logbook-2-left.png`,
    `${INPUTS}/src-logbook-3-left.png`,
    `${INPUTS}/logbook-051-bug5-misrouted-ritual.png`,
    `${INPUTS}/logbook-051-stateshot-1.png`,
    `${INPUTS}/logbook-051-stateshot-2.png`,
    `${INPUTS}/logbook-051-stateshot-5.png`,
  ],
  expedition: [
    `${INPUTS}/expedition-bug5-misrouted-1.png`,
    `${INPUTS}/expedition-bug5-misrouted-2.png`,
    `${INPUTS}/expedition-bug6-no-recommended.png`,
    `${INPUTS}/expedition-bug7-gamble-vs-sub1c.png`,
    `${INPUTS}/expedition-bug9-auto-rescan-loop.png`,
    `${INPUTS}/expedition-051-fire-rewrite.png`,
  ],
  reject: [`${INPUTS}/auto-bug8-false-trigger-map.png`, `${INPUTS}/auto-051-bug2-false-trigger-map.png`, `${INPUTS}/01-options.png`],
};

const work = {
  ritual: [
    "/tmp/ritual-full/ritual-3.png",
    "/tmp/ritual-full/ritual-4.png",
    "/tmp/ritual-full/ritual-5.png",
    "/tmp/ritual-full/ritual-6.png",
    `${INPUTS}/debug-052/a1/state-2026-12-30T06-19-52-797Z.png`,
  ],
  logbook: [
    `${INPUTS}/logbook-work-1.png`,
    `${INPUTS}/logbook-work-2.png`,
    `${INPUTS}/logbook-work-3.png`,
    `${INPUTS}/logbook-work-4.png`,
    `${INPUTS}/logbook-work-5.png`,
    `${INPUTS}/debug-052/a3/state-2026-12-30T05-56-51-960Z.png`,
    `${INPUTS}/debug-052/a5/logbook-no-badges-overlay.png`,
    `${INPUTS}/debug-053/logbook-missed-sulphite-overlay.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-13-740Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-17-307Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-20-365Z-scan.png`,
  ],
  expedition: [
    `${INPUTS}/debug-052/a2/state-2026-12-30T06-11-02-351Z.png`,
    "/tmp/office-shots/combinations-1.jpg",
    `${INPUTS}/debug-053/rec/2026-12-30T07-46-38-045Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-49-11-678Z-scan.png`,
  ],
  reject: [
    `${INPUTS}/debug-052/a4/state-2026-12-30T06-17-35-957Z.png`,
    `${INPUTS}/debug-053/false-logbook-midrun.jpg`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-11-980Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-23-495Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-36-886Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-43-219Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-51-520Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-47-53-951Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-50-28-639Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-50-43-945Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-50-48-038Z-scan.png`,
  ],
  realAltars: [
    `${INPUTS}/debug-053/rec/2026-12-30T07-48-29-480Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-48-43-139Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-48-56-480Z-scan.png`,
    `${INPUTS}/debug-053/rec/2026-12-30T07-49-04-732Z-scan.png`,
  ],
};

function probe(path: string) {
  const image = decodeImage(readFileSync(path));
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

function favoursScanRect(image: ReturnType<typeof decodeImage>) {
  const grid = locateFavoursGrid(image);
  if (!grid) return null;
  const x = Math.max(0, Math.round(grid.x) - 80);
  const y = Math.max(0, Math.round(grid.y) - 140);
  return {
    x,
    y,
    width: Math.min(image.width - x, Math.round(grid.columns * grid.cell) + 220),
    height: Math.min(image.height - y, Math.round(grid.rows * grid.cell) + 280),
  };
}

function cheapKind(path: string): "expedition" | "altars" | "logbook" | "none" {
  const image = decodeImage(readFileSync(path));
  const top = cropRaster(image, { x: 0, y: 0, width: image.width, height: Math.max(32, Math.round(image.height * 0.12)) });
  const map = worldMapCues(probeFromParts(image.width, image.height, [{ image: top, x: 0, y: 0 }]));
  if (map.open) return "logbook";
  const runes = cropRaster(image, {
    x: 0,
    y: 0,
    width: Math.round(image.width * (image.width / Math.max(1, image.height) >= 2.15 ? 0.48 : 0.42)),
    height: image.height,
  });
  if (runeshapePresent(probeFromParts(image.width, image.height, [{ image: runes, x: 0, y: 0 }]))) return "expedition";
  const altars = cropRaster(image, {
    x: 0,
    y: 0,
    width: Math.round(image.width * 0.92),
    height: Math.round(image.height * 0.82),
  });
  if (favoursCues(probeFromParts(image.width, image.height, [{ image: altars, x: 0, y: 0 }])).open) return "altars";
  return "none";
}

function runesScanRect(image: ReturnType<typeof decodeImage>) {
  const panel = detectRuneshapePanelDetailed(image).detection?.panel;
  if (!panel) return null;
  return {
    x: 0,
    y: 0,
    width: Math.min(image.width, panel.x + panel.width + Math.round(image.height * 0.18)),
    height: image.height,
  };
}

describe("0.5.4 gates on the home dual-monitor setup", () => {
  for (const path of home.ritual) {
    it.skipIf(!existsSync(path))(`opens Favours on ${path.split("/").pop()}`, () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("altars");
      expect(classifyRaster(probe(path)).kind).toBe("altars");
      expect(favoursCues(probe(path)).open).toBe(true);
      expect(worldMapCues(probe(path)).open).toBe(false);
      expect(cheapKind(path)).toBe("altars");
    });
  }
  for (const path of home.logbook) {
    it.skipIf(!existsSync(path))(`opens the world map and not Favours on ${path.split("/").pop()}`, () => {
      expect(worldMapCues(probe(path)).open).toBe(true);
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("logbook");
      expect(favoursCues(probe(path)).open).toBe(false);
      expect(ritualSignature(probe(path))).toBe(false);
      expect(cheapKind(path)).toBe("logbook");
    });
  }
  for (const path of home.expedition) {
    it.skipIf(!existsSync(path))(`routes ${path.split("/").pop()} to Runes`, () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("expedition");
      expect(worldMapCues(probe(path)).open).toBe(false);
      expect(cheapKind(path)).toBe("expedition");
    });
  }
  for (const path of home.reject) {
    it.skipIf(!existsSync(path))(`rejects ${path.split("/").pop()}`, () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("none");
      expect(favoursCues(probe(path)).open).toBe(false);
      expect(cheapKind(path)).toBe("none");
    });
  }
});

describe("0.5.4 gates on the work ultrawide setup", () => {
  for (const path of work.ritual) {
    it.skipIf(!existsSync(path))(`opens Favours on ${path.split("/").pop()}`, () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("altars");
      expect(classifyRaster(probe(path)).kind).toBe("altars");
      expect(favoursCues(probe(path)).open).toBe(true);
      expect(cheapKind(path)).toBe("altars");
    });
  }
  for (const path of work.realAltars) {
    it.skipIf(!existsSync(path))(`accepts the live Favours probe ${path.split("/").pop()}`, () => {
      expect(classifyRaster(decodeImage(readFileSync(path))).kind).toBe("altars");
      expect(cheapKind(path)).toBe("altars");
    });
  }
  for (const path of work.logbook) {
    it.skipIf(!existsSync(path))(`opens the world map and not Favours on ${path.split("/").pop()}`, () => {
      expect(worldMapCues(probe(path)).open).toBe(true);
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("logbook");
      expect(favoursCues(probe(path)).open).toBe(false);
      expect(cheapKind(path)).toBe("logbook");
    });
  }
  for (const path of work.expedition) {
    it.skipIf(!existsSync(path))(`routes ${path.split("/").pop()} to Runes`, () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("expedition");
      expect(cheapKind(path)).toBe("expedition");
    });
  }
  for (const path of work.reject) {
    it.skipIf(!existsSync(path))(`rejects ${path.split("/").pop()}`, () => {
      const image = decodeImage(readFileSync(path));
      expect(classifyRaster(image).kind).toBe("none");
      expect(favoursCues(image).open).toBe(false);
      expect(worldMapCues(image).open).toBe(false);
      expect(cheapKind(path)).toBe("none");
    });
  }
});

describe("0.5.4 region-only scans", () => {
  it.skipIf(!existsSync(home.ritual[0]) || !existsSync(PRICES) || !existsSync(ICONS))("prices the home Favours window from its saved area", async () => {
    const image = decodeImage(readFileSync(home.ritual[0]));
    const rect = favoursScanRect(image);
    expect(rect).toBeTruthy();
    const full = await scanRitualImage(readFileSync(home.ritual[0]), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd", ocr: null });
    const crop = await scanRitualImage(encodePng(cropRaster(image, rect!)), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd", ocr: null });
    expect(crop.found).toBe(true);
    expect(crop.items.map((item) => item.name)).toEqual(full.items.map((item) => item.name));
    expect(Math.abs(crop.badges[0].anchor.x + rect!.x - full.badges[0].anchor.x)).toBeLessThanOrEqual(2);
  }, 60000);

  it.skipIf(!existsSync(work.ritual[0]) || !existsSync(PRICES) || !existsSync(ICONS))("prices the work Favours window from its saved area", async () => {
    const image = decodeImage(readFileSync(work.ritual[0]));
    const rect = favoursScanRect(image);
    expect(rect).toBeTruthy();
    const full = await scanRitualImage(readFileSync(work.ritual[0]), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd", ocr: null });
    const crop = await scanRitualImage(encodePng(cropRaster(image, rect!)), { prices: prices(), iconDir: ICONS, displayCurrency: "ecd", ocr: null });
    expect(crop.found).toBe(true);
    expect(crop.items.map((item) => `${item.name} ${item.priceText}`)).toEqual(full.items.map((item) => `${item.name} ${item.priceText}`));
  }, 60000);

  it.skipIf(!existsSync(home.expedition[0]) || !existsSync(PRICES))("reads the home Runes panel from the left strip", async () => {
    const image = decodeImage(readFileSync(home.expedition[0]));
    const rect = runesScanRect(image);
    expect(rect).toBeTruthy();
    expect(rect!.width).toBeLessThan(image.width);
    const ocr = createTesseractEngine();
    const full = await scanRuneshapeImage(readFileSync(home.expedition[0]), { prices: prices(), displayCurrency: "ecd", ocr });
    const crop = await scanRuneshapeImage(encodePng(cropRaster(image, rect!)), { prices: prices(), displayCurrency: "ecd", ocr });
    await ocr.close?.();
    expect(crop.found).toBe(true);
    expect(crop.rows.map((row) => row.cleaned)).toEqual(full.rows.map((row) => row.cleaned));
  }, 30000);

  it.skipIf(!existsSync(work.expedition[0]) || !existsSync(PRICES))("reads the work Runes panel from the left strip", async () => {
    const image = decodeImage(readFileSync(work.expedition[0]));
    const rect = runesScanRect(image);
    expect(rect).toBeTruthy();
    const ocr = createTesseractEngine();
    const crop = await scanRuneshapeImage(encodePng(cropRaster(image, rect!)), { prices: prices(), displayCurrency: "ecd", ocr });
    await ocr.close?.();
    expect(crop.rows.map((row) => row.cleaned)).toEqual([
      "6x Blacksmith's Whetstone",
      "1x Protective Alloy",
      "1x Chaos orb",
    ]);
  }, 30000);

  it.skipIf(!existsSync(`${INPUTS}/debug-053/logbook-missed-sulphite-overlay.png`))("reads the clipped Sulphite row and keeps the tooltip rect", async () => {
    const ocr = createTesseractEngine();
    const scan = await scanLogbookImage(readFileSync(`${INPUTS}/debug-053/logbook-missed-sulphite-overlay.png`), ocr);
    await ocr.close?.();
    expect(scan.rows.map((row) => row.name)).toContain("Sulphite!");
    expect(scan.rows.every((row) => row.raw.length > 0)).toBe(true);
    expect(scan.tooltip).toBeTruthy();
  }, 20000);
});

describe("0.5.4 watch rules", () => {
  it("confirms a target only after a second matching check and backs off after a false trigger", () => {
    let state = emptyConfirm();
    const first = noteCheapCheck(state, "altars", 1000);
    expect(first.action).toBe("confirm");
    const second = noteCheapCheck(first.state, "altars", 1070);
    expect(second.action).toBe("scan");
    state = noteFalseTrigger(second.state, "altars", 1100);
    expect(noteCheapCheck(state, "altars", 1200).action).toBe("idle");
    expect(noteCheapCheck(state, "altars", 2700).action).toBe("confirm");
  });

  it("keeps a saved area until the window size changes, and recalibrate only forgets it", () => {
    const saved = {
      expedition: { rect: { x: 0, y: 0, width: 100, height: 100 }, windowWidth: 3440, windowHeight: 1440, dpiScale: 1 },
      altars: null,
    };
    expect(calibrationForSize(saved, 3440, 1440, 1).expedition).toBeTruthy();
    expect(calibrationForSize(saved, 3840, 1080, 1).expedition).toBeNull();
    expect(clearCalibration()).toEqual({ expedition: null, altars: null });
  });

  it("appends debug lines and records the capture fields", async () => {
    const folder = mkdtempSync(join(tmpdir(), "exile-debug-054-"));
    const recorder = new DebugRecorder();
    recorder.start(folder);
    recorder.noteCheck({
      at: "now",
      pixel: "pixel-pass",
      route: "altars",
      changeDistance: 0.1,
      decision: "scan",
      stalls: "none",
      captureMethod: "wgc",
      captureMs: 4,
      scanMs: 12,
      gapMs: 16,
      cues: "favours-x,favours-banner",
      firstCheck: "altars",
      secondCheck: "altars",
      trigger: "altars",
      ocrRows: "Sulphite!",
      ocrRaw: "Suiphitel",
    });
    const zip = await recorder.finish();
    expect(zip).toBeTruthy();
    const packed = read(zip!);
    expect(packed.includes(Buffer.from("capture=wgc"))).toBe(true);
    expect(packed.includes(Buffer.from("ocr=Sulphite!"))).toBe(true);
    expect(packed.includes(Buffer.from("raw=Suiphitel"))).toBe(true);
    expect(packed.includes(Buffer.from("checks.log"))).toBe(true);
  });

  it("keeps the parked capture helper out of the app and uses the safe capture", () => {
    expect(existsSync(new URL("../parked/experimental-capture/native/exile-capture.cpp", import.meta.url))).toBe(true);
    expect(existsSync(new URL("../native/exile-capture.cpp", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../resources/exile-capture.exe", import.meta.url))).toBe(false);
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(main).toContain("windowsHost.capture");
    expect(main).not.toContain("captureClient");
    expect(main).not.toContain("exile-capture");
    expect(main).not.toContain("holdAtlas");
    expect(main).toContain("CONFIRM_WAIT_MS");
  });
});
