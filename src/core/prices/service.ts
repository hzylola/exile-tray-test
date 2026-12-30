import { GameId } from "../types.js";
import { categoriesFor, leaguesPath, overviewPath } from "./categories.js";
import { NinjaClient } from "./client.js";
import { currentLeague, parseLeagues, parseOverview } from "./parse.js";
import { emptyBook } from "./snapshot.js";
import { GamePriceBook, PriceSnapshot } from "./types.js";

export interface RefreshOptions {
  games: GameId[];
  force?: boolean;
  leagues?: Partial<Record<GameId, string>>;
}

export class PriceService {
  constructor(
    private readonly client: NinjaClient,
    private readonly baseUrl: string,
  ) {}

  async refresh(options: RefreshOptions): Promise<PriceSnapshot> {
    const snapshot: PriceSnapshot = {
      poe1: emptyBook("poe1", this.baseUrl),
      poe2: emptyBook("poe2", this.baseUrl),
      fetchedAt: new Date().toISOString(),
    };

    for (const game of options.games) {
      snapshot[game] = await this.refreshGame(game, Boolean(options.force), options.leagues?.[game]);
    }
    return snapshot;
  }

  async refreshGame(game: GameId, force: boolean, leagueId?: string): Promise<GamePriceBook> {
    const book = emptyBook(game, this.baseUrl);
    try {
      const leagues = parseLeagues((await this.client.getJson(leaguesPath(game), { force })).body);
      book.leagues = leagues;
      book.league = pickLeague(leagues, leagueId);
    } catch (error) {
      book.errors.push(messageOf(error));
      return book;
    }
    if (!book.league) {
      book.errors.push("No league was available.");
      return book;
    }

    let newest: string | null = null;
    for (const spec of categoriesFor(game)) {
      try {
        const result = await this.client.getJson(overviewPath(spec, book.league.id), { force });
        const lines = parseOverview(game, spec, result.body, this.baseUrl);
        book.lines.push(...lines);
        if (!newest || result.fetchedAt > newest) newest = result.fetchedAt;
      } catch (error) {
        book.errors.push(`${spec.label}: ${messageOf(error)}`);
      }
    }
    book.updatedAt = newest;
    return book;
  }
}

function pickLeague(leagues: ReturnType<typeof parseLeagues>, leagueId?: string) {
  const wanted = leagueId?.trim();
  if (wanted) {
    const match = leagues.find((league) => league.id === wanted || league.name === wanted);
    if (match) return match;
  }
  return currentLeague(leagues);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
