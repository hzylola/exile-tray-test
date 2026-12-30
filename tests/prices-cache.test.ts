import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCache } from "../src/core/prices/cache.js";
import { FetchLike, NinjaClient } from "../src/core/prices/client.js";

function headers(map: Record<string, string>) {
  return {
    get(name: string) {
      return map[name.toLowerCase()] ?? null;
    },
  };
}

describe("price caching", () => {
  it("stores a response on disk and serves a fresh copy without another request", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-"));
    const cache = new DiskCache(join(dir, "ninja-cache.json"));
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return {
        status: 200,
        headers: headers({ etag: 'W/"abc"', "cache-control": "public, max-age=600" }),
        json: async () => [{ id: "Covens", name: "Covens" }],
      };
    };
    const client = new NinjaClient({
      baseUrl: "https://poe.ninja",
      userAgent: "ExileTray/test",
      fetchImpl,
      cache,
      minGapMs: 0,
      now: () => new Date("2026-12-22T12:00:00Z"),
    });

    const first = await client.getJson("/poe1/api/economy/leagues");
    const second = await client.getJson("/poe1/api/economy/leagues");
    expect(calls).toBe(1);
    expect(first.fromCache).toBe(false);
    expect(second.fromCache).toBe(true);
    const saved = JSON.parse(await readFile(join(dir, "ninja-cache.json"), "utf8"));
    expect(saved.entries["https://poe.ninja/poe1/api/economy/leagues"].etag).toBe('W/"abc"');
  });

  it("sends the saved ETag and keeps the cached body on HTTP 304", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-"));
    const cache = new DiskCache(join(dir, "ninja-cache.json"));
    const seen: string[] = [];
    let calls = 0;
    const fetchImpl: FetchLike = async (_url, init) => {
      calls += 1;
      seen.push(init.headers["If-None-Match"] ?? "");
      if (calls === 1) {
        return {
          status: 200,
          headers: headers({ etag: 'W/"abc"', "cache-control": "max-age=1" }),
          json: async () => ({ ok: true }),
        };
      }
      return {
        status: 304,
        headers: headers({ etag: 'W/"abc"', "cache-control": "max-age=600" }),
        json: async () => {
          throw new Error("304 has no body");
        },
      };
    };

    let now = new Date("2026-12-22T12:00:00Z");
    const client = new NinjaClient({
      baseUrl: "https://poe.ninja",
      userAgent: "ExileTray/test (contact: test)",
      fetchImpl,
      cache,
      minGapMs: 0,
      now: () => now,
    });

    await client.getJson("/poe1/api/economy/leagues");
    now = new Date("2026-12-22T12:02:00Z");
    const again = await client.getJson("/poe1/api/economy/leagues");
    expect(seen[1]).toBe('W/"abc"');
    expect(again.notModified).toBe(true);
    expect(again.body).toEqual({ ok: true });
  });

  it("sends the identifying User-Agent", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-"));
    let agent = "";
    const client = new NinjaClient({
      baseUrl: "https://poe.ninja",
      userAgent: "ExileTray/0.1.0 (personal desktop price cache; contact: local-user)",
      fetchImpl: async (_url, init) => {
        agent = init.headers["User-Agent"];
        return {
          status: 200,
          headers: headers({}),
          json: async () => [],
        };
      },
      cache: new DiskCache(join(dir, "cache.json")),
      minGapMs: 0,
    });
    await client.getJson("/poe2/api/economy/leagues");
    expect(agent).toContain("ExileTray/0.1.0");
    expect(agent).toContain("contact:");
  });
});
