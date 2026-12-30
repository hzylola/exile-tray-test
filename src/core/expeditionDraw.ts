import { rewardLabel } from "./recognition/parseReward.js";
import { NO_DATA_LABEL, NOT_TRADEABLE_LABEL } from "./recognition/scan.js";

export interface ExpeditionDrawRow {
  raw?: string;
  cleaned?: string;
  name?: string;
  matchedName?: string | null;
  priceText?: string | null;
  tradeable?: boolean;
}

export interface ExpeditionDrawBadge {
  priceText?: string;
  label?: string | null;
  low?: unknown;
  high?: unknown;
}

/** Automatic Expedition badges are drawn only when a row is a known reward. */
export function expeditionWorthDrawing(rows: ExpeditionDrawRow[], badges: ExpeditionDrawBadge[] = []): boolean {
  if (badges.some((badge) => knownBadge(badge))) return true;
  return rows.some((row) => knownRow(row));
}

function knownBadge(badge: ExpeditionDrawBadge): boolean {
  if (badge.low && badge.high) return true;
  if (badge.label === "not-tradeable" || badge.priceText === NOT_TRADEABLE_LABEL) return true;
  if (badge.label === "no-data") return true;
  const price = badge.priceText ?? "";
  return Boolean(price) && price !== NO_DATA_LABEL && price !== "?" && price !== "…";
}

function knownRow(row: ExpeditionDrawRow): boolean {
  const text = `${row.raw ?? ""} ${row.cleaned ?? ""} ${row.name ?? ""}`;
  if (rewardLabel(text)) return true;
  if (row.tradeable === false && /verisium/i.test(text)) return true;
  if (row.matchedName) return true;
  const price = row.priceText ?? "";
  return Boolean(price) && price !== NO_DATA_LABEL && price !== "?";
}
