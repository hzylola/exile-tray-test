export type RumourRank = "S" | "A" | "B" | "C" | "D";

export interface RumourEntry {
  id: string;
  name: string;
  description: string;
  rank: RumourRank;
}

/**
 * Default island rumours. Names and ranks follow the ConquestCapped Expedition
 * tier list updated 12 December 2026, cross-checked with ExileWatch on 18 December 2026.
 * Descriptions use that list's short wording.
 */
export const DEFAULT_RUMOURS: RumourEntry[] = [
  { id: "fallen-stars", name: "Fallen stars", description: "Buffed Remnants, including a 10-rune", rank: "S" },
  { id: "unknown-ruins", name: "Unknown ruins", description: "Free Logbook region via leylines", rank: "S" },
  { id: "origin-of-the-fall", name: "Origin of the fall", description: "Olroth boss", rank: "S" },
  { id: "end-of-the-circle", name: "End of the circle", description: "Medved boss", rank: "A" },
  { id: "endless-cliffs", name: "Endless cliffs", description: "More item rarity, extra Rogue Exiles", rank: "A" },
  { id: "sulphite", name: "Sulphite!", description: "More rarity + hidden boss", rank: "A" },
  { id: "bleak-and-awful", name: "Bleak and awful", description: "Extra Strongboxes", rank: "A" },
  { id: "reflective-waters", name: "Reflective waters", description: "Unique map, special ring base", rank: "A" },
  { id: "a-good-fellow", name: "A good fellow", description: "Random unique from the Nameless Seer", rank: "A" },
  { id: "crazed-chieftain", name: "Crazed Chieftain", description: "Boss, chance at Rakiata's Flow", rank: "A" },
  { id: "cold-as-ice", name: "Cold as ice", description: "Vaal relics, old Expedition buffs, strong builds", rank: "B" },
  { id: "somethin-fishy", name: "Somethin' fishy", description: "Clam chests, Pearlescent Amulets", rank: "B" },
  { id: "warm-but-risky", name: "Warm but risky", description: "Azmeri wisps, exp, Beyond", rank: "B" },
  { id: "its-dry-at-least", name: "It's dry at least", description: "Woodman's Locker chests, stronger monsters", rank: "B" },
  { id: "nothin-to-drink", name: "Nothin' to drink", description: "Oil derricks with big explosions", rank: "B" },
  { id: "all-that-glitters", name: "All that glitters", description: "Castaway, lots of gold", rank: "B" },
  { id: "the-last-to-fall", name: "The last to fall", description: "Vorana boss", rank: "C" },
  { id: "wild-roaming-free", name: "Wild roaming free", description: "More experience, Coalesced Corruption, totems", rank: "C" },
  { id: "almost-paradise", name: "Almost paradise", description: "Untainted Paradise, more experience", rank: "C" },
  { id: "stardrinker", name: "Stardrinker", description: "Uhtred boss", rank: "D" },
];

const RANKS = new Set<RumourRank>(["S", "A", "B", "C", "D"]);

export function rumourBadgeText(entry: Pick<RumourEntry, "description" | "rank">): string {
  return `${entry.description} (${entry.rank})`;
}

export function normalizeRumour(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchRumour(text: string, table: RumourEntry[] = DEFAULT_RUMOURS): RumourEntry | null {
  const needle = normalizeRumour(text.replace(/\.{2,}|…/g, " "));
  if (needle.length < 4) return null;
  let best: RumourEntry | null = null;
  let bestScore = 0;
  let second = 0;
  for (const entry of table) {
    const score = rumourScore(needle, normalizeRumour(entry.name));
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      best = entry;
    } else if (score > second) {
      second = score;
    }
  }
  if (!best || bestScore < 0.58) return null;
  if (bestScore < 0.74 && bestScore - second < 0.05) return null;
  return best;
}

function rumourScore(needle: string, name: string): number {
  if (!name) return 0;
  if (needle === name || needle.includes(name)) return 1;
  // A short OCR fragment must not match a longer rumour name.
  if (name.includes(needle) && needle.length >= Math.max(6, Math.ceil(name.length * 0.6))) return 1;
  const distance = levenshtein(needle, name);
  const ratio = 1 - distance / Math.max(needle.length, name.length);
  const needleTokens = needle.split(" ");
  const nameTokens = name.split(" ");
  let hits = 0;
  for (const token of nameTokens) {
    if (token.length < 3) continue;
    if (needleTokens.some((part) => part === token || levenshtein(part, token) <= 1 || (token.length >= 4 && levenshtein(part, token) <= 2))) {
      hits += 1;
    }
  }
  const significant = nameTokens.filter((token) => token.length >= 3);
  const tokenScore = significant.length ? hits / significant.length : 0;
  const tail = significant[significant.length - 1];
  const tailHit = tail && needleTokens.some((part) => part === tail || levenshtein(part, tail) <= 1);
  const tailScore = tailHit && significant.length >= 2 ? 0.66 : 0;
  return Math.max(ratio, tokenScore * 0.92, tailScore);
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const nextDiagonal = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + cost);
      diagonal = nextDiagonal;
    }
  }
  return prev[b.length];
}

/** Keep rumours that are not on screen when only part of the table is editable. */
export function mergeRumourEdits(table: RumourEntry[], edits: Array<Partial<RumourEntry>>): RumourEntry[] {
  const byId = new Map(edits.map((edit) => [String(edit.id ?? ""), edit]));
  return table.map((entry) => {
    const edit = byId.get(entry.id);
    if (!edit) return { ...entry };
    const rank = String(edit.rank ?? entry.rank).trim().toUpperCase() as RumourRank;
    return {
      ...entry,
      name: String(edit.name ?? entry.name),
      description: String(edit.description ?? entry.description),
      rank: RANKS.has(rank) ? rank : entry.rank,
    };
  });
}

export function sanitizeRumours(input: unknown): RumourEntry[] {
  if (!Array.isArray(input) || input.length === 0) return DEFAULT_RUMOURS.map((entry) => ({ ...entry }));
  const rows: RumourEntry[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<RumourEntry>;
    const name = String(row.name ?? "").trim();
    const description = String(row.description ?? "").trim();
    const rank = String(row.rank ?? "").trim().toUpperCase() as RumourRank;
    if (!name || !description || !RANKS.has(rank)) continue;
    rows.push({
      id: String(row.id ?? `rumour-${rows.length + 1}`),
      name,
      description,
      rank,
    });
  }
  return rows.length ? rows : DEFAULT_RUMOURS.map((entry) => ({ ...entry }));
}
