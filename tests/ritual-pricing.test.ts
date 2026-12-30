import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isForgedUniqueBase, ritualPriceLines } from "../src/core/recognition/altars/pricing.js";
import { PriceLine } from "../src/core/prices/types.js";

function line(name: string, baseType: string | null, divine: number): PriceLine {
  return {
    key: `${name}|${baseType ?? ""}`,
    game: "poe2",
    category: "UniqueArmour",
    categoryLabel: "Unique Armour",
    kind: "stash-item",
    name,
    variant: {
      variant: null,
      links: null,
      baseType,
      gemLevel: null,
      gemQuality: null,
      corrupted: null,
      mapTier: null,
    },
    chaosValue: divine * 20,
    divineValue: divine,
    exaltedValue: divine * 40,
    primaryValue: divine,
    primaryCurrency: "divine",
    iconUrl: `https://web.poecdn.com/${name}.png`,
    listingCount: 4,
  };
}

describe("Ritual unique pricing", () => {
  it("uses the normal Trampletoe base and drops the Runemastered listing", () => {
    const lines = [
      line("Trampletoe", "Runemastered Trimmed Greaves", 2.7),
      line("Trampletoe", "Trimmed Greaves", 0.0855),
    ];
    expect(isForgedUniqueBase(lines[0])).toBe(true);
    expect(ritualPriceLines(lines).map((entry) => entry.variant.baseType)).toEqual(["Trimmed Greaves"]);
    expect(ritualPriceLines(lines)[0].divineValue).toBe(0.0855);
  });

  it("drops Runeforged bases and keeps a single ordinary price", () => {
    const lines = [
      line("Example Unique", "Runeforged Iron Greaves", 1.4),
      line("Example Unique", "Iron Greaves", 0.2),
    ];
    expect(ritualPriceLines(lines)).toHaveLength(1);
    expect(ritualPriceLines(lines)[0].variant.baseType).toBe("Iron Greaves");
  });

  it("keeps Grand Spectrum jewel bases when the icon cannot tell them apart", () => {
    const lines = [
      line("Grand Spectrum", "Ruby", 54.9),
      line("Grand Spectrum", "Sapphire", 16),
      line("Grand Spectrum", "Emerald", 5),
    ];
    expect(ritualPriceLines(lines).map((entry) => entry.variant.baseType)).toEqual(["Ruby", "Sapphire", "Emerald"]);
  });

  it("uses the ordinary listing when the matched icon is only the Runemastered copy", () => {
    const forged = line("Atziri's Disdain", "Runemastered Gold Circlet", 0.2437);
    const ordinary = line("Atziri's Disdain", "Gold Circlet", 0.00232);
    expect(ritualPriceLines([forged], [forged, ordinary]).map((entry) => entry.variant.baseType)).toEqual(["Gold Circlet"]);
    expect(ritualPriceLines([forged], [forged, ordinary])[0].divineValue).toBe(0.00232);
  });

  it("draws each Ritual price on its own item with the overlay badge styles", () => {
    const scan = readFileSync(join(__dirname, "../src/core/recognition/altars/scan.ts"), "utf8");
    const overlay = readFileSync(join(__dirname, "../src/main/overlay.ts"), "utf8");
    const renderer = readFileSync(join(__dirname, "../src/renderer/overlay.js"), "utf8");
    const css = readFileSync(join(__dirname, "../src/renderer/overlay.css"), "utf8");
    expect(scan).toContain('placement: "bottom"');
    expect(scan).toContain("ritualBadgeSizePx");
    expect(scan).toContain("layoutRitualBadges");
    expect(overlay).toContain("placement:");
    expect(renderer).toContain('badge.placement === "bottom"');
    expect(renderer).toContain("separateBottomBadges");
    expect(renderer).not.toContain("scale(");
    expect(css).toContain(".anchor.bottom");
    expect(css).toContain("#b04cff");
  });
});
