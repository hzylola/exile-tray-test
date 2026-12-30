export const DEFAULT_PRICE_REFRESH_HOURS = 24;

export function sanitizeRefreshHours(value: unknown): number {
  const hours = Number(value);
  if (!Number.isFinite(hours)) return DEFAULT_PRICE_REFRESH_HOURS;
  return Math.min(168, Math.max(1, Math.round(hours)));
}

export function pricesAreStale(updatedAt: string | null | undefined, now: Date, refreshHours: number): boolean {
  if (!updatedAt) return true;
  const then = Date.parse(updatedAt);
  if (!Number.isFinite(then)) return true;
  return now.getTime() - then >= refreshHours * 60 * 60 * 1000;
}

/** A scan may refresh only when the saved download is older than the configured interval. */
export function scanNeedsPriceRefresh(updatedAt: string | null | undefined, now: Date, refreshHours: number): boolean {
  return pricesAreStale(updatedAt, now, refreshHours);
}
