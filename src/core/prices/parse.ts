import { GameId } from "../types.js";
import { CategorySpec } from "./categories.js";
import { LeagueInfo, PriceLine, PriceVariant } from "./types.js";

export function parseLeagues(payload: unknown): LeagueInfo[] {
  if (!Array.isArray(payload)) {
    throw new Error("League list was not an array.");
  }
  const leagues: LeagueInfo[] = [];
  for (const row of payload) {
    if (!row || typeof row !== "object") continue;
    const id = stringField(row, "id");
    const name = stringField(row, "name") ?? id;
    if (id) leagues.push({ id, name: name ?? id });
  }
  if (leagues.length === 0) {
    throw new Error("League list was empty.");
  }
  return leagues;
}

/** poe.ninja documents that the first league is the current temporary challenge league. */
export function currentLeague(leagues: LeagueInfo[]): LeagueInfo {
  return leagues[0];
}

export function parseOverview(
  game: GameId,
  spec: CategorySpec,
  payload: unknown,
  baseUrl: string,
): PriceLine[] {
  if (!payload || typeof payload !== "object") {
    throw new Error(`${spec.label} overview was not an object.`);
  }
  const body = payload as Record<string, unknown>;
  if (spec.kind === "exchange") return parseExchange(game, spec, body, baseUrl);
  if (spec.kind === "stash-currency") return parseStashCurrency(game, spec, body, baseUrl);
  return parseStashItems(game, spec, body, baseUrl);
}

function parseExchange(
  game: GameId,
  spec: CategorySpec,
  body: Record<string, unknown>,
  baseUrl: string,
): PriceLine[] {
  const lines = asArray(body.lines);
  const items = indexItems(body);
  const core = asRecord(body.core);
  const primary = stringField(core, "primary");
  const rates = asRecord(core?.rates);
  const result: PriceLine[] = [];

  for (const raw of lines) {
    const line = asRecord(raw);
    if (!line) continue;
    const id = stringField(line, "id");
    if (!id) continue;
    const meta = items.get(id);
    const primaryValue = numberField(line, "primaryValue");
    const converted = convertPrimary(primaryValue, primary, rates);
    result.push({
      key: lineKey(game, spec.type, id, emptyVariant()),
      game,
      category: spec.type,
      categoryLabel: spec.label,
      kind: spec.kind,
      name: meta?.name ?? id,
      variant: emptyVariant(),
      chaosValue: converted.chaos,
      divineValue: converted.divine,
      exaltedValue: converted.exalted,
      primaryValue,
      primaryCurrency: primary,
      iconUrl: absolutizeIcon(meta?.image ?? null, baseUrl),
      listingCount: null,
      changePercent: sparkChange(line, "sparkline"),
    });
  }
  return result;
}

function parseStashItems(
  game: GameId,
  spec: CategorySpec,
  body: Record<string, unknown>,
  baseUrl: string,
): PriceLine[] {
  const lines = asArray(body.lines);
  const core = asRecord(body.core);
  const primary = stringField(core, "primary");
  const rates = asRecord(core?.rates);
  const result: PriceLine[] = [];

  for (const raw of lines) {
    const line = asRecord(raw);
    if (!line) continue;
    const name = stringField(line, "name");
    if (!name) continue;
    const variant = readVariant(line);
    const chaosValue = numberField(line, "chaosValue");
    const divineValue = numberField(line, "divineValue");
    const exaltedValue = numberField(line, "exaltedValue");
    const primaryValue = numberField(line, "primaryValue");
    const converted = primaryValue != null ? convertPrimary(primaryValue, primary, rates) : null;
    const identity = stringField(line, "detailsId") ?? stringField(line, "itemId") ?? name;
    result.push({
      key: lineKey(game, spec.type, identity, variant),
      game,
      category: spec.type,
      categoryLabel: spec.label,
      kind: spec.kind,
      name,
      variant,
      chaosValue: chaosValue ?? converted?.chaos ?? null,
      divineValue: divineValue ?? converted?.divine ?? null,
      exaltedValue: exaltedValue ?? converted?.exalted ?? null,
      primaryValue,
      primaryCurrency: primary,
      iconUrl: absolutizeIcon(stringField(line, "icon"), baseUrl),
      listingCount: numberField(line, "listingCount"),
      changePercent: sparkChange(line, "sparkLine"),
    });
  }
  return result;
}

function parseStashCurrency(
  game: GameId,
  spec: CategorySpec,
  body: Record<string, unknown>,
  baseUrl: string,
): PriceLine[] {
  const lines = asArray(body.lines);
  const details = new Map<string, { name: string; icon: string | null }>();
  for (const raw of asArray(body.currencyDetails)) {
    const row = asRecord(raw);
    if (!row) continue;
    const name = stringField(row, "name");
    if (!name) continue;
    details.set(name, { name, icon: stringField(row, "icon") });
  }
  const result: PriceLine[] = [];
  for (const raw of lines) {
    const line = asRecord(raw);
    if (!line) continue;
    const name = stringField(line, "currencyTypeName");
    if (!name) continue;
    const chaos = numberField(line, "chaosEquivalent");
    result.push({
      key: lineKey(game, spec.type, name, emptyVariant()),
      game,
      category: spec.type,
      categoryLabel: spec.label,
      kind: spec.kind,
      name,
      variant: emptyVariant(),
      chaosValue: chaos,
      divineValue: null,
      exaltedValue: null,
      primaryValue: chaos,
      primaryCurrency: "chaos",
      iconUrl: absolutizeIcon(details.get(name)?.icon ?? null, baseUrl),
      listingCount: null,
      changePercent: sparkChange(line, "sparkline"),
    });
  }
  return result;
}

export function lineKey(game: GameId, category: string, identity: string, variant: PriceVariant): string {
  return [
    game,
    category,
    identity,
    variant.baseType ?? "",
    variant.variant ?? "",
    variant.links ?? "",
    variant.gemLevel ?? "",
    variant.gemQuality ?? "",
    variant.corrupted == null ? "" : variant.corrupted ? "c" : "n",
    variant.mapTier ?? "",
  ].join("|");
}

export function variantLabel(variant: PriceVariant): string {
  const parts: string[] = [];
  if (variant.baseType) parts.push(variant.baseType);
  if (variant.variant) parts.push(variant.variant);
  if (variant.links != null) parts.push(`${variant.links}-link`);
  if (variant.gemLevel != null) parts.push(`level ${variant.gemLevel}`);
  if (variant.gemQuality != null) parts.push(`${variant.gemQuality}% quality`);
  if (variant.corrupted === true) parts.push("corrupted");
  if (variant.corrupted === false) parts.push("uncorrupted");
  if (variant.mapTier != null) parts.push(`tier ${variant.mapTier}`);
  return parts.join(" · ");
}

function readVariant(line: Record<string, unknown>): PriceVariant {
  return {
    variant: stringField(line, "variant"),
    links: numberField(line, "links"),
    baseType: stringField(line, "baseType"),
    gemLevel: numberField(line, "gemLevel"),
    gemQuality: numberField(line, "gemQuality"),
    corrupted: boolField(line, "corrupted"),
    mapTier: numberField(line, "mapTier"),
  };
}

function emptyVariant(): PriceVariant {
  return {
    variant: null,
    links: null,
    baseType: null,
    gemLevel: null,
    gemQuality: null,
    corrupted: null,
    mapTier: null,
  };
}

function sparkChange(line: Record<string, unknown>, field: "sparkline" | "sparkLine"): number | null {
  const spark = asRecord(line[field]) ?? asRecord(line.sparkline) ?? asRecord(line.sparkLine);
  return spark ? numberField(spark, "totalChange") : null;
}

function convertPrimary(
  value: number | null,
  primary: string | null,
  rates: Record<string, unknown> | null,
): { chaos: number | null; divine: number | null; exalted: number | null } {
  if (value == null) return { chaos: null, divine: null, exalted: null };
  const divineRate = rates ? numberField(rates, "divine") : null;
  const chaosRate = rates ? numberField(rates, "chaos") : null;
  const exaltedRate = rates ? numberField(rates, "exalted") : null;

  if (primary === "chaos") {
    return {
      chaos: value,
      divine: divineRate && divineRate !== 0 ? value * divineRate : null,
      exalted: exaltedRate && exaltedRate !== 0 ? value * exaltedRate : null,
    };
  }
  if (primary === "divine") {
    return {
      divine: value,
      chaos: chaosRate != null ? value * chaosRate : null,
      exalted: exaltedRate != null ? value * exaltedRate : null,
    };
  }
  return { chaos: null, divine: null, exalted: null };
}

function indexItems(body: Record<string, unknown>): Map<string, { name: string; image: string | null }> {
  const map = new Map<string, { name: string; image: string | null }>();
  const core = asRecord(body.core);
  const lists = [asArray(body.items), asArray(core?.items)];
  for (const list of lists) {
    for (const raw of list) {
      const row = asRecord(raw);
      if (!row) continue;
      const id = stringField(row, "id");
      const name = stringField(row, "name");
      if (!id || !name) continue;
      map.set(id, { name, image: stringField(row, "image") ?? stringField(row, "icon") });
    }
  }
  return map;
}

export function absolutizeIcon(icon: string | null, baseUrl: string): string | null {
  if (!icon) return null;
  if (/^https?:\/\//i.test(icon)) return icon;
  // Relative /gen/image paths are GGG art hosted on web.poecdn.com.
  // The same path on poe.ninja is blocked for this app's requests.
  if (icon.startsWith("/gen/") || icon.startsWith("/image/")) {
    return `https://web.poecdn.com${icon}`;
  }
  if (icon.startsWith("/")) return `${baseUrl.replace(/\/+$/, "")}${icon}`;
  return icon;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function stringField(row: Record<string, unknown> | null, key: string): string | null {
  if (!row) return null;
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberField(row: Record<string, unknown> | null, key: string): number | null {
  if (!row) return null;
  const value = row[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function boolField(row: Record<string, unknown>, key: string): boolean | null {
  const value = row[key];
  return typeof value === "boolean" ? value : null;
}
