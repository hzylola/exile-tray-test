import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { currentLeague, parseLeagues, parseOverview } from "../src/core/prices/parse.js";
import { reparseSnapshotFromCache, snapshotNeedsChangeData } from "../src/core/prices/reparse.js";
import { normalizeSnapshot } from "../src/core/prices/snapshot.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function load(name: string): unknown {
  return JSON.parse(readFileSync(join(fixtures, name), "utf8"));
}

describe("price parsing", () => {
  it("uses the first poe.ninja league as the current league", () => {
    const leagues = parseLeagues([
      { id: "Covens", name: "Covens" },
      { id: "Standard", name: "Standard" },
    ]);
    expect(currentLeague(leagues).id).toBe("Covens");
  });

  it("keeps gem level, quality, and corruption as separate prices", () => {
    const lines = parseOverview(
      "poe1",
      { game: "poe1", kind: "stash-item", type: "SkillGem", label: "Skill Gems" },
      load("poe1-gems.json"),
      "https://poe.ninja",
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].key).not.toBe(lines[1].key);
    expect(lines[0].variant).toMatchObject({ gemLevel: 21, gemQuality: 23, corrupted: true });
    expect(lines[1].chaosValue).toBe(474.8);
  });

  it("keeps linked and unlinked uniques apart", () => {
    const lines = parseOverview(
      "poe1",
      { game: "poe1", kind: "stash-item", type: "UniqueWeapon", label: "Unique Weapons" },
      load("poe1-uniques.json"),
      "https://poe.ninja",
    );
    expect(lines.map((line) => line.variant.links)).toEqual([6, null]);
    expect(lines[0].chaosValue).not.toBe(lines[1].chaosValue);
  });

  it("keeps PoE 2 uniques with different base types apart", () => {
    const lines = parseOverview(
      "poe2",
      { game: "poe2", kind: "stash-item", type: "UniqueWeapons", label: "Unique Weapons" },
      load("poe2-uniques.json"),
      "https://poe.ninja",
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].variant.baseType).toBe("Runic Fork");
    expect(lines[1].variant.baseType).toBe("Runemastered Runic Fork");
    expect(lines[0].divineValue).toBe(345);
    expect(lines[0].chaosValue).toBeCloseTo(345 * 28.28);
  });

  it("reads exchange omens and turns a relative icon into a poe.ninja URL", () => {
    const lines = parseOverview(
      "poe1",
      { game: "poe1", kind: "exchange", type: "Omen", label: "Omens" },
      load("exchange-omens.json"),
      "https://poe.ninja",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].name).toBe("Omen of Adrenaline");
    expect(lines[0].chaosValue).toBe(0.2222);
    expect(lines[0].iconUrl).toBe("https://web.poecdn.com/gen/image/omen.png");
  });

  it("reads weekly change from exchange and stash sparklines", () => {
    const exchange = parseOverview(
      "poe2",
      { game: "poe2", kind: "exchange", type: "Currency", label: "Currency" },
      { core: { primary: "chaos", rates: { divine: 0.04 } }, items: [{ id: "chaos", name: "Chaos Orb" }], lines: [{ id: "chaos", primaryValue: 1, sparkline: { totalChange: 12.5 } }] },
      "https://poe.ninja",
    );
    expect(exchange[0].changePercent).toBe(12.5);
    const stash = parseOverview(
      "poe1",
      { game: "poe1", kind: "stash-item", type: "UniqueWeapon", label: "Unique Weapons" },
      { lines: [{ name: "Starforge", chaosValue: 100, divineValue: 1, sparkLine: { totalChange: -22 } }] },
      "https://poe.ninja",
    );
    expect(stash[0].changePercent).toBe(-22);
  });

  it("loads an older snapshot and reparses weekly change from the cached response", () => {
    const older = normalizeSnapshot({
      poe1: { game: "poe1", league: { id: "Covens", name: "Covens" }, leagues: [], lines: [{ key: "old", name: "Chaos Orb" }], updatedAt: "2026-12-27T00:00:00.000Z", source: "https://poe.ninja", errors: [] },
      poe2: { game: "poe2", league: null, leagues: [], lines: [], updatedAt: null, source: "https://poe.ninja", errors: [] },
      fetchedAt: "2026-12-27T00:00:00.000Z",
    }, "https://poe.ninja");
    expect(older?.poe1.lines[0].name).toBe("Chaos Orb");
    expect(snapshotNeedsChangeData(older)).toBe(true);
    const url = "https://poe.ninja/poe1/api/economy/exchange/current/overview?league=Covens&type=Currency";
    const reparsed = reparseSnapshotFromCache(older!, {
      entries: {
        [url]: { body: { core: { primary: "chaos", rates: { divine: 0.01 } }, items: [{ id: "chaos", name: "Chaos Orb" }], lines: [{ id: "chaos", primaryValue: 1, sparkline: { totalChange: -4 } }] } },
      },
    }, "https://poe.ninja");
    expect(reparsed.poe1.lines[0].changePercent).toBe(-4);
  });
});
