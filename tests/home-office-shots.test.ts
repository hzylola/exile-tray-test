import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PriceLine } from "../src/core/prices/types.js";
import { scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { cropRaster, decodeImage, resizeBilinear } from "../src/core/recognition/image.js";
import { findLogbookTooltip, findRumourRows, scanLogbookImage } from "../src/core/recognition/logbook.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { atlasWorldPresent, classifyImageBytes, classifyRaster } from "../src/core/router.js";
import { DEFAULT_RUMOURS, matchRumour, rumourBadgeText } from "../src/core/rumours.js";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const ICONS = "/tmp/ritual-cache/png";

const homeShots = [1, 2, 3].map((n) => `${INPUTS}/ritual-home-${n}.png`);
const workShots = [1, 2, 3, 4, 5].map((n) => `${INPUTS}/logbook-work-${n}.png`);

const expectedRumours: Record<string, string[]> = {
  "logbook-work-1.png": ["Stardrinker", "Somethin' fishy", "Sulphite!"],
  "logbook-work-2.png": ["The last to fall", "Bleak and awful", "A good fellow"],
  "logbook-work-3.png": ["Endless cliffs", "Nothin' to drink", "Wild roaming free"],
  "logbook-work-4.png": ["Sulphite!", "Endless cliffs", "It's dry at least"],
  "logbook-work-5.png": ["It's dry at least", "Endless cliffs", "Bleak and awful"],
};

const expectedRitual: Record<string, Array<{ name: string; priceText: string }>> = {
  "ritual-home-1.png": [
    { name: "Ezomyte Peak", priceText: "0.26 ex" },
    { name: "Black Sun Crest", priceText: "0.26 ex" },
    { name: "Valako's Roar", priceText: "1.00 ex" },
    { name: "Midnight Braid", priceText: "1.00 ex" },
    { name: "The Barrow Dweller", priceText: "0.26 ex" },
    { name: "Omen of Amelioration", priceText: "2.9 chaos" },
    { name: "Valako's Roar", priceText: "1.00 ex" },
    { name: "Omen of Sinistral Exaltation", priceText: "1.05 chaos" },
  ],
  "ritual-home-2.png": [
    { name: "Cloak of Flame", priceText: "15.5 ex" },
    { name: "Blood of the Warrior", priceText: "4 ex" },
    { name: "Hoghunt", priceText: "0.25 ex" },
    { name: "Meginord's Girdle", priceText: "1.00 ex" },
    { name: "Breath of the Mountains", priceText: "0.91 ex" },
    { name: "Omen of Bartering", priceText: "10.4 ex" },
    { name: "Necromantle", priceText: "0.27 ex" },
    { name: "Birthright Buckle", priceText: "0.93 ex" },
    { name: "Blackheart", priceText: "3 ex" },
  ],
  "ritual-home-3.png": [
    { name: "Cloak of Flame", priceText: "15.5 ex" },
    { name: "Meginord's Girdle", priceText: "1.00 ex" },
    { name: "Soul Tether", priceText: "0.93 ex" },
    { name: "Blood of the Warrior", priceText: "4 ex" },
    { name: "Blood of the Warrior", priceText: "4 ex" },
    { name: "Ngamahu's Chosen", priceText: "2 ex" },
    { name: "Omen of Gambling", priceText: "0.58 ex" },
    { name: "Sanguis Heroum", priceText: "3 ex" },
    { name: "Soul Tether", priceText: "0.93 ex" },
  ],
};

function automaticProbe(path: string) {
  const image = decodeImage(readFileSync(path));
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}

function ritualReady(path: string): boolean {
  return existsSync(path) && existsSync(PRICES) && existsSync(ICONS);
}

function loadPrices(): PriceLine[] {
  const parsed = JSON.parse(readFileSync(PRICES, "utf8")) as { lines: Array<PriceLine & { rates?: { exalted?: number; chaos?: number } }> };
  return parsed.lines.map((line) => {
    const divine = line.divineValue ?? (line.primaryCurrency === "divine" ? line.primaryValue : null);
    const exaltedRate = line.rates?.exalted ?? null;
    const chaosRate = line.rates?.chaos ?? null;
    return {
      ...line,
      divineValue: divine,
      exaltedValue: line.exaltedValue ?? (divine != null && exaltedRate != null ? divine * exaltedRate : null),
      chaosValue: line.chaosValue ?? (divine != null && chaosRate != null ? divine * chaosRate : null),
    };
  });
}

describe("home and office rumour table", () => {
  it("keeps descriptions and ranks for the office logbook rumours", () => {
    const byName = Object.fromEntries(DEFAULT_RUMOURS.map((entry) => [entry.name, entry]));
    expect(byName.Stardrinker).toMatchObject({ description: "Uhtred boss", rank: "D" });
    expect(byName["Somethin' fishy"]).toMatchObject({ description: "Clam chests, Pearlescent Amulets", rank: "B" });
    expect(byName["Sulphite!"]).toMatchObject({ description: "More rarity + hidden boss", rank: "A" });
    expect(byName["The last to fall"]).toMatchObject({ description: "Vorana boss", rank: "C" });
    expect(byName["Wild roaming free"]).toMatchObject({ description: "More experience, Coalesced Corruption, totems", rank: "C" });
  });
});

describe("home and office router", () => {
  for (const path of homeShots) {
    const name = path.split("/").pop()!;
    it.skipIf(!existsSync(path))(`classifies ${name} as Ritual on the hotkey capture`, () => {
      const decision = classifyImageBytes(readFileSync(path));
      expect(decision.kind).toBe("altars");
      expect(decision.atlas).toBe(false);
    });
    it.skipIf(!existsSync(path))(`classifies ${name} as Ritual on the automatic 640 probe`, () => {
      const probe = automaticProbe(path);
      expect(probe.width / probe.height).toBeGreaterThanOrEqual(3);
      const decision = classifyRaster(probe);
      expect(decision.kind).toBe("altars");
      expect(decision.atlas).toBe(false);
    });
  }

  for (const path of workShots) {
    const name = path.split("/").pop()!;
    it.skipIf(!existsSync(path))(`classifies ${name} as a logbook with the WORLD header on the hotkey capture`, () => {
      const bytes = readFileSync(path);
      const image = decodeImage(bytes);
      expect(atlasWorldPresent(image)).toBe(true);
      const decision = classifyImageBytes(bytes);
      expect(decision.kind).toBe("logbook");
      expect(decision.atlas).toBe(true);
    });
    it.skipIf(!existsSync(path))(`classifies ${name} as a logbook with the WORLD header on the automatic 640 probe`, () => {
      const probe = automaticProbe(path);
      expect(atlasWorldPresent(probe)).toBe(true);
      const decision = classifyRaster(probe);
      expect(decision.kind).toBe("logbook");
      expect(decision.atlas).toBe(true);
    });
  }
});

describe("home Ritual scans", () => {
  for (const path of homeShots) {
    const name = path.split("/").pop()!;
    it.skipIf(!ritualReady(path))(`recognizes and prices the visible Favours items in ${name}`, async () => {
      const bytes = readFileSync(path);
      const image = decodeImage(bytes);
      expect(image.width / image.height).toBeGreaterThanOrEqual(3);
      const scan = await scanRitualImage(bytes, {
        prices: loadPrices(),
        iconDir: ICONS,
        displayCurrency: "ecd",
        ocr: null,
      });
      expect(scan.found).toBe(true);
      expect(scan.grid).toBeTruthy();
      expect(scan.grid!.x + scan.grid!.columns * scan.grid!.cell).toBeLessThan(image.width / 2);
      expect(scan.items.map((item) => ({ name: item.name, priceText: item.priceText }))).toEqual(expectedRitual[name]);
      expect(scan.items.every((item) => !item.uncertain && item.priceText !== "?")).toBe(true);
      expect(scan.badges).toHaveLength(scan.items.length);
    }, 30000);
  }
});

describe("office logbook scans", () => {
  for (const path of workShots) {
    const name = path.split("/").pop()!;
    it.skipIf(!existsSync(path))(`matches rumours and places unclipped badges in ${name}`, async () => {
      const bytes = readFileSync(path);
      const image = decodeImage(bytes);
      const ocr = createTesseractEngine();
      const scan = await scanLogbookImage(bytes, ocr);
      expect(scan.found).toBe(true);
      expect(scan.rows.map((row) => row.name)).toEqual(expectedRumours[name]);
      for (const row of scan.rows) {
        const entry = DEFAULT_RUMOURS.find((item) => item.name === row.name);
        expect(entry?.description).toBeTruthy();
        expect(entry?.rank).toBeTruthy();
        expect(row.description).toBe(entry!.description);
        expect(row.rank).toBe(entry!.rank);
      }
      expect(scan.badges.map((badge) => badge.priceText)).toEqual(
        scan.rows.map((row) => rumourBadgeText({ description: row.description!, rank: row.rank! })),
      );

      const tooltip = findLogbookTooltip(image);
      expect(tooltip).toBeTruthy();
      const ink = findRumourRows(image, tooltip!);
      expect(ink.length).toBeGreaterThanOrEqual(scan.badges.length);
      const ocrCenters = await rumourLineCenters(image, tooltip!, ocr);
      await ocr.close?.();
      const badgeHeight = scan.badges[0].sizePx + 10;
      const badgeWidth = Math.min(420, Math.max(200, Math.round(image.width * 0.16)));
      for (let index = 0; index < scan.badges.length; index++) {
        const badge = scan.badges[index];
        const inkCenters = ink.map((row) => row.y + row.height / 2);
        const inkNearest = nearestCenter(inkCenters, badge.anchor.y);
        const ocrNearest = ocrCenters.length ? nearestCenter(ocrCenters, badge.anchor.y) : null;
        const aligned = Math.abs(inkNearest - badge.anchor.y) <= 10
          || (ocrNearest != null && Math.abs(ocrNearest - badge.anchor.y) <= 4);
        expect(aligned).toBe(true);
        if (index > 0) expect(badge.anchor.y).toBeGreaterThan(scan.badges[index - 1].anchor.y + 16);
        const top = badge.anchor.y - badgeHeight / 2;
        const bottom = badge.anchor.y + badgeHeight / 2;
        expect(badge.anchor.x).toBeGreaterThanOrEqual(0);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(badge.anchor.x + badgeWidth).toBeLessThanOrEqual(image.width);
        expect(bottom).toBeLessThanOrEqual(image.height);
      }
    }, 20000);
  }
});

function nearestCenter(centers: number[], y: number): number {
  return centers.reduce((best, center) => (Math.abs(center - y) < Math.abs(best - y) ? center : best), centers[0]);
}

async function rumourLineCenters(
  image: ReturnType<typeof decodeImage>,
  tooltip: { x: number; y: number; width: number; height: number },
  ocr: ReturnType<typeof createTesseractEngine>,
): Promise<number[]> {
  if (!ocr.recognizeLines) return [];
  const pad = 4;
  const cropRect = {
    x: Math.max(0, tooltip.x - pad),
    y: Math.max(0, tooltip.y - pad),
    width: Math.min(image.width - Math.max(0, tooltip.x - pad), tooltip.width + pad * 2),
    height: Math.min(image.height - Math.max(0, tooltip.y - pad), tooltip.height + pad * 2),
  };
  const crop = cropRaster(image, cropRect);
  const prepared = prepareTooltip(crop);
  const lines = await ocr.recognizeLines(prepared, "6");
  const scale = prepared.width / Math.max(1, crop.width);
  return lines
    .filter((line) => matchRumour(line.text))
    .map((line) => cropRect.y + (line.box.y + line.box.height / 2) / scale);
}

function prepareTooltip(crop: ReturnType<typeof cropRaster>) {
  const scaled = resizeBilinear(crop, crop.width * 2, crop.height * 2);
  let min = 255;
  let max = 0;
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }
  const span = Math.max(1, max - min);
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    const stretched = Math.round(((lum - min) / span) * 255);
    scaled.data[i] = stretched;
    scaled.data[i + 1] = stretched;
    scaled.data[i + 2] = stretched;
  }
  return scaled;
}
