import { join } from "node:path";
import { DiskCache } from "../core/prices/cache.js";
import { NinjaClient, FetchLike } from "../core/prices/client.js";
import { PriceService } from "../core/prices/service.js";
import { GameId } from "../core/types.js";

interface WorkerConfig {
  cacheDir: string;
  baseUrl: string;
  userAgent: string;
}

let service: PriceService | null = null;

const fetchImpl: FetchLike = async (url, init) => {
  const response = await fetch(url, { headers: init.headers });
  return {
    status: response.status,
    headers: {
      get(name: string) {
        return response.headers.get(name);
      },
    },
    json: () => response.json(),
  };
};

function send(message: unknown): void {
  if (process.send) process.send(message);
}

process.on("message", async (message: {
  type?: string;
  config?: WorkerConfig;
  games?: GameId[];
  force?: boolean;
  leagues?: Partial<Record<GameId, string>>;
}) => {
  try {
    if (message.type === "configure" && message.config) {
      const cache = new DiskCache(join(message.config.cacheDir, "ninja-cache.json"));
      const client = new NinjaClient({
        baseUrl: message.config.baseUrl,
        userAgent: message.config.userAgent,
        fetchImpl,
        cache,
      });
      service = new PriceService(client, message.config.baseUrl);
      send({ type: "ready" });
      return;
    }
    if (message.type === "refresh") {
      if (!service) throw new Error("Price worker is not configured.");
      const games = message.games?.length ? message.games : (["poe1", "poe2"] as GameId[]);
      const snapshot = await service.refresh({
        games,
        force: Boolean(message.force),
        leagues: message.leagues,
      });
      send({ type: "prices", snapshot });
    }
  } catch (error) {
    send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
});

send({ type: "hello" });
