import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCache } from "../src/core/prices/cache.js";
import { FetchLike, NinjaClient } from "../src/core/prices/client.js";
import { PriceService } from "../src/core/prices/service.js";

describe("price service isolation", () => {
  it("keeps successful categories when one overview fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-svc-"));
    const fetchImpl: FetchLike = async (url) => {
      if (url.endsWith("/leagues")) {
        return {
          status: 200,
          headers: { get: () => null },
          json: async () => [{ id: "Covens", name: "Covens" }],
        };
      }
      if (url.includes("type=Omen")) {
        return {
          status: 500,
          headers: { get: () => null },
          json: async () => ({}),
        };
      }
      if (url.includes("type=Currency") && url.includes("/exchange/")) {
        return {
          status: 200,
          headers: { get: () => null },
          json: async () => ({
            core: { primary: "chaos", rates: { divine: 0.01 } },
            items: [{ id: "chaos", name: "Chaos Orb", image: "https://web.poecdn.com/chaos.png" }],
            lines: [{ id: "chaos", primaryValue: 1 }],
          }),
        };
      }
      return {
        status: 404,
        headers: { get: () => null },
        json: async () => ({}),
      };
    };
    const client = new NinjaClient({
      baseUrl: "https://poe.ninja",
      userAgent: "ExileTray/test",
      fetchImpl,
      cache: new DiskCache(join(dir, "cache.json")),
      minGapMs: 0,
    });
    const service = new PriceService(client, "https://poe.ninja");
    const book = await service.refreshGame("poe1", true);
    expect(book.league?.id).toBe("Covens");
    expect(book.lines.some((line) => line.name === "Chaos Orb")).toBe(true);
    expect(book.errors.some((error) => error.startsWith("Omens:"))).toBe(true);
    expect(book.leagues.map((league) => league.id)).toEqual(["Covens"]);
  });

  it("uses the league chosen in Options when that league is in the poe.ninja list", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-league-"));
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      seen.push(url);
      if (url.endsWith("/leagues")) {
        return {
          status: 200,
          headers: { get: () => null },
          json: async () => [
            { id: "Challenge", name: "Challenge" },
            { id: "Standard", name: "Standard" },
          ],
        };
      }
      return {
        status: 404,
        headers: { get: () => null },
        json: async () => ({}),
      };
    };
    const client = new NinjaClient({
      baseUrl: "https://poe.ninja",
      userAgent: "ExileTray/test",
      fetchImpl,
      cache: new DiskCache(join(dir, "cache.json")),
      minGapMs: 0,
    });
    const service = new PriceService(client, "https://poe.ninja");
    const book = await service.refreshGame("poe1", true, "Standard");
    expect(book.league?.id).toBe("Standard");
    expect(seen.some((url) => url.includes("Standard"))).toBe(true);
    expect(seen.some((url) => url.includes("Challenge") && !url.endsWith("/leagues"))).toBe(false);
  });
});
