import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyImageBytes, classifyRaster } from "../src/core/router.js";
import { decodeImage, resizeBilinear } from "../src/core/recognition/image.js";
import { findLogbookTooltip, scanLogbookImage } from "../src/core/recognition/logbook.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { ritualBadgeSizePx, layoutRitualBadges, estimateRitualBadgeWidth } from "../src/core/recognition/altars/badgeLayout.js";
import { sameDrawnResult, logbookDrawn } from "../src/core/scanDraw.js";
import { lockMatchesWindow } from "../src/core/regionLock.js";
import { sanitizeSettings } from "../src/core/settings.js";
import { DEFAULT_RUMOURS } from "../src/core/rumours.js";
import { PriceLine } from "../src/core/prices/types.js";
import { badgeFontPx } from "../src/core/prices/displayCurrency.js";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const ICONS = "/tmp/ritual-cache/png";
const RING = "/tmp/ritual-samples/ritual-2.jpg";

function probeOf(path: string) {
  const image = decodeImage(readFileSync(path));
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

const expectedRows: Record<string, string[]> = {
  "logbook-051-stateshot-1.png": ["A good fellow", "Wild roaming free", "Warm but risky"],
  "logbook-051-stateshot-2.png": ["Endless cliffs", "Wild roaming free", "A good fellow"],
  "logbook-051-stateshot-3.png": ["Unknown ruins", "Nothin' to drink", "Bleak and awful"],
  "logbook-051-stateshot-4.png": ["Reflective waters", "Endless cliffs", "It's dry at least"],
  "logbook-051-stateshot-5.png": ["Bleak and awful", "The last to fall", "A good fellow"],
};

describe("0.5.2 live regressions", () => {
  it.skipIf(!existsSync(`${INPUTS}/auto-051-bug2-false-trigger-map.png`))("does not treat the brown map floor or the side monitor as a scan target", () => {
    const path = `${INPUTS}/auto-051-bug2-false-trigger-map.png`;
    expect(classifyImageBytes(readFileSync(path)).kind).toBe("none");
    expect(classifyRaster(probeOf(path)).kind).toBe("none");
  });

  it.skipIf(!existsSync(`${INPUTS}/logbook-051-bug5-misrouted-ritual.png`))("routes the Atlas tooltip to Logbook on the hotkey capture and the automatic probe", () => {
    const path = `${INPUTS}/logbook-051-bug5-misrouted-ritual.png`;
    expect(classifyImageBytes(readFileSync(path)).kind).toBe("logbook");
    expect(classifyRaster(probeOf(path)).kind).toBe("logbook");
  });

  for (const [name, rows] of Object.entries(expectedRows)) {
    const path = `${INPUTS}/${name}`;
    it.skipIf(!existsSync(path) || !existsSync(PRICES))(`reads every rumour on ${name} and pins each badge to its own line`, async () => {
      expect(classifyImageBytes(readFileSync(path)).kind).toBe("logbook");
      expect(classifyRaster(probeOf(path)).kind).toBe("logbook");
      const scan = await scanLogbookImage(readFileSync(path), createTesseractEngine());
      expect(scan.rows.map((row) => row.name)).toEqual(rows);
      const image = decodeImage(readFileSync(path));
      const tooltip = findLogbookTooltip(image);
      expect(tooltip).toBeTruthy();
      for (const badge of scan.badges) {
        const line = scan.rows.find((row) => row.name === badge.name);
        expect(line).toBeTruthy();
        expect(Math.abs(badge.anchor.y - (badge.box.y + badge.box.height / 2))).toBeLessThan(tooltip!.height);
      }
      const ordered = [...scan.badges].sort((a, b) => a.anchor.y - b.anchor.y);
      expect(ordered.map((badge) => badge.name)).toEqual(rows);
    });
  }

  it.skipIf(!existsSync(`${INPUTS}/expedition-051-fire-rewrite.png`) || !existsSync(PRICES))("reads the Expedition panel beside the animated fire", async () => {
    const path = `${INPUTS}/expedition-051-fire-rewrite.png`;
    expect(classifyImageBytes(readFileSync(path)).kind).toBe("expedition");
    const scan = await scanRuneshapeImage(readFileSync(path), { prices: prices(), displayCurrency: "ecd", ocr: createTesseractEngine() });
    expect(scan.rows.map((row) => row.cleaned)).toEqual([
      "1x Swift Alloy",
      "2x Chaos Orb",
      "3x Orb of Alchemy",
      "3x Exalted Orb",
      "1x Orb of Alchemy",
      "1x Chaos Orb",
      "2x Exalted Orb",
      "1x Runic Alloy",
      "1x Regal orb",
      "1x Exalted orb",
    ]);
  });

  it("keeps the same drawn result from redrawing", () => {
    const drawn = logbookDrawn([{ name: "Unknown ruins", rank: "S" }]);
    expect(sameDrawnResult(drawn, logbookDrawn([{ name: "Unknown ruins", rank: "S" }]))).toBe(true);
    expect(sameDrawnResult(drawn, logbookDrawn([{ name: "Bleak and awful", rank: "A" }]))).toBe(false);
  });

  it("drops a saved region when the window size or DPI scale changes", () => {
    const lock = {
      kind: "expedition" as const,
      rect: { x: 10, y: 10, width: 100, height: 200 },
      captureWidth: 1920,
      captureHeight: 1080,
      windowWidth: 1920,
      windowHeight: 1080,
      dpiScale: 1,
    };
    expect(lockMatchesWindow(lock, { windowWidth: 1920, windowHeight: 1080, dpiScale: 1 })).toBe(true);
    expect(lockMatchesWindow(lock, { windowWidth: 1600, windowHeight: 900, dpiScale: 1 })).toBe(false);
    expect(lockMatchesWindow(lock, { windowWidth: 1920, windowHeight: 1080, dpiScale: 1.25 })).toBe(false);
  });

  it("defaults both Expedition automatic checks on and can turn either one off", () => {
    const settings = sanitizeSettings(null);
    expect(settings.runeshapeAutomatic).toBe(true);
    expect(settings.logbookAutomatic).toBe(true);
    const split = sanitizeSettings({ runeshapeAutomatic: false, logbookAutomatic: true });
    expect(split.runeshapeAutomatic).toBe(false);
    expect(split.logbookAutomatic).toBe(true);
  });

  it("still lists the 20 Expedition rumours with the December 2026 ranks", () => {
    expect(DEFAULT_RUMOURS).toHaveLength(20);
    expect(DEFAULT_RUMOURS.find((entry) => entry.name === "Unknown ruins")?.rank).toBe("S");
    expect(DEFAULT_RUMOURS.find((entry) => entry.name === "Wild roaming free")?.description).toContain("Coalesced Corruption");
  });
});

describe("Ritual badges stay readable on small items", () => {
  it("uses the Expedition value size steps and never shrinks a badge to the item", () => {
    expect(ritualBadgeSizePx(1, 0.01, 100)).toBe(badgeFontPx(1, 0.01, 100));
    expect(ritualBadgeSizePx(20, 0.2, 100)).toBe(15);
    expect(ritualBadgeSizePx(null, 2, 100)).toBe(17);
    expect(ritualBadgeSizePx(null, 120, 100)).toBe(20);
    const ring = {
      priceText: "0.99 ex",
      sizePx: 13,
      box: { x: 40, y: 80, width: 33, height: 33 },
      anchor: { x: 56, y: 112 },
    };
    expect(estimateRitualBadgeWidth(ring)).toBeGreaterThan(ring.box.width);
    const placed = layoutRitualBadges([ring], { width: 800, height: 600 });
    expect(placed[0].width).toBeGreaterThan(ring.box.width);
    expect(placed[0].x).toBeGreaterThan(placed[0].width / 2);
  });

  it.skipIf(!existsSync(RING) || !existsSync(PRICES) || !existsSync(ICONS))("keeps the Evergrasping Ring badge at a normal readable size", async () => {
    const scan = await scanRitualImage(readFileSync(RING), { prices: prices(), iconDir: ICONS });
    const ring = scan.items.find((item) => item.name === "Evergrasping Ring");
    const badge = scan.badges.find((entry) => entry.name === "Evergrasping Ring");
    expect(ring).toBeTruthy();
    expect(badge).toBeTruthy();
    expect(badge!.sizePx).toBeGreaterThanOrEqual(13);
    expect([13, 15, 17, 20]).toContain(badge!.sizePx);
    expect(badge!.anchor.x).toBeGreaterThan(0);
    expect(badge!.anchor.x).toBeLessThan(scan.imageWidth);
    expect(Math.abs(badge!.anchor.y - (ring!.box.y + ring!.box.height - 1))).toBeLessThan(8);
    const width = estimateRitualBadgeWidth(badge!);
    expect(width).toBeGreaterThan(ring!.box.width);
  }, 30000);
});
