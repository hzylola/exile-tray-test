import { GameId } from "../types.js";
import { categoriesFor, overviewPath } from "./categories.js";
import { parseOverview } from "./parse.js";
import { GamePriceBook, PriceSnapshot } from "./types.js";

interface CacheEntryLike {
  body?: unknown;
}

interface CacheFileLike {
  entries?: Record<string, CacheEntryLike>;
}

/** Rebuild saved lines from cached poe.ninja responses so older snapshots gain weekly change. */
export function reparseSnapshotFromCache(snapshot: PriceSnapshot, cache: CacheFileLike, baseUrl: string): PriceSnapshot {
  return {
    poe1: reparseBook(snapshot.poe1, cache, baseUrl),
    poe2: reparseBook(snapshot.poe2, cache, baseUrl),
    fetchedAt: snapshot.fetchedAt,
  };
}

export function snapshotNeedsChangeData(snapshot: PriceSnapshot | null): boolean {
  if (!snapshot) return false;
  return (["poe1", "poe2"] as GameId[]).some((game) => snapshot[game].lines.some((line) => line.changePercent === undefined));
}

function reparseBook(book: GamePriceBook, cache: CacheFileLike, baseUrl: string): GamePriceBook {
  if (!book.league || !book.lines.length) return book;
  const entries = cache.entries ?? {};
  const lines = [];
  let parsedAny = false;
  for (const spec of categoriesFor(book.game)) {
    const url = joinUrl(baseUrl, overviewPath(spec, book.league.id));
    const body = entries[url]?.body;
    if (!body) continue;
    try {
      lines.push(...parseOverview(book.game, spec, body, baseUrl));
      parsedAny = true;
    } catch {
      // Keep the saved book if one cached category cannot be read.
      return book;
    }
  }
  if (!parsedAny || !lines.length) return book;
  return { ...book, lines };
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}
