import { GameId } from "../types.js";
import { GamePriceBook, PriceSnapshot } from "./types.js";

export function emptyBook(game: GameId, source: string): GamePriceBook {
  return {
    game,
    league: null,
    leagues: [],
    lines: [],
    updatedAt: null,
    source,
    errors: [],
  };
}

export function emptySnapshot(source: string): PriceSnapshot {
  return {
    poe1: emptyBook("poe1", source),
    poe2: emptyBook("poe2", source),
    fetchedAt: null,
  };
}

export function normalizeBook(game: GameId, book: Partial<GamePriceBook> | null | undefined, source: string): GamePriceBook {
  const base = emptyBook(game, source);
  if (!book) return base;
  return {
    game,
    league: book.league ?? null,
    leagues: Array.isArray(book.leagues) ? book.leagues : [],
    lines: Array.isArray(book.lines) ? book.lines : [],
    updatedAt: book.updatedAt ?? null,
    source: book.source || source,
    errors: Array.isArray(book.errors) ? book.errors : [],
  };
}

export function normalizeSnapshot(input: unknown, source: string): PriceSnapshot | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Partial<PriceSnapshot>;
  if (!row.poe1 && !row.poe2) return null;
  return {
    poe1: normalizeBook("poe1", row.poe1, source),
    poe2: normalizeBook("poe2", row.poe2, source),
    fetchedAt: row.fetchedAt ?? null,
  };
}

/** Keep the previous book when a refresh fails before any prices arrive. */
export function keepCachedBook(previous: GamePriceBook | undefined, incoming: GamePriceBook): GamePriceBook {
  if (!previous) return incoming;
  const incomingHasPrices = incoming.lines.length > 0 || Boolean(incoming.league);
  if (incomingHasPrices) {
    return {
      ...incoming,
      leagues: incoming.leagues.length ? incoming.leagues : previous.leagues,
    };
  }
  if (previous.lines.length || previous.league) {
    return {
      ...previous,
      leagues: incoming.leagues.length ? incoming.leagues : previous.leagues,
      errors: incoming.errors.length ? incoming.errors : previous.errors,
    };
  }
  return incoming;
}

export function mergePriceSnapshot(previous: PriceSnapshot | null, incoming: PriceSnapshot): PriceSnapshot {
  if (!previous) {
    return {
      poe1: normalizeBook("poe1", incoming.poe1, incoming.poe1.source),
      poe2: normalizeBook("poe2", incoming.poe2, incoming.poe2.source),
      fetchedAt: incoming.fetchedAt,
    };
  }
  return {
    poe1: keepCachedBook(previous.poe1, normalizeBook("poe1", incoming.poe1, incoming.poe1.source)),
    poe2: keepCachedBook(previous.poe2, normalizeBook("poe2", incoming.poe2, incoming.poe2.source)),
    fetchedAt: incoming.fetchedAt ?? previous.fetchedAt,
  };
}

export function bookUpdatedAt(snapshot: PriceSnapshot | null, game: GameId): string | null {
  return snapshot?.[game]?.updatedAt ?? null;
}
