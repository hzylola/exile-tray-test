import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyRecommendation, isRangeReward, rangeMedianChaos, recommendSettingsFrom, rewardChaos } from "../src/core/applyRecommend.js";
import { chooseRecommendedIndex, defaultRecommendSettings } from "../src/core/recommend.js";
import { cropRaster, decodeImage, encodePng, resizeBilinear } from "../src/core/recognition/image.js";
import { scanLogbookImage } from "../src/core/recognition/logbook.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { sanitizeSettings } from "../src/core/settings.js";
import {
  atlasPresent,
  atlasWorldPresent,
  classifyImageBytes,
  classifyRaster,
  nextWatchState,
  windowSignature,
} from "../src/core/router.js";
import { PriceLine } from "../src/core/prices/types.js";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";

const routes: Record<string, "expedition" | "altars" | "logbook" | "none"> = {
  "01-options.png": "none",
  "02-expedition-recommended-v2.png": "expedition",
  "02-expedition-recommended.png": "expedition",
  "03-logbook-rumours-v2.png": "none",
  "03-logbook-rumours.png": "none",
  "03b-logbook-rumours-v2.png": "none",
  "03b-logbook-rumours.png": "none",
  "03c-logbook-rumours-v2.png": "none",
  "03c-logbook-rumours.png": "none",
  "auto-bug8-false-trigger-map.png": "none",
  "expedition-bug5-misrouted-1.png": "expedition",
  "expedition-bug5-misrouted-2.png": "expedition",
  "expedition-bug6-no-recommended.png": "expedition",
  "expedition-bug7-gamble-vs-sub1c.png": "expedition",
  "expedition-bug9-auto-rescan-loop.png": "expedition",
  "logbook-1.png": "logbook",
  "logbook-2.png": "logbook",
  "logbook-3.png": "logbook",
  "logbook-bug2-world-covered.png": "logbook",
  "logbook-work-1.png": "logbook",
  "logbook-work-2.png": "logbook",
  "logbook-work-3.png": "logbook",
  "logbook-work-4.png": "logbook",
  "logbook-work-5.png": "logbook",
  "ritual-home-1.png": "altars",
  "ritual-home-2.png": "altars",
  "ritual-home-3.png": "altars",
  "auto-051-bug2-false-trigger-map.png": "none",
  "logbook-051-bug5-misrouted-ritual.png": "logbook",
  "logbook-051-stateshot-1.png": "logbook",
  "logbook-051-stateshot-2.png": "logbook",
  "logbook-051-stateshot-3.png": "logbook",
  "logbook-051-stateshot-4.png": "logbook",
  "logbook-051-stateshot-5.png": "logbook",
  "expedition-051-fire-rewrite.png": "expedition",
  "src-logbook-1-left.png": "logbook",
  "src-logbook-2-left.png": "logbook",
  "src-logbook-3-left.png": "logbook",
};

function shot(name: string): string {
  return join(INPUTS, name);
}

function probeOf(path: string) {
  const image = decodeImage(readFileSync(path));
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

describe("0.5.1 screenshot regressions", () => {
  const files = existsSync(INPUTS) ? readdirSync(INPUTS).filter((name) => name.endsWith(".png")).sort() : [];

  it.skipIf(!files.length)("covers every screenshot in the 0.5 input folder", () => {
    expect(files).toEqual(Object.keys(routes).sort());
  });

  for (const name of Object.keys(routes)) {
    const path = shot(name);
    const kind = routes[name];
    it.skipIf(!existsSync(path))(`routes ${name} as ${kind} on the hotkey capture and the automatic probe`, () => {
      const bytes = readFileSync(path);
      expect(classifyImageBytes(bytes).kind).toBe(kind);
      expect(classifyRaster(probeOf(path)).kind).toBe(kind);
    });
  }
});

describe("bugs 1, 9 and 10 automatic rescan", () => {
  for (const name of [
    "expedition-bug9-auto-rescan-loop.png",
    "logbook-bug2-world-covered.png",
    "logbook-1.png",
    "ritual-home-1.png",
    "expedition-bug5-misrouted-1.png",
  ]) {
    const path = shot(name);
    it.skipIf(!existsSync(path))(`scans ${name} once while the window stays open`, () => {
      const probe = probeOf(path);
      let state = { misses: 0, lastHash: null as string | null, lastKind: "none" as const, showing: false };
      const actions: string[] = [];
      for (let tick = 0; tick < 4; tick++) {
        const frame = { width: probe.width, height: probe.height, data: Uint8Array.from(probe.data) };
        const x0 = Math.floor(frame.width * 0.78);
        for (let y = 0; y < frame.height; y++) {
          for (let x = x0; x < frame.width; x++) {
            const i = (y * frame.width + x) * 4;
            frame.data[i] = (frame.data[i] + 11 * (tick + 1)) & 255;
          }
        }
        const decision = classifyRaster(frame);
        const next = nextWatchState(state, decision, windowSignature(frame, decision.kind));
        actions.push(next.action);
        state = next;
      }
      expect(actions).toEqual(["scan", "keep", "keep", "keep"]);
    });
  }
});

describe("bug 2 covered WORLD header", () => {
  const path = shot("logbook-bug2-world-covered.png");
  it.skipIf(!existsSync(path))("keeps the Atlas gate when the tooltip covers WORLD", async () => {
    const bytes = readFileSync(path);
    const image = decodeImage(bytes);
    const left = cropRaster(image, { x: 0, y: 0, width: Math.floor(image.width / 2), height: image.height });
    const view = resizeBilinear(left, 640, 360);
    expect(atlasWorldPresent(view)).toBe(false);
    expect(atlasPresent(view)).toBe(true);
    expect(classifyImageBytes(bytes).kind).toBe("logbook");
    const scan = await scanLogbookImage(bytes, createTesseractEngine());
    expect(scan.found).toBe(true);
    expect(scan.rows.map((row) => row.name)).toEqual(["Wild roaming free", "Sulphite!", "Bleak and awful"]);
    expect(scan.badges).toHaveLength(3);
  }, 30000);
});

describe("bug 3 state shot toggle", () => {
  it("defaults state shots off and exposes an Enabled checkbox", () => {
    const settings = sanitizeSettings(null);
    expect(settings.debugShot).toBe(false);
    expect(settings.debugHotkey).toBe("Alt+W");
    const source = readFileSync(new URL("../src/renderer/app.js", import.meta.url), "utf8");
    expect(source).toContain('id="debug-shot"');
    expect(source).toContain("Enabled");
    expect(source).toContain('id="gamble-floor"');
  });
});

describe("bugs 4 and 5 Runeshape is not a Logbook", () => {
  for (const name of ["expedition-bug5-misrouted-1.png", "expedition-bug5-misrouted-2.png"]) {
    const path = shot(name);
    it.skipIf(!existsSync(path))(`routes ${name} to Expedition`, () => {
      const decision = classifyImageBytes(readFileSync(path));
      expect(decision.kind).toBe("expedition");
      expect(decision.reason).not.toMatch(/Island Rumours|Logbook|Uncharted Waters/i);
    });
  }
});

describe("bug 6 long reward list recommendation", () => {
  const path = shot("expedition-bug6-no-recommended.png");
  it.skipIf(!existsSync(path) || !existsSync(PRICES))("reads every visible row and marks one recommendation", async () => {
    const lines = prices();
    const scan = await scanRuneshapeImage(readFileSync(path), { prices: lines, displayCurrency: "ecd" });
    expect(scan.found).toBe(true);
    expect(scan.rows.map((row) => row.matchedName || row.name)).toEqual([
      "Perfect Orb of Transmutation",
      "Perfect Orb of Augmentation",
      "Chaos Orb",
      "Mystic Alloy",
      "Random Currency",
      "Swift Alloy",
      "Chaos Orb",
      "Orb of Alchemy",
      "Exalted Orb",
      "Orb of Alchemy",
      "Chaos Orb",
    ]);
    const priced = applyRecommendation(scan, lines, recommendSettingsFrom(sanitizeSettings(null)));
    const starred = priced.badges.filter((badge) => badge.recommended);
    expect(starred).toHaveLength(1);
    expect(starred[0].name).toBe("Perfect Orb of Augmentation");
  }, 30000);
});

describe("bug 7 gamble versus rows under 1 chaos", () => {
  it("lets any gamble win when every guaranteed row is under the 1c floor", () => {
    const index = chooseRecommendedIndex([
      { name: "Gemcutter's Prism", priceChaos: 0.5, gamble: false, typicalChaos: null },
      { name: "Glassblower's Bauble", priceChaos: 0.3, gamble: false, typicalChaos: null },
      { name: "Unique Jewellery", priceChaos: null, gamble: true, typicalChaos: 6 },
      { name: "Rare Unique Item", priceChaos: null, gamble: true, typicalChaos: 8 },
    ], defaultRecommendSettings());
    expect(index).toBe(3);
  });

  it("still lets 5x Random Currency win when every guaranteed row is under 5c", () => {
    const index = chooseRecommendedIndex([
      { name: "Chaos Orb", priceChaos: 3, gamble: false, typicalChaos: null },
      { name: "5x Random Currency", priceChaos: null, gamble: true, typicalChaos: 12 },
      { name: "Unique Belt", priceChaos: null, gamble: true, typicalChaos: 40 },
    ], defaultRecommendSettings());
    expect(index).toBe(1);
  });

  it("restores the 1c floor from defaults", () => {
    const settings = sanitizeSettings({ gambleFloorChaos: 4 });
    expect(settings.gambleFloorChaos).toBe(4);
    expect(sanitizeSettings(null).gambleFloorChaos).toBe(1);
    expect(defaultRecommendSettings().gambleFloorChaos).toBe(1);
  });

  it("keeps a ranged reward behind a guaranteed row worth more than 1c", () => {
    const index = chooseRecommendedIndex([
      { name: "Chaos Orb", priceChaos: 3, gamble: false, typicalChaos: null },
      { name: "Uncut Spirit Gem", priceChaos: 2, gamble: true, typicalChaos: 2 },
    ], defaultRecommendSettings());
    expect(index).toBe(0);
  });

  it("ranks other gambles by typical or median value", () => {
    const index = chooseRecommendedIndex([
      { name: "Gemcutter's Prism", priceChaos: 0.4, gamble: false, typicalChaos: null },
      { name: "Uncut Spirit Gem", priceChaos: 1.5, gamble: true, typicalChaos: 1.5 },
      { name: "Rare Unique Item", priceChaos: null, gamble: true, typicalChaos: 8 },
    ], defaultRecommendSettings());
    expect(index).toBe(2);
  });

  const path = shot("expedition-bug7-gamble-vs-sub1c.png");
  it.skipIf(!existsSync(path) || !existsSync(PRICES))("stars Uncut Spirit Gem because every guaranteed row is under 1c", async () => {
    const lines = prices();
    const scan = await scanRuneshapeImage(readFileSync(path), { prices: lines, displayCurrency: "ecd" });
    const uncut = scan.rows.find((row) => (row.matchedName || row.name) === "Uncut Spirit Gem");
    expect(uncut).toBeTruthy();
    expect(isRangeReward("Uncut Spirit Gem", "Uncut Spirit Gem", lines)).toBe(true);
    expect(isRangeReward("Uncut Skill Gem", "Uncut Skill Gem", lines)).toBe(true);
    expect(isRangeReward("Uncut Support Gem", "Uncut Support Gem", lines)).toBe(true);
    expect(isRangeReward("Uncut Spirit Gem (Level 20)", "Uncut Spirit Gem (Level 20)", lines)).toBe(false);
    expect(rangeMedianChaos("Uncut Spirit Gem", "Uncut Spirit Gem", 1, lines)).toBeGreaterThan(0);
    const badge = scan.badges.find((item) => item.name === "Uncut Spirit Gem");
    expect(badge?.low).toBeTruthy();
    expect(badge?.high).toBeTruthy();
    const priced = applyRecommendation(scan, lines, recommendSettingsFrom(sanitizeSettings(null)));
    const starred = priced.badges.filter((item) => item.recommended);
    expect(starred).toHaveLength(1);
    expect(starred[0].name).toBe("Uncut Spirit Gem");
    const others = scan.rows.filter((row) => (row.matchedName || row.name) !== "Uncut Spirit Gem");
    expect(others.every((row) => (rewardChaos(row.matchedName || row.name || "", row.name || "", row.quantity, lines) ?? 99) < 1)).toBe(true);
  }, 30000);
});

describe("bug 8 plain gameplay does not scan", () => {
  const path = shot("auto-bug8-false-trigger-map.png");
  it.skipIf(!existsSync(path))("gives zero scans on the bright map and other plain gameplay frames", () => {
    const frames = [path];
    const bug9 = shot("expedition-bug9-auto-rescan-loop.png");
    if (existsSync(bug9)) {
      const image = decodeImage(readFileSync(bug9));
      const world = cropRaster(image, { x: 720, y: 90, width: 1080, height: 860 });
      frames.push("world");
      expect(classifyImageBytes(encodePng(world)).kind).toBe("none");
      expect(classifyRaster(probeOfBytes(encodePng(world))).kind).toBe("none");
    }
    for (const frame of frames) {
      if (frame === "world") continue;
      let state = { misses: 0, lastHash: null as string | null, lastKind: "none" as const, showing: false };
      let scans = 0;
      const probe = probeOf(frame);
      for (let tick = 0; tick < 4; tick++) {
        const decision = classifyRaster(probe);
        expect(decision.kind).toBe("none");
        const next = nextWatchState(state, decision, windowSignature(probe, decision.kind));
        if (next.action === "scan") scans += 1;
        state = next;
      }
      expect(scans).toBe(0);
      expect(classifyImageBytes(readFileSync(frame)).kind).toBe("none");
    }
  });
});

function probeOfBytes(bytes: Buffer) {
  const image = decodeImage(bytes);
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}
