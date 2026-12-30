export type DisplayCurrency = "ecd" | "cd" | "auto" | "divine" | "exalted" | "chaos";
export type PriceTier = "plain" | "exalted" | "chaos" | "divine";

export const DISPLAY_CURRENCIES: DisplayCurrency[] = ["ecd", "cd", "auto", "divine", "exalted", "chaos"];
export const DEFAULT_DISPLAY_CURRENCY: DisplayCurrency = "ecd";

export function sanitizeDisplayCurrency(value: unknown): DisplayCurrency {
  return DISPLAY_CURRENCIES.includes(value as DisplayCurrency) ? (value as DisplayCurrency) : DEFAULT_DISPLAY_CURRENCY;
}

export interface UnitValues {
  divine: number;
  exalted: number | null;
  chaos: number | null;
}

export interface FormattedDisplay {
  text: string;
  tier: PriceTier;
}

export interface CurrencyRates {
  /** True when one Exalted is worth less than one Chaos, as in Path of Exile 2. */
  exaltedCheaperThanChaos: boolean | null;
  chaosPerDivine: number | null;
  exaltedPerDivine: number | null;
}

export function formatUnit(value: UnitValues, currency: DisplayCurrency = "auto"): string {
  return formatDisplay(value, currency).text;
}

export function formatDisplay(
  value: UnitValues,
  currency: DisplayCurrency = DEFAULT_DISPLAY_CURRENCY,
  rates: CurrencyRates = { exaltedCheaperThanChaos: null, chaosPerDivine: null, exaltedPerDivine: null },
): FormattedDisplay {
  if (currency === "ecd") return formatTiered(fillRates(value, rates), rates);
  if (currency === "cd") return formatChaosDivine(fillRates(value, rates));
  if (currency === "divine") return { text: `${trimNumber(value.divine)} div`, tier: "plain" };
  if (currency === "exalted") {
    if (value.exalted == null) return { text: `${trimNumber(value.divine)} div`, tier: "plain" };
    if (value.exalted >= 1) return { text: `${trimNumber(value.exalted)} ex`, tier: "plain" };
    return { text: value.exalted >= 0.01 ? `${trimSmall(value.exalted)} ex` : "<0.01 ex", tier: "plain" };
  }
  if (currency === "chaos") {
    if (value.chaos == null) return { text: `${trimNumber(value.divine)} div`, tier: "plain" };
    if (value.chaos >= 1) return { text: `${trimNumber(value.chaos)} chaos`, tier: "plain" };
    return { text: value.chaos >= 0.01 ? `${trimSmall(value.chaos)} chaos` : "<0.01 chaos", tier: "plain" };
  }
  if (value.divine >= 1) return { text: `${trimNumber(value.divine)} div`, tier: "plain" };
  if (value.exalted != null && value.exalted >= 1) return { text: `${trimNumber(value.exalted)} ex`, tier: "plain" };
  if (value.chaos != null && value.chaos >= 1) return { text: `${trimNumber(value.chaos)} chaos`, tier: "plain" };
  if (value.exalted != null && value.exalted >= 0.01) return { text: `${trimSmall(value.exalted)} ex`, tier: "plain" };
  if (value.chaos != null && value.chaos >= 0.01) return { text: `${trimSmall(value.chaos)} chaos`, tier: "plain" };
  if (value.exalted != null) return { text: "<0.01 ex", tier: "plain" };
  return { text: `${trimNumber(value.divine)} div`, tier: "plain" };
}

export function compareValue(value: UnitValues, currency: DisplayCurrency): number {
  if (currency === "exalted" && value.exalted != null) return value.exalted;
  if (currency === "chaos" && value.chaos != null) return value.chaos;
  return value.divine;
}

export function ratesFromLines(lines: Array<{ divineValue: number | null; exaltedValue: number | null; chaosValue: number | null }>): CurrencyRates {
  const ratios: number[] = [];
  const chaosRates: number[] = [];
  const exaltedRates: number[] = [];
  for (const line of lines) {
    if (line.divineValue && line.divineValue > 0 && line.chaosValue && line.chaosValue > 0) {
      chaosRates.push(line.chaosValue / line.divineValue);
    }
    if (line.divineValue && line.divineValue > 0 && line.exaltedValue && line.exaltedValue > 0) {
      exaltedRates.push(line.exaltedValue / line.divineValue);
    }
    if (line.exaltedValue && line.exaltedValue > 0 && line.chaosValue && line.chaosValue > 0) {
      ratios.push(line.exaltedValue / line.chaosValue);
    }
  }
  const medianRatio = median(ratios);
  return {
    exaltedCheaperThanChaos: medianRatio == null ? null : medianRatio > 1,
    chaosPerDivine: median(chaosRates),
    exaltedPerDivine: median(exaltedRates),
  };
}

function formatChaosDivine(value: UnitValues): FormattedDisplay {
  if (value.divine >= 1) return { text: `${trimNumber(value.divine)} div`, tier: "divine" };
  const chaos = value.chaos;
  if (chaos == null) return { text: `${trimNumber(value.divine)} div`, tier: "divine" };
  if (chaos >= 1) return { text: `${trimNumber(chaos)} chaos`, tier: "chaos" };
  return { text: chaos >= 0.01 ? `${trimSmall(chaos)} chaos` : "<0.01 chaos", tier: "chaos" };
}

/** Badge size follows the row total. Divine thresholds win when they disagree with the chaos bands. */
export function badgeFontPx(chaos: number | null, divine: number | null, chaosPerDivine: number | null): number {
  const divineValue = divine ?? (chaos != null && chaosPerDivine ? chaos / chaosPerDivine : null);
  const chaosValue = chaos ?? (divine != null && chaosPerDivine != null ? divine * chaosPerDivine : null);
  if (divineValue != null && divineValue >= 100) return 20;
  if (divineValue != null && divineValue >= 1) return 17;
  if (chaosValue != null && chaosValue > 10) return 15;
  return 13;
}

export type TrendMark = "up" | "down" | "flat";

export function trendMark(change: number | null | undefined): TrendMark | null {
  if (change == null || !Number.isFinite(change)) return null;
  if (change > 10) return "up";
  if (change < -10) return "down";
  return "flat";
}

function formatTiered(value: UnitValues, rates: CurrencyRates): FormattedDisplay {
  const tier = tierFor(value, rates);
  if (tier === "divine") return { text: `${trimNumber(value.divine)} div`, tier };
  if (tier === "chaos") {
    const chaos = value.chaos ?? 0;
    return { text: chaos >= 0.01 ? `${chaos >= 1 ? trimNumber(chaos) : trimSmall(chaos)} chaos` : "<0.01 chaos", tier };
  }
  const exalted = value.exalted;
  if (exalted == null) {
    if (value.chaos != null) return { text: `${trimNumber(value.chaos)} chaos`, tier: "chaos" };
    return { text: `${trimNumber(value.divine)} div`, tier: "divine" };
  }
  if (exalted >= 1) return { text: `${trimNumber(exalted)} ex`, tier: "exalted" };
  return { text: exalted >= 0.01 ? `${trimSmall(exalted)} ex` : "<0.01 ex", tier: "exalted" };
}

function tierFor(value: UnitValues, rates: CurrencyRates): PriceTier {
  if (value.divine >= 1) return "divine";
  const exaltedCheaper = rates.exaltedCheaperThanChaos;
  // Path of Exile 1 usually prices Exalted above Chaos, so the exalted band would be nonsense.
  if (exaltedCheaper === false) return "chaos";
  if (value.chaos != null && value.chaos >= 1) return "chaos";
  if (value.chaos == null && value.exalted == null) return "divine";
  if (value.chaos == null && value.exalted != null) return "exalted";
  return "exalted";
}

function fillRates(value: UnitValues, rates: CurrencyRates): UnitValues {
  return {
    divine: value.divine,
    chaos: value.chaos ?? (rates.chaosPerDivine != null ? value.divine * rates.chaosPerDivine : null),
    exalted: value.exalted ?? (rates.exaltedPerDivine != null ? value.divine * rates.exaltedPerDivine : null),
  };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

function trimNumber(value: number): string {
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1);
  if (value >= 1) return value.toFixed(2).replace(/\.?0+$/, "");
  if (value >= 0.1) return value.toFixed(2);
  return value.toFixed(2);
}

function trimSmall(value: number): string {
  if (value >= 0.1) return value.toFixed(2);
  return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}
