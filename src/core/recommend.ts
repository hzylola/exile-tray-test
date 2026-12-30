import { normalizeName } from "./recognition/parseReward.js";

export type RecommendKind = "fixed" | "guaranteed-rest" | "value";

export interface RecommendRule {
  id: string;
  name: string;
  kind: RecommendKind;
  /** Chaos value used when the item was placed by estimated value. */
  estimatedChaos: number | null;
}

export interface GambleOrderEntry {
  id: string;
  name: string;
  /** When true, remaining gambles are ranked by typical pool value. */
  byTypicalValue: boolean;
}

export interface RecommendRow {
  name: string;
  priceChaos: number | null;
  gamble: boolean;
  typicalChaos: number | null;
}

export interface RecommendSettings {
  rules: RecommendRule[];
  gambleOrder: GambleOrderEntry[];
  gambleThresholdChaos: number;
  /** When every guaranteed row is below this chaos value, any gamble wins. */
  gambleFloorChaos: number;
  gamblesNeverBeatGuaranteed: boolean;
}

export const DEFAULT_GAMBLE_THRESHOLD = 5;
export const DEFAULT_GAMBLE_FLOOR = 1;

export const DEFAULT_RECOMMEND_RULES: RecommendRule[] = [
  { id: "mirror", name: "Mirror of Kalandra", kind: "fixed", estimatedChaos: null },
  { id: "hinekora", name: "Hinekora's Lock", kind: "fixed", estimatedChaos: null },
  { id: "very-rare", name: "Very Rare Unique Item", kind: "fixed", estimatedChaos: null },
  { id: "guaranteed-rest", name: "All other guaranteed rows (by price)", kind: "guaranteed-rest", estimatedChaos: null },
];

export const DEFAULT_GAMBLE_ORDER: GambleOrderEntry[] = [
  { id: "unique-belt", name: "Unique Belt", byTypicalValue: false },
  { id: "random-currency", name: "5x Random Currency", byTypicalValue: false },
  { id: "other-gambles", name: "Others by typical value", byTypicalValue: true },
];

const GAMBLE_PATTERNS = [
  /\brare unique item\b/,
  /\bvery rare unique item\b/,
  /\brandom currency\b/,
  /\bunique belt\b/,
  /\bunique jewel+ery\b/,
  /\bunique jewelry\b/,
  /\bunique (amulet|armou?r|body armou?r|boots|bow|crossbow|focus|gloves|helmet|one hand mace|quarterstaff|quiver|ring|sceptre|scepter|shield|spear|staff|talisman|two hand mace|wand)\b/,
  /\brandom\b/,
  /\bgamble\b/,
];

export function isGambleReward(name: string): boolean {
  const normalized = normalizeName(name);
  return GAMBLE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isRandomCurrency(name: string): boolean {
  return /\brandom currency\b/.test(normalizeName(name));
}

export function namesMatch(left: string, right: string): boolean {
  const a = stripQuantity(normalizeName(left));
  const b = stripQuantity(normalizeName(right));
  if (!a || !b) return false;
  return a === b;
}

function stripQuantity(name: string): string {
  return name.replace(/^\d+\s*x?\s+/, "").trim();
}

export function defaultRecommendSettings(): RecommendSettings {
  return {
    rules: DEFAULT_RECOMMEND_RULES.map((rule) => ({ ...rule })),
    gambleOrder: DEFAULT_GAMBLE_ORDER.map((entry) => ({ ...entry })),
    gambleThresholdChaos: DEFAULT_GAMBLE_THRESHOLD,
    gambleFloorChaos: DEFAULT_GAMBLE_FLOOR,
    gamblesNeverBeatGuaranteed: true,
  };
}

/**
 * Pick the recommended reward index.
 * Fixed table rows win in table order. Then the most valuable guaranteed row.
 * Gambles stay behind guaranteed rows unless the threshold exception applies.
 * When only gambles are on screen, the gamble-only order is used.
 */
export function chooseRecommendedIndex(rows: RecommendRow[], settings: RecommendSettings = defaultRecommendSettings()): number | null {
  if (!rows.length) return null;
  const prepared = rows.map((row, index) => ({
    ...row,
    index,
    gamble: row.gamble || isGambleReward(row.name),
  }));

  for (const rule of settings.rules) {
    if (rule.kind === "guaranteed-rest") {
      const guaranteed = prepared.filter((row) => !row.gamble && !claimedByEarlierFixed(row.name, settings.rules, rule.id));
      const valued = prepared.filter((row) => ruleMatchesValue(row, settings.rules));
      const pool = [...guaranteed, ...valued.filter((row) => !guaranteed.includes(row))];
      const best = bestByPrice(pool);
      if (best) {
        const exception = gambleException(prepared, settings);
        if (exception != null) return exception;
        return best.index;
      }
      continue;
    }
    if (rule.kind === "value") {
      continue;
    }
    const match = prepared.find((row) => namesMatch(row.name, rule.name));
    if (match) return match.index;
  }

  const guaranteed = prepared.filter((row) => !row.gamble);
  if (guaranteed.length) {
    const exception = gambleException(prepared, settings);
    if (exception != null) return exception;
    if (!settings.gamblesNeverBeatGuaranteed) {
      const gambleBest = bestGamble(prepared, settings);
      const guaranteedBest = bestByPrice(guaranteed);
      if (gambleBest != null && guaranteedBest) {
        const gamble = prepared[gambleBest];
        const gambleValue = gamble.priceChaos ?? gamble.typicalChaos ?? -1;
        const guaranteedValue = guaranteedBest.priceChaos ?? -1;
        if (gambleValue > guaranteedValue) return gambleBest;
      }
    }
    return bestByPrice(guaranteed)?.index ?? guaranteed[0].index;
  }

  return bestGamble(prepared, settings);
}

function claimedByEarlierFixed(name: string, rules: RecommendRule[], restId: string): boolean {
  for (const rule of rules) {
    if (rule.id === restId) return false;
    if (rule.kind === "fixed" && namesMatch(name, rule.name)) return true;
  }
  return false;
}

function ruleMatchesValue(row: { name: string; priceChaos: number | null }, rules: RecommendRule[]): boolean {
  return rules.some((rule) => rule.kind === "value" && namesMatch(row.name, rule.name));
}

function bestByPrice<T extends { priceChaos: number | null; index: number }>(rows: T[]): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!best) {
      best = row;
      continue;
    }
    const value = row.priceChaos ?? -1;
    const bestValue = best.priceChaos ?? -1;
    if (value > bestValue) best = row;
  }
  return best;
}

function gambleException(
  rows: Array<RecommendRow & { index: number }>,
  settings: RecommendSettings,
): number | null {
  const guaranteed = rows.filter((row) => !row.gamble);
  if (!guaranteed.length) return null;
  // 5x Random Currency still wins when every guaranteed row is under the 5c line.
  if (settings.gamblesNeverBeatGuaranteed && allGuaranteedBelow(guaranteed, settings.gambleThresholdChaos)) {
    const currency = rows.find((row) => isRandomCurrency(row.name));
    if (currency) return currency.index;
  }
  // Under 1c, any gamble beats the guaranteed rows. Gamble-only order decides.
  if (allGuaranteedBelow(guaranteed, settings.gambleFloorChaos)) {
    return bestGamble(rows, settings);
  }
  return null;
}

function allGuaranteedBelow(rows: Array<{ priceChaos: number | null }>, threshold: number): boolean {
  return rows.every((row) => row.priceChaos != null && row.priceChaos < threshold);
}

function bestGamble(rows: Array<RecommendRow & { index: number }>, settings: RecommendSettings): number | null {
  const gambles = rows.filter((row) => row.gamble);
  if (!gambles.length) return null;
  for (const entry of settings.gambleOrder) {
    if (entry.byTypicalValue) {
      let best = gambles[0];
      for (const row of gambles) {
        const value = row.typicalChaos ?? row.priceChaos ?? -1;
        const bestValue = best.typicalChaos ?? best.priceChaos ?? -1;
        if (value > bestValue) best = row;
      }
      return best.index;
    }
    const match = gambles.find((row) => namesMatch(row.name, entry.name));
    if (match) return match.index;
  }
  return gambles[0].index;
}

export function sanitizeRecommendRules(input: unknown): RecommendRule[] {
  if (!Array.isArray(input) || input.length === 0) return defaultRecommendSettings().rules;
  const rules: RecommendRule[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<RecommendRule>;
    const name = String(row.name ?? "").trim();
    if (!name) continue;
    const kind: RecommendKind = row.kind === "guaranteed-rest" || row.kind === "value" ? row.kind : "fixed";
    const estimated = row.estimatedChaos == null ? NaN : Number(row.estimatedChaos);
    rules.push({
      id: String(row.id ?? `rule-${rules.length + 1}`),
      name,
      kind,
      estimatedChaos: Number.isFinite(estimated) ? estimated : null,
    });
  }
  if (!rules.some((rule) => rule.kind === "guaranteed-rest")) {
    rules.push({ ...DEFAULT_RECOMMEND_RULES[3] });
  }
  return rules.length ? rules : defaultRecommendSettings().rules;
}

export function sanitizeGambleOrder(input: unknown): GambleOrderEntry[] {
  if (!Array.isArray(input) || input.length === 0) return defaultRecommendSettings().gambleOrder;
  const order: GambleOrderEntry[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<GambleOrderEntry>;
    const name = String(row.name ?? "").trim();
    if (!name) continue;
    order.push({
      id: String(row.id ?? `gamble-${order.length + 1}`),
      name,
      byTypicalValue: Boolean(row.byTypicalValue) || /typical value/i.test(name),
    });
  }
  return order.length ? order : defaultRecommendSettings().gambleOrder;
}

export function insertRecommendRule(
  rules: RecommendRule[],
  rule: RecommendRule,
  position: { mode: "between"; afterId: string | null } | { mode: "value" },
): RecommendRule[] {
  const next = rules.filter((item) => item.id !== rule.id).map((item) => ({ ...item }));
  if (position.mode === "value") {
    const placed = { ...rule, kind: "value" as const };
    const rest = next.findIndex((item) => item.kind === "guaranteed-rest");
    const at = rest >= 0 ? rest : next.length;
    next.splice(at, 0, placed);
    return next;
  }
  const placed = { ...rule, kind: "fixed" as const };
  if (!position.afterId) {
    next.unshift(placed);
    return next;
  }
  const index = next.findIndex((item) => item.id === position.afterId);
  next.splice(index >= 0 ? index + 1 : next.length, 0, placed);
  return next;
}
