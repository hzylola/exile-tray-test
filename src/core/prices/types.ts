import { GameId } from "../types.js";
import { OverviewKind } from "./categories.js";

export interface PriceVariant {
  variant: string | null;
  links: number | null;
  baseType: string | null;
  gemLevel: number | null;
  gemQuality: number | null;
  corrupted: boolean | null;
  mapTier: number | null;
}

export interface PriceLine {
  key: string;
  game: GameId;
  category: string;
  categoryLabel: string;
  kind: OverviewKind;
  name: string;
  variant: PriceVariant;
  chaosValue: number | null;
  divineValue: number | null;
  exaltedValue: number | null;
  primaryValue: number | null;
  primaryCurrency: string | null;
  iconUrl: string | null;
  listingCount: number | null;
  /** Weekly change from poe.ninja, in percent. Missing on older saved snapshots. */
  changePercent?: number | null;
}

export interface LeagueInfo {
  id: string;
  name: string;
}

export interface GamePriceBook {
  game: GameId;
  league: LeagueInfo | null;
  leagues: LeagueInfo[];
  lines: PriceLine[];
  updatedAt: string | null;
  source: string;
  errors: string[];
}

export interface PriceSnapshot {
  poe1: GamePriceBook;
  poe2: GamePriceBook;
  fetchedAt: string | null;
}
