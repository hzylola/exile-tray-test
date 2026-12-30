import { compareValue, CurrencyRates, DisplayCurrency, formatDisplay, PriceTier, ratesFromLines, UnitValues } from "../prices/displayCurrency.js";
import { PriceLine } from "../prices/types.js";
import { normalizeName } from "./parseReward.js";

export interface PriceMatch {
  line: PriceLine | null;
  lines: PriceLine[];
  score: number;
  kind: "exact" | "fuzzy" | "range" | "none";
}

interface IndexedLine {
  line: PriceLine;
  key: string;
  trigrams: Set<string>;
}

interface PriceIndex {
  expedition: IndexedLine[];
  all: IndexedLine[];
  rates: CurrencyRates;
}

const indexCache = new WeakMap<PriceLine[], PriceIndex>();

export function matchPriceName(query: string, lines: PriceLine[]): PriceMatch {
  const needle = normalizeName(query);
  if (!needle || lines.length === 0) return { line: null, lines: [], score: 0, kind: "none" };
  const index = priceIndex(lines);
  const restricted = matchIndexed(needle, index.expedition);
  if (restricted.kind !== "none") return restricted;
  if (index.expedition.length === index.all.length) return restricted;
  return matchIndexed(needle, index.all);
}

export function ratesForLines(lines: PriceLine[]): CurrencyRates {
  return priceIndex(lines).rates;
}

function priceIndex(lines: PriceLine[]): PriceIndex {
  const cached = indexCache.get(lines);
  if (cached) return cached;
  const all = lines.map((line) => {
    const key = normalizeName(line.name);
    return { line, key, trigrams: trigrams(key) };
  });
  const expedition = all.filter((entry) => entry.line.kind === "exchange");
  const built = { expedition: expedition.length ? expedition : all, all, rates: ratesFromLines(lines) };
  indexCache.set(lines, built);
  return built;
}

function matchIndexed(needle: string, indexed: IndexedLine[]): PriceMatch {
  const shownLevel = needle.match(/^(.*?)\s+level\s+(\d+)$/);
  if (shownLevel) {
    const leveled = `${shownLevel[1].trim()} level ${shownLevel[2]}`;
    const exactLevel = indexed.filter((entry) => entry.key === leveled);
    if (exactLevel.length === 1) return { line: exactLevel[0].line, lines: [exactLevel[0].line], score: 1, kind: "exact" };
    if (exactLevel.length > 1) {
      const priced = exactLevel.map((entry) => entry.line).filter((line) => line.primaryValue != null || line.divineValue != null);
      if (priced.length === 1) return { line: priced[0], lines: priced, score: 1, kind: "exact" };
      return { line: null, lines: exactLevel.map((entry) => entry.line), score: 1, kind: "range" };
    }
    // A shown level must not fall through to a different level of the same item.
    return matchLeveled(leveled, shownLevel[2], indexed);
  }

  const uncut = uncutGemBase(needle);
  if (uncut) {
    const variants = indexed.filter((entry) => entry.key.startsWith(`${uncut} level`)).map((entry) => entry.line);
    if (variants.length) return { line: null, lines: variants, score: 1, kind: "range" };
  }

  const exact = indexed.filter((entry) => entry.key === needle);
  if (exact.length === 1) return { line: exact[0].line, lines: [exact[0].line], score: 1, kind: "exact" };
  if (exact.length > 1) {
    const priced = exact.map((entry) => entry.line).filter((line) => line.primaryValue != null || line.divineValue != null);
    if (priced.length === 1) return { line: priced[0], lines: priced, score: 1, kind: "exact" };
    return { line: null, lines: exact.map((entry) => entry.line), score: 1, kind: "range" };
  }

  const needleTrigrams = trigrams(needle);
  let best: { line: PriceLine; score: number } | null = null;
  let second = 0;
  for (const entry of indexed) {
    if (!entry.key) continue;
    const lengthGap = Math.abs(needle.length - entry.key.length);
    if (lengthGap > Math.max(4, Math.round(needle.length * 0.4))) continue;
    if (needleTrigrams.size && entry.trigrams.size && overlap(needleTrigrams, entry.trigrams) === 0) continue;
    const score = similarity(needle, entry.key);
    if (!best || score > best.score) {
      second = best?.score ?? 0;
      best = { line: entry.line, score };
    } else if (score > second) {
      second = score;
    }
  }

  if (!best || best.score < 0.84) return { line: null, lines: [], score: best?.score ?? 0, kind: "none" };
  const lengthGap = Math.abs(needle.length - normalizeName(best.line.name).length);
  if (lengthGap > Math.max(3, Math.round(needle.length * 0.28)) && best.score < 0.93) {
    return { line: null, lines: [], score: best.score, kind: "none" };
  }
  if (best.score < 0.92 && best.score - second < 0.04) {
    return { line: null, lines: [], score: best.score, kind: "none" };
  }
  return { line: best.line, lines: [best.line], score: best.score, kind: "fuzzy" };
}

function uncutGemBase(needle: string): string | null {
  for (const base of ["uncut skill gem", "uncut support gem", "uncut spirit gem"]) {
    const prefix = base.slice(0, base.lastIndexOf(" "));
    if (needle.startsWith(prefix) && similarity(needle, base) >= 0.78) return base;
  }
  return null;
}

/** Fuzzy-match a leveled name only against the same level. */
function matchLeveled(needle: string, level: string, indexed: IndexedLine[]): PriceMatch {
  const sameLevel = indexed.filter((entry) => entry.key.endsWith(` level ${level}`));
  if (!sameLevel.length) return { line: null, lines: [], score: 0, kind: "none" };
  const needleTrigrams = trigrams(needle);
  let best: { line: PriceLine; score: number } | null = null;
  let second = 0;
  for (const entry of sameLevel) {
    const lengthGap = Math.abs(needle.length - entry.key.length);
    if (lengthGap > Math.max(4, Math.round(needle.length * 0.4))) continue;
    if (needleTrigrams.size && entry.trigrams.size && overlap(needleTrigrams, entry.trigrams) === 0) continue;
    const score = similarity(needle, entry.key);
    if (!best || score > best.score) {
      second = best?.score ?? 0;
      best = { line: entry.line, score };
    } else if (score > second) {
      second = score;
    }
  }
  if (!best || best.score < 0.84) return { line: null, lines: [], score: best?.score ?? 0, kind: "none" };
  if (best.score < 0.92 && best.score - second < 0.04) return { line: null, lines: [], score: best.score, kind: "none" };
  return { line: best.line, lines: [best.line], score: best.score, kind: "fuzzy" };
}

function trigrams(value: string): Set<string> {
  const text = `  ${value} `;
  const out = new Set<string>();
  for (let i = 0; i < text.length - 2; i++) out.add(text.slice(i, i + 3));
  return out;
}

function overlap(left: Set<string>, right: Set<string>): number {
  let count = 0;
  for (const gram of left) if (right.has(gram)) count += 1;
  return count;
}

export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const distance = levenshtein(a, b);
  return 1 - distance / Math.max(a.length, b.length, 1);
}

function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const prev = new Array<number>(cols);
  const curr = new Array<number>(cols);
  for (let j = 0; j < cols; j++) prev[j] = j;
  for (let i = 1; i < rows; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j < cols; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j < cols; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export interface PriceEnd {
  text: string;
  tier: PriceTier;
}

export interface FormattedPrice {
  text: string;
  detail: string | null;
  tier: PriceTier;
  low: PriceEnd | null;
  high: PriceEnd | null;
}

export function formatMatchedPrice(
  match: PriceMatch,
  quantity: number,
  currency: DisplayCurrency = "ecd",
  rates?: CurrencyRates,
): FormattedPrice | null {
  if (match.kind === "none") return null;
  const resolvedRates = rates ?? ratesFromLines(match.lines.length ? match.lines : match.line ? [match.line] : []);
  if (match.kind === "range") {
    const values = match.lines
      .map((line) => unitValues(line))
      .filter((value): value is UnitValues => value != null);
    if (!values.length) return { text: "?", detail: null, tier: "plain", low: null, high: null };
    const totals = values.map((value) => scale(value, quantity));
    const low = totals.reduce((best, value) => (compareValue(value, currency) < compareValue(best, currency) ? value : best));
    const high = totals.reduce((best, value) => (compareValue(value, currency) > compareValue(best, currency) ? value : best));
    // Each end uses its own natural tier in the default display. A single-currency
    // mode keeps both ends in that currency.
    const lowEnd = formatDisplay(low, currency, resolvedRates);
    const highEnd = formatDisplay(high, currency, resolvedRates);
    return {
      text: `${lowEnd.text} – ${highEnd.text}`,
      detail: null,
      tier: highEnd.tier,
      low: lowEnd,
      high: highEnd,
    };
  }
  if (!match.line) return null;
  const unit = unitValues(match.line);
  if (!unit) return { text: "?", detail: null, tier: "plain", low: null, high: null };
  const total = scale(unit, quantity);
  const formatted = formatDisplay(total, currency, resolvedRates);
  return {
    text: formatted.text,
    detail: null,
    tier: formatted.tier,
    low: null,
    high: null,
  };
}

function unitValues(line: PriceLine): UnitValues | null {
  const divine = line.divineValue ?? (line.primaryCurrency === "divine" ? line.primaryValue : null);
  if (divine == null || !Number.isFinite(divine)) return null;
  return {
    divine,
    exalted: line.exaltedValue,
    chaos: line.chaosValue,
  };
}

function scale(value: UnitValues, quantity: number): UnitValues {
  return {
    divine: value.divine * quantity,
    exalted: value.exalted == null ? null : value.exalted * quantity,
    chaos: value.chaos == null ? null : value.chaos * quantity,
  };
}

