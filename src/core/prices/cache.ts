import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface CacheEntry {
  url: string;
  etag: string | null;
  fetchedAt: string;
  expiresAt: string;
  body: unknown;
}

export interface CacheFile {
  version: 1;
  entries: Record<string, CacheEntry>;
}

export class DiskCache {
  constructor(private readonly filePath: string) {}

  async load(): Promise<CacheFile> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as CacheFile;
      if (parsed?.version !== 1 || !parsed.entries || typeof parsed.entries !== "object") {
        return emptyCache();
      }
      return parsed;
    } catch {
      return emptyCache();
    }
  }

  async save(cache: CacheFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, JSON.stringify(cache), "utf8");
    await rename(tmp, this.filePath);
  }

  pathFor(name: string): string {
    return join(dirname(this.filePath), name);
  }
}

export function emptyCache(): CacheFile {
  return { version: 1, entries: {} };
}

export function isFresh(entry: CacheEntry | undefined, now: Date): boolean {
  if (!entry) return false;
  return Date.parse(entry.expiresAt) > now.getTime();
}

export function expiryFromHeaders(headers: HeaderReader, now: Date, fallbackMs: number): Date {
  const cacheControl = headers.get("cache-control") ?? "";
  const maxAge = /max-age=(\d+)/i.exec(cacheControl);
  const seconds = maxAge ? Number(maxAge[1]) : NaN;
  const ms = Number.isFinite(seconds) ? Math.max(seconds, 60) * 1000 : fallbackMs;
  return new Date(now.getTime() + ms);
}

export interface HeaderReader {
  get(name: string): string | null;
}
