import { PriceLine } from "../../prices/types.js";

/**
 * Ritual rewards use the ordinary unique base.
 * poe.ninja lists many PoE 2 uniques twice with the same icon: once on the
 * normal base and once on a Runeforged or Runemastered base, often at a very
 * different price. Those forged bases are not a Ritual price range.
 * A range stays only when the remaining lines are still genuinely different,
 * such as jewel colours the icon cannot tell apart.
 */
export function ritualPriceLines(lines: PriceLine[], catalog: PriceLine[] = []): PriceLine[] {
  const ordinary = lines.filter((line) => !isForgedUniqueBase(line));
  if (ordinary.length) return ordinary;
  const names = new Set(lines.map((line) => line.name));
  const categories = new Set(lines.map((line) => line.category));
  const fallback = catalog.filter((line) => names.has(line.name) && categories.has(line.category) && !isForgedUniqueBase(line));
  return fallback.length ? uniqueByKey(fallback) : lines;
}

export function isForgedUniqueBase(line: PriceLine): boolean {
  const base = line.variant?.baseType?.trim() ?? "";
  return /^(Runeforged|Runemastered)\b/i.test(base);
}

function uniqueByKey(lines: PriceLine[]): PriceLine[] {
  const seen = new Set<string>();
  const out: PriceLine[] = [];
  for (const line of lines) {
    if (seen.has(line.key)) continue;
    seen.add(line.key);
    out.push(line);
  }
  return out;
}
