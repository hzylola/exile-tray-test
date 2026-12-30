import { GameId } from "../types.js";

export type OverviewKind = "exchange" | "stash-item" | "stash-currency";

export interface CategorySpec {
  game: GameId;
  kind: OverviewKind;
  type: string;
  label: string;
}

export const POE1_EXCHANGE: Array<[string, string]> = [
  ["Currency", "Currency"],
  ["Fragment", "Fragments"],
  ["Runegraft", "Runegrafts"],
  ["AllflameEmber", "Allflame Embers"],
  ["Tattoo", "Tattoos"],
  ["Omen", "Omens"],
  ["DjinnCoin", "Djinn Coins"],
  ["Ducat", "Ducats"],
  ["EnshroudingCrystal", "Enshrouding Crystals"],
  ["DivinationCard", "Divination Cards"],
  ["Artifact", "Artifacts"],
  ["Oil", "Oils"],
  ["DeliriumOrb", "Delirium Orbs"],
  ["Scarab", "Scarabs"],
  ["Astrolabe", "Astrolabes"],
  ["Thread", "Threads"],
  ["Fossil", "Fossils"],
  ["Resonator", "Resonators"],
  ["Essence", "Essences"],
];

export const POE1_STASH_ITEMS: Array<[string, string]> = [
  ["Wombgift", "Wombgifts"],
  ["Corpse", "Corpses"],
  ["Incubator", "Incubators"],
  ["UniqueWeapon", "Unique Weapons"],
  ["UniqueArmour", "Unique Armours"],
  ["UniqueAccessory", "Unique Accessories"],
  ["UniqueFlask", "Unique Flasks"],
  ["UniqueJewel", "Unique Jewels"],
  ["ForbiddenJewel", "Forbidden Jewels"],
  ["ShrineBelt", "Shrine Belts"],
  ["UniqueRelic", "Unique Relics"],
  ["SkillGem", "Skill Gems"],
  ["ImbuedGem", "Imbued Gems"],
  ["ClusterJewel", "Cluster Jewels"],
  ["Map", "Maps"],
  ["BlightedMap", "Blighted Maps"],
  ["BlightRavagedMap", "Blight-ravaged Maps"],
  ["UniqueMap", "Unique Maps"],
  ["ValdoMap", "Valdo Maps"],
  ["Invitation", "Invitations"],
  ["Memory", "Memories"],
  ["IncursionTemple", "Temples"],
  ["BaseType", "Base Types"],
  ["Flask", "Flasks"],
  ["Beast", "Beasts"],
  ["Vial", "Vials"],
];

export const POE2_EXCHANGE: Array<[string, string]> = [
  ["Currency", "Currency"],
  ["Fragments", "Fragments"],
  ["Abyss", "Abyssal Bones"],
  ["UncutGems", "Uncut Gems"],
  ["LineageSupportGems", "Lineage Gems"],
  ["Essences", "Essences"],
  ["SoulCores", "Soul Cores"],
  ["Idols", "Idols"],
  ["Runes", "Runes"],
  ["Ritual", "Omens"],
  ["Expedition", "Expedition"],
  ["Delirium", "Liquid Emotions"],
  ["Breach", "Catalysts"],
  ["Verisium", "Verisium"],
];

export const POE2_STASH_ITEMS: Array<[string, string]> = [
  ["UniqueWeapons", "Unique Weapons"],
  ["UniqueArmours", "Unique Armours"],
  ["UniqueAccessories", "Unique Accessories"],
  ["UniqueFlasks", "Unique Flasks"],
  ["UniqueCharms", "Unique Charms"],
  ["UniqueJewels", "Unique Jewels"],
  ["UniqueSanctumRelics", "Unique Relics"],
  ["UniqueTablets", "Unique Tablets"],
  ["PrecursorTablets", "Precursor Tablets"],
];

function specs(game: GameId, kind: OverviewKind, rows: Array<[string, string]>): CategorySpec[] {
  return rows.map(([type, label]) => ({ game, kind, type, label }));
}

export function categoriesFor(game: GameId): CategorySpec[] {
  if (game === "poe1") {
    return [...specs("poe1", "exchange", POE1_EXCHANGE), ...specs("poe1", "stash-item", POE1_STASH_ITEMS)];
  }
  return [...specs("poe2", "exchange", POE2_EXCHANGE), ...specs("poe2", "stash-item", POE2_STASH_ITEMS)];
}

export function overviewPath(spec: CategorySpec, league: string): string {
  const prefix = spec.game === "poe1" ? "/poe1" : "/poe2";
  const leagueQ = encodeURIComponent(league);
  const typeQ = encodeURIComponent(spec.type);
  if (spec.kind === "exchange") {
    return `${prefix}/api/economy/exchange/current/overview?league=${leagueQ}&type=${typeQ}`;
  }
  if (spec.kind === "stash-currency") {
    return `${prefix}/api/economy/stash/current/currency/overview?league=${leagueQ}&type=${typeQ}`;
  }
  return `${prefix}/api/economy/stash/current/item/overview?league=${leagueQ}&type=${typeQ}`;
}

export function leaguesPath(game: GameId): string {
  return game === "poe1" ? "/poe1/api/economy/leagues" : "/poe2/api/economy/leagues";
}
