import { chooseRecommendedIndex, isGambleReward, RecommendSettings } from "./recommend.js";
import { PriceLine } from "./prices/types.js";
import { ScanResult } from "./recognition/scan.js";

const TYPICAL_CHAOS: Record<string, number> = {
  "unique belt": 40,
  "random currency": 12,
  "rare unique item": 8,
  "very rare unique item": 25,
};

export function recommendSettingsFrom(settings: {
  recommendRules: RecommendSettings["rules"];
  gambleOrder: RecommendSettings["gambleOrder"];
  gambleThresholdChaos: number;
  gambleFloorChaos: number;
  gamblesNeverBeatGuaranteed: boolean;
}): RecommendSettings {
  return {
    rules: settings.recommendRules,
    gambleOrder: settings.gambleOrder,
    gambleThresholdChaos: settings.gambleThresholdChaos,
    gambleFloorChaos: settings.gambleFloorChaos,
    gamblesNeverBeatGuaranteed: settings.gamblesNeverBeatGuaranteed,
  };
}

/** Mark the recommended Expedition badge. Does not change prices or other badge styling. */
export function applyRecommendation(scan: ScanResult, prices: PriceLine[], settings: RecommendSettings): ScanResult {
  if (!scan.found || !scan.rows.length) return scan;
  const rows = scan.rows.map((row, index) => {
    const name = row.matchedName || row.name || row.cleaned;
    const badge = scan.badges.find((item) => item.name === row.matchedName || item.name === row.name) ?? scan.badges[index];
    const ranged = Boolean(badge?.low && badge?.high) || isRangeReward(name, row.name, prices);
    const median = ranged ? rangeMedianChaos(name, row.name, row.quantity, prices) : null;
    return {
      name,
      // A range is a gamble: the level is random. Rank it by the median of that range.
      priceChaos: ranged ? median : rewardChaos(name, row.name, row.quantity, prices),
      gamble: ranged || isGambleReward(name),
      typicalChaos: typicalChaos(name) ?? median,
    };
  });
  const index = chooseRecommendedIndex(rows, settings);
  if (index == null) return scan;
  return {
    ...scan,
    badges: scan.badges.map((badge, badgeIndex) => ({ ...badge, recommended: badgeIndex === index })),
  };
}

/** Chaos value of a guaranteed row. A ranged reward has no single line and is not priced here. */
export function rewardChaos(matchedName: string, rawName: string, quantity: number, prices: PriceLine[]): number | null {
  const exact = prices.find((price) => price.name === matchedName || price.name === rawName);
  if (exact?.chaosValue == null) return null;
  return exact.chaosValue * Math.max(1, quantity);
}

/** Unleveled Uncut Spirit, Skill, and Support Gems, and any other level range, are gambles. */
export function isRangeReward(matchedName: string, rawName: string, prices: PriceLine[]): boolean {
  const name = (matchedName || rawName).trim();
  if (!name || /\(level\s*\d+\)/i.test(name)) return false;
  if (prices.some((price) => price.name === matchedName || price.name === rawName)) return false;
  return rangeLines(name, prices).length > 0;
}

/** Median chaos value across the levels in a ranged reward. */
export function rangeMedianChaos(matchedName: string, rawName: string, quantity: number, prices: PriceLine[]): number | null {
  const values = rangeLines(matchedName || rawName, prices)
    .map((price) => price.chaosValue)
    .filter((value): value is number => value != null)
    .sort((left, right) => left - right);
  if (!values.length) return null;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  return median * Math.max(1, quantity);
}

function rangeLines(name: string, prices: PriceLine[]): PriceLine[] {
  const base = name.replace(/\s*\(level\s*\d+\)\s*$/i, "").trim().toLowerCase();
  if (!base) return [];
  return prices.filter((price) => price.name.toLowerCase().startsWith(`${base} (level`));
}

function typicalChaos(name: string): number | null {
  const normalized = name.toLowerCase();
  for (const [key, value] of Object.entries(TYPICAL_CHAOS)) {
    if (normalized.includes(key)) return value;
  }
  return null;
}
