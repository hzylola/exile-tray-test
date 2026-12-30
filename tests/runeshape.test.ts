import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeImage, encodePng, resizeBilinear, Raster } from "../src/core/recognition/image.js";
import { detectRuneshapePanel } from "../src/core/recognition/panel.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { normalizeName } from "../src/core/recognition/parseReward.js";
import { PriceLine } from "../src/core/prices/types.js";

const fixtureDir = join(__dirname, "fixtures/runeshape");
const prices = (JSON.parse(readFileSync(join(fixtureDir, "poe2-prices.json"), "utf8")) as { lines: PriceLine[] }).lines;
const screenshotsPresent = ["combinations-1.jpg", "combinations-2.jpg", "combinations-3.jpg"]
  .every((file) => existsSync(join(fixtureDir, file)));

const shots = [
  {
    file: "combinations-1.jpg",
    rows: 6,
    rewards: [
      "2x gemcutters prism",
      "2x glassblowers bauble",
      "1x lesser jewellers orb",
      "uncut spirit gem",
      "2x orb of transmutation",
      "2x orb of augmentation",
    ],
    priced: ["Gemcutter's Prism", "Glassblower's Bauble", "Lesser Jeweller's Orb", "Uncut Spirit Gem", "Orb of Transmutation", "Orb of Augmentation"],
  },
  {
    file: "combinations-2.jpg",
    rows: 11,
    rewards: [],
    priced: [],
  },
  {
    file: "combinations-3.jpg",
    rows: 2,
    rewards: ["1x voranas saga", "3x greater exalted orb"],
    priced: ["Vorana's Saga", "Greater Exalted Orb"],
  },
];

describe("Runeshape panel detection", () => {
  it("reports no panel on a blank image", () => {
    const blank = encodePng({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) });
    expect(detectRuneshapePanel(decodeImage(blank))).toBeNull();
  });

  for (const shot of shots) {
    it.skipIf(!screenshotsPresent)(`finds the left panel and reward rows in ${shot.file}`, () => {
      const image = decodeImage(readFileSync(join(fixtureDir, shot.file)));
      const detection = detectRuneshapePanel(image);
      expect(detection).not.toBeNull();
      expect(detection!.panel.x / image.height).toBeLessThan(0.12);
      expect((detection!.panel.x + detection!.panel.width) / image.height).toBeGreaterThan(0.45);
      expect((detection!.panel.x + detection!.panel.width) / image.height).toBeLessThan(0.62);
      expect(detection!.rows.length).toBe(shot.rows);
    });
  }
});

describe("Runeshape OCR and local prices", () => {
  for (const shot of shots) {
    it.skipIf(!screenshotsPresent)(`reads ${shot.file} and matches cached prices`, async () => {
      const bytes = readFileSync(join(fixtureDir, shot.file));
      const scan = await scanRuneshapeImage(bytes, { prices });
      expect(scan.found).toBe(true);
      expect(scan.rows.length).toBe(shot.rows);
      if (shot.file === "combinations-2.jpg") {
        expect(scan.status).toBeNull();
        expect(scan.badges.length).toBe(scan.rows.length);
        expect(scan.badges.every((badge) => badge.priceText === "No poe.ninja data" || badge.priceText === "Not tradeable")).toBe(true);
        expect(scan.badges.some((badge) => badge.priceText === "Not tradeable")).toBe(true);
        expect(scan.rows.every((row) => row.unpricedReason)).toBe(true);
        const joined = scan.rows.map((row) => normalizeName(`${row.raw} ${row.cleaned}`)).join(" | ");
        expect(joined).toMatch(/skill level 20/);
        expect(joined).toMatch(/verisium pi/);
        expect(joined).toMatch(/support/);
      } else {
        for (const name of shot.priced) {
          expect(scan.badges.some((badge) => badge.name === name || badge.name.startsWith(name))).toBe(true);
        }
        if (shot.file === "combinations-1.jpg") {
          expect(scan.badges.find((badge) => badge.name === "Gemcutter's Prism")?.quantity).toBe(2);
          expect(scan.badges.find((badge) => badge.name === "Glassblower's Bauble")?.quantity).toBe(2);
          expect(scan.badges.find((badge) => badge.name === "Orb of Augmentation")?.quantity).toBe(2);
        }
        if (shot.file === "combinations-3.jpg") {
          expect(scan.badges.find((badge) => badge.name === "Greater Exalted Orb")?.quantity).toBe(3);
          expect(scan.badges.find((badge) => badge.name === "Vorana's Saga")?.quantity).toBe(1);
        }
      }
      expect(scan.elapsedMs).toBeLessThan(15000);
    }, 30000);
  }

  it.skipIf(!screenshotsPresent)("still finds rewards after a uniform resize and a 16:9 crop", async () => {
    const original = decodeImage(readFileSync(join(fixtureDir, "combinations-1.jpg")));
    const variants: Array<{ name: string; image: Raster }> = [
      { name: "height-720", image: scaleToHeight(original, 720) },
      { name: "height-1080", image: scaleToHeight(original, 1080) },
      { name: "16:9", image: cropAspect(original, 16 / 9) },
      { name: "16:10", image: cropAspect(original, 16 / 10) },
    ];
    for (const variant of variants) {
      const scan = await scanRuneshapeImage(encodePng(variant.image), { prices });
      expect(scan.found, variant.name).toBe(true);
      expect(scan.rows.length, variant.name).toBe(6);
      expect(scan.badges.length, variant.name).toBeGreaterThanOrEqual(5);
    }
  }, 60000);
});

function scaleToHeight(image: Raster, height: number): Raster {
  const width = Math.round((image.width * height) / image.height);
  return resizeBilinear(image, width, height);
}

function cropAspect(image: Raster, aspect: number): Raster {
  const width = Math.min(image.width, Math.round(image.height * aspect));
  const data = new Uint8Array(width * image.height * 4);
  for (let y = 0; y < image.height; y++) {
    const src = y * image.width * 4;
    data.set(image.data.subarray(src, src + width * 4), y * width * 4);
  }
  return { width, height: image.height, data };
}

