import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clickDismissStart, noteOverlayClick } from "../src/core/overlayDismiss.js";
import { badgeFontPx, formatDisplay, ratesFromLines, trendMark } from "../src/core/prices/displayCurrency.js";
import { formatMatchedPrice, matchPriceName } from "../src/core/recognition/matchPrice.js";
import { parseRewardLine } from "../src/core/recognition/parseReward.js";
import { migrateLoadedSettings, sanitizeSettings } from "../src/core/settings.js";
import { PriceLine } from "../src/core/prices/types.js";

const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures/runeshape/poe2-prices.json"), "utf8")) as {
  lines: PriceLine[];
};

function line(partial: Partial<PriceLine> & Pick<PriceLine, "name" | "kind" | "categoryLabel">): PriceLine {
  return {
    key: partial.name,
    game: "poe2",
    category: partial.categoryLabel,
    variant: { variant: null, links: null, baseType: null, gemLevel: null, gemQuality: null, corrupted: null, mapTier: null },
    chaosValue: 1,
    divineValue: 0.05,
    exaltedValue: 10,
    primaryValue: 0.05,
    primaryCurrency: "divine",
    iconUrl: null,
    listingCount: null,
    ...partial,
  };
}

describe("display currency tiers", () => {
  const poe2 = { exaltedCheaperThanChaos: true, chaosPerDivine: 15, exaltedPerDivine: 370 };

  it("uses exalted, then chaos, then divine from the displayed total", () => {
    expect(formatDisplay({ divine: 0.01, exalted: 3.7, chaos: 0.4 }, "ecd", poe2)).toEqual({ text: "3.7 ex", tier: "exalted" });
    expect(formatDisplay({ divine: 0.2, exalted: 74, chaos: 3 }, "ecd", poe2)).toEqual({ text: "3 chaos", tier: "chaos" });
    expect(formatDisplay({ divine: 1.2, exalted: 444, chaos: 18 }, "ecd", poe2)).toEqual({ text: "1.2 div", tier: "divine" });
  });

  it("uses chaos below one divine when exalted is not cheaper than chaos", () => {
    const poe1 = { exaltedCheaperThanChaos: false, chaosPerDivine: 150, exaltedPerDivine: 12 };
    expect(formatDisplay({ divine: 0.2, exalted: 2.4, chaos: 30 }, "ecd", poe1)).toEqual({ text: "30.0 chaos", tier: "chaos" });
    expect(formatDisplay({ divine: 1, exalted: 12, chaos: 150 }, "ecd", poe1).tier).toBe("divine");
  });

  it("formats each range end in its own currency and keeps priceText for logging", () => {
    const lines = [
      { ...fixture.lines[0], name: "Uncut Spirit Gem (Level 4)", kind: "exchange" as const, divineValue: 0.01, exaltedValue: 1, chaosValue: 0.2 },
      { ...fixture.lines[0], name: "Uncut Spirit Gem (Level 20)", kind: "exchange" as const, divineValue: 3.3, exaltedValue: 1221, chaosValue: 77.55 },
    ];
    const match = matchPriceName("Uncut Spirit Gem", lines);
    const formatted = formatMatchedPrice(match, 1, "ecd", poe2);
    expect(formatted?.detail).toBeNull();
    expect(formatted?.low).toEqual({ text: "1 ex", tier: "exalted" });
    expect(formatted?.high).toEqual({ text: "3.3 div", tier: "divine" });
    expect(formatted?.text).toBe("1 ex – 3.3 div");
    const divine = formatMatchedPrice(match, 1, "divine", poe2);
    expect(divine?.low?.text).toMatch(/div$/);
    expect(divine?.high?.text).toMatch(/div$/);
    expect(divine?.low?.tier).toBe("plain");
    expect(divine?.high?.tier).toBe("plain");
    const chaos = formatMatchedPrice(match, 1, "chaos", poe2);
    expect(chaos?.low?.text).toMatch(/chaos$/);
    expect(chaos?.high?.text).toMatch(/chaos$/);
  });

  it("shows chaos below one divine in Chaos + Divine mode", () => {
    expect(formatDisplay({ divine: 0.2, exalted: 3, chaos: 0.4 }, "cd", poe2)).toEqual({ text: "0.40 chaos", tier: "chaos" });
    expect(formatDisplay({ divine: 0.0002, exalted: 0.01, chaos: 0.004 }, "cd", poe2)).toEqual({ text: "<0.01 chaos", tier: "chaos" });
    expect(formatDisplay({ divine: 1.2, exalted: 444, chaos: 18 }, "cd", poe2)).toEqual({ text: "1.2 div", tier: "divine" });
    const lines = [
      { ...fixture.lines[0], name: "Uncut Spirit Gem (Level 4)", kind: "exchange" as const, divineValue: 0.02, exaltedValue: 1, chaosValue: 0.4 },
      { ...fixture.lines[0], name: "Uncut Spirit Gem (Level 20)", kind: "exchange" as const, divineValue: 3.3, exaltedValue: 1221, chaosValue: 77.55 },
    ];
    const range = formatMatchedPrice(matchPriceName("Uncut Spirit Gem", lines), 1, "cd", poe2);
    expect(range?.low).toEqual({ text: "0.40 chaos", tier: "chaos" });
    expect(range?.high).toEqual({ text: "3.3 div", tier: "divine" });
  });

  it("sizes a badge from the row total and marks weekly change", () => {
    expect(badgeFontPx(10, 0.4, 23.5)).toBe(13);
    expect(badgeFontPx(15, 0.6, 23.5)).toBe(15);
    expect(badgeFontPx(30, 1.2, 23.5)).toBe(17);
    expect(badgeFontPx(4000, 150, 23.5)).toBe(20);
    expect(badgeFontPx(8, 1, 8)).toBe(17);
    expect(trendMark(46)).toBe("up");
    expect(trendMark(-33)).toBe("down");
    expect(trendMark(9)).toBe("flat");
    expect(trendMark(-10)).toBe("flat");
    expect(trendMark(null)).toBeNull();
  });

  it("migrates the old auto default once and keeps an explicit currency", () => {
    expect(sanitizeSettings({}).displayCurrency).toBe("ecd");
    expect(migrateLoadedSettings({ displayCurrency: "auto" }).settings.displayCurrency).toBe("ecd");
    expect(migrateLoadedSettings({ displayCurrency: "chaos" }).settings.displayCurrency).toBe("chaos");
    expect(migrateLoadedSettings({ displayCurrency: "auto", displayCurrencyMigrated: true }).settings.displayCurrency).toBe("auto");
  });
});

describe("expedition matching", () => {
  it("matches Runeshape rewards from exchange categories, including Vorana's Saga", () => {
    expect(matchPriceName("Exalted Orb", fixture.lines).line?.name).toBe("Exalted Orb");
    expect(matchPriceName("Gemcutter's Prism", fixture.lines).line?.categoryLabel).toBe("Currency");
    expect(matchPriceName("Vorana's Saga", fixture.lines).line?.name).toBe("Vorana's Saga");
    expect(matchPriceName("Glassblower's Baub1e", fixture.lines).line?.name).toBe("Glassblower's Bauble");
  });

  it("falls back to the wider table only when the exchange set has no match", () => {
    const lines = [
      line({ name: "Orb of Alchemy", kind: "exchange", categoryLabel: "Currency" }),
      line({ name: "Headhunter", kind: "stash-item", categoryLabel: "Unique Belts", exaltedValue: 800, chaosValue: 40, divineValue: 2 }),
    ];
    expect(matchPriceName("Orb of Alchemy", lines).line?.name).toBe("Orb of Alchemy");
    expect(matchPriceName("Headhunter", lines).line?.name).toBe("Headhunter");
    expect(matchPriceName("Completely Unknown Relic", lines).kind).toBe("none");
  });

  it("treats Unique Jewellery as a non-tradeable category row", () => {
    expect(parseRewardLine("| Unique Jewellery").tradeable).toBe(false);
    expect(parseRewardLine("Unique Jewelry").tradeable).toBe(false);
  });
});

describe("overlay click dismiss", () => {
  it("ignores a button already held when the overlay appears", () => {
    let state = clickDismissStart(true);
    let step = noteOverlayClick(state, true);
    expect(step.hide).toBe(false);
    state = step.state;
    step = noteOverlayClick(state, false);
    expect(step.hide).toBe(false);
    step = noteOverlayClick(step.state, true);
    expect(step.hide).toBe(true);
  });

  it("hides on a new click", () => {
    const step = noteOverlayClick(clickDismissStart(false), true);
    expect(step.hide).toBe(true);
  });
});
