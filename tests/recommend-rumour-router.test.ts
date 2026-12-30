import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseRecommendedIndex, defaultRecommendSettings, insertRecommendRule } from "../src/core/recommend.js";
import { matchRumour, mergeRumourEdits, rumourBadgeText, DEFAULT_RUMOURS } from "../src/core/rumours.js";
import { chooseRumourSide, placeRumourBadges } from "../src/core/rumourPlace.js";
import { classifyImageBytes, nextWatchState } from "../src/core/router.js";
import { findLogbookTooltip, rumourBadgeSizePx, scanLogbookImage } from "../src/core/recognition/logbook.js";
import { cropRaster, decodeImage, resizeBilinear } from "../src/core/recognition/image.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { sanitizeSettings } from "../src/core/settings.js";

describe("expedition recommendation", () => {
  const settings = defaultRecommendSettings();

  it("keeps the fixed top order ahead of a higher priced row", () => {
    const index = chooseRecommendedIndex([
      { name: "3x Exalted Orb", priceChaos: 40, gamble: false, typicalChaos: null },
      { name: "Hinekora's Lock", priceChaos: 2, gamble: false, typicalChaos: null },
      { name: "Mirror of Kalandra", priceChaos: 1, gamble: false, typicalChaos: null },
    ], settings);
    expect(index).toBe(2);
  });

  it("recommends Very Rare Unique Item before other guaranteed rows", () => {
    const index = chooseRecommendedIndex([
      { name: "Divine Orb", priceChaos: 80, gamble: false, typicalChaos: null },
      { name: "Very Rare Unique Item", priceChaos: null, gamble: true, typicalChaos: 25 },
    ], settings);
    expect(index).toBe(1);
  });

  it("picks the most valuable guaranteed row and ignores a richer gamble", () => {
    const index = chooseRecommendedIndex([
      { name: "Lesser Ward Rune", priceChaos: 11.4, gamble: false, typicalChaos: null },
      { name: "Orb of Alchemy", priceChaos: 3.4, gamble: false, typicalChaos: null },
      { name: "Rare Unique Item", priceChaos: 90, gamble: true, typicalChaos: 8 },
    ], settings);
    expect(index).toBe(0);
  });

  it("lets 5x Random Currency win when every guaranteed row is below the threshold", () => {
    const index = chooseRecommendedIndex([
      { name: "Orb of Transmutation", priceChaos: 0.5, gamble: false, typicalChaos: null },
      { name: "5x Random Currency", priceChaos: null, gamble: true, typicalChaos: 12 },
    ], settings);
    expect(index).toBe(1);
  });

  it("uses the gamble-only order when no guaranteed row is on screen", () => {
    const index = chooseRecommendedIndex([
      { name: "Rare Unique Item", priceChaos: null, gamble: true, typicalChaos: 30 },
      { name: "5x Random Currency", priceChaos: null, gamble: true, typicalChaos: 12 },
      { name: "Unique Belt", priceChaos: null, gamble: true, typicalChaos: 40 },
    ], settings);
    expect(index).toBe(2);
  });

  it("inserts an added item between two fixed rows", () => {
    const rules = insertRecommendRule(settings.rules, {
      id: "perfect",
      name: "Perfect Chaos Orb",
      kind: "fixed",
      estimatedChaos: 2.28,
    }, { mode: "between", afterId: "mirror" });
    expect(rules.map((rule) => rule.name)).toEqual([
      "Mirror of Kalandra",
      "Perfect Chaos Orb",
      "Hinekora's Lock",
      "Very Rare Unique Item",
      "All other guaranteed rows (by price)",
    ]);
  });
});

describe("logbook rumours", () => {
  it("fuzzy-matches OCR mistakes, including Unknown runes", () => {
    expect(matchRumour("Unknown runes...")?.name).toBe("Unknown ruins");
    expect(matchRumour("Unkwoww ruins...")?.name).toBe("Unknown ruins");
    expect(matchRumour("Nothin' to drink...")?.id).toBe("nothin-to-drink");
    expect(matchRumour("Bleak and awful")?.rank).toBe("A");
    expect(rumourBadgeText(DEFAULT_RUMOURS[1])).toBe("Free Logbook region via leylines (S)");
  });

  it("keeps hidden rumour rows when only the short table is edited", () => {
    const edited = mergeRumourEdits(DEFAULT_RUMOURS, [
      { id: "fallen-stars", name: "Fallen stars", description: "Buffed Remnants", rank: "S" },
    ]);
    expect(edited).toHaveLength(DEFAULT_RUMOURS.length);
    expect(edited[0].description).toBe("Buffed Remnants");
    expect(edited.find((entry) => entry.id === "stardrinker")?.rank).toBe("D");
  });

  it("fills the missing ConquestCapped ranks", () => {
    const ranks = Object.fromEntries(DEFAULT_RUMOURS.map((entry) => [entry.name, entry.rank]));
    expect(ranks["Somethin' fishy"]).toBe("B");
    expect(ranks["Wild roaming free"]).toBe("C");
    expect(ranks["Warm but risky"]).toBe("B");
    expect(ranks.Stardrinker).toBe("D");
    expect(ranks["The last to fall"]).toBe("C");
    expect(ranks["Almost paradise"]).toBe("C");
  });
});

describe("logbook badge alignment", () => {
  const shots = ["logbook-1.png", "logbook-2.png", "logbook-3.png"].map((file) => `/cursor/stores/self/inputs-0.5/${file}`);

  it("uses the Expedition size steps and a larger badge at 1080p", () => {
    expect(rumourBadgeSizePx(720)).toBe(13);
    expect(rumourBadgeSizePx(900)).toBe(15);
    expect(rumourBadgeSizePx(1080)).toBe(17);
    expect(rumourBadgeSizePx(1440)).toBe(20);
  });

  for (const path of shots) {
    it.skipIf(!existsSync(path))(`centers each badge on its OCR rumour line in ${path.split("/").pop()}`, async () => {
      const bytes = readFileSync(path);
      const ocr = createTesseractEngine();
      const scan = await scanLogbookImage(bytes, ocr);
      expect(scan.found).toBe(true);
      expect(scan.badges.length).toBeGreaterThanOrEqual(3);
      expect(scan.badges.every((badge) => badge.sizePx === rumourBadgeSizePx(scan.imageHeight))).toBe(true);

      const image = decodeImage(bytes);
      const tooltip = findLogbookTooltip(image);
      expect(tooltip).toBeTruthy();
      const pad = 4;
      const cropRect = {
        x: Math.max(0, tooltip!.x - pad),
        y: Math.max(0, tooltip!.y - pad),
        width: Math.min(image.width - Math.max(0, tooltip!.x - pad), tooltip!.width + pad * 2),
        height: Math.min(image.height - Math.max(0, tooltip!.y - pad), tooltip!.height + pad * 2),
      };
      const crop = cropRaster(image, cropRect);
      const prepared = prepareForTest(crop);
      const lines = await ocr.recognizeLines!(prepared, "6");
      const scale = prepared.width / crop.width;
      const rumourLines = lines
        .map((line) => ({
          entry: matchRumour(line.text),
          center: cropRect.y + (line.box.y + line.box.height / 2) / scale,
        }))
        .filter((line) => line.entry);
      expect(rumourLines.length).toBe(scan.badges.length);
      for (let index = 0; index < scan.badges.length; index++) {
        expect(Math.abs(scan.badges[index].anchor.y - rumourLines[index].center)).toBeLessThanOrEqual(3);
        expect(scan.rows[index].name).toBe(rumourLines[index].entry!.name);
      }
      const headerCenter = tooltip!.y + tooltip!.height * 0.33;
      expect(scan.badges.every((badge) => Math.abs(badge.anchor.y - headerCenter) > 12)).toBe(true);
    });
  }
});

function prepareForTest(crop: ReturnType<typeof cropRaster>) {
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

describe("rumour badge placement", () => {
  it("puts badges on the side with more room and keeps them on screen", () => {
    const tooltip = { x: 40, y: 80, width: 220, height: 180 };
    expect(chooseRumourSide(tooltip, { width: 800, height: 600 }, 180)).toBe("right");
    const rightEdge = { x: 560, y: 80, width: 220, height: 180 };
    expect(chooseRumourSide(rightEdge, { width: 800, height: 600 }, 180)).toBe("left");
    const placed = placeRumourBadges(tooltip, [{ y: 140, height: 20 }, { y: 170, height: 20 }], { width: 800, height: 600 }, 180);
    expect(placed).toHaveLength(2);
    expect(placed[0].x).toBeGreaterThan(tooltip.x + tooltip.width);
    expect(placed[0].y).toBe(150);
    expect(placed.every((badge) => badge.x >= 0 && badge.x + badge.width <= 800)).toBe(true);
  });

  it("falls back to above or below when neither side has room", () => {
    const tooltip = { x: 10, y: 40, width: 300, height: 160 };
    expect(chooseRumourSide(tooltip, { width: 320, height: 400 }, 180)).toBe("below");
  });
});

describe("screen router", () => {
  it("hides the overlay after two misses and does not rescan an unchanged window", () => {
    const shown = nextWatchState(
      { misses: 0, lastHash: null, lastKind: "none", showing: false },
      { kind: "expedition", atlas: false, elapsedMs: 4, reason: "Runeshape panel" },
      "abc",
    );
    expect(shown.action).toBe("scan");
    const same = nextWatchState(shown, { kind: "expedition", atlas: false, elapsedMs: 4, reason: "Runeshape panel" }, "abc");
    expect(same.action).toBe("keep");
    const miss = nextWatchState(same, { kind: "none", atlas: false, elapsedMs: 3, reason: "closed" }, "zzz");
    expect(miss.action).toBe("keep");
    const gone = nextWatchState(miss, { kind: "none", atlas: false, elapsedMs: 3, reason: "closed" }, "zzz");
    expect(gone.action).toBe("hide");
  });

  const shots: Array<[string, string]> = [
    ["/tmp/office-shots/combinations-1.jpg", "expedition"],
    ["/tmp/ritual-full/ritual-3.png", "altars"],
    ["/tmp/ritual-samples/ritual-2.jpg", "altars"],
    ["/cursor/stores/self/inputs-0.5/logbook-1.png", "logbook"],
    ["/cursor/stores/self/inputs-0.5/logbook-2.png", "logbook"],
    ["/cursor/stores/self/inputs-0.5/logbook-3.png", "logbook"],
  ];
  for (const [path, kind] of shots) {
    it.skipIf(!existsSync(path))(`classifies ${path.split("/").pop()} as ${kind}`, () => {
      const decision = classifyImageBytes(readFileSync(path));
      expect(decision.kind).toBe(kind);
      expect(decision.elapsedMs).toBeLessThan(120);
    });
  }
});

describe("0.5.0 settings", () => {
  it("defaults automatic mode on and keeps the Expedition hotkey", () => {
    const settings = sanitizeSettings(null);
    expect(settings.hotkey).toBe("Ctrl+Shift+Q");
    expect(settings.expeditionAutomatic).toBe(true);
    expect(settings.altarsAutomatic).toBe(true);
    expect(settings.debugShot).toBe(false);
    expect(settings.debugHotkey).toBe("Alt+W");
    expect(settings.gamblesNeverBeatGuaranteed).toBe(true);
    expect(settings.gambleFloorChaos).toBe(1);
    expect(settings.gambleThresholdChaos).toBe(5);
    expect(settings.rumours.length).toBeGreaterThanOrEqual(20);
  });
});
