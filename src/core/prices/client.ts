import { CacheEntry, CacheFile, DiskCache, expiryFromHeaders, isFresh } from "./cache.js";

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<HttpResponse>;

export interface ClientOptions {
  baseUrl: string;
  userAgent: string;
  fetchImpl: FetchLike;
  cache: DiskCache;
  now?: () => Date;
  minGapMs?: number;
  fallbackTtlMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface FetchResult {
  body: unknown;
  fromCache: boolean;
  notModified: boolean;
  fetchedAt: string;
}

export class NinjaClient {
  private cacheFile: CacheFile | null = null;
  private lastRequestAt = 0;

  constructor(private readonly options: ClientOptions) {}

  async getJson(path: string, opts?: { force?: boolean }): Promise<FetchResult> {
    const url = joinUrl(this.options.baseUrl, path);
    const now = this.options.now?.() ?? new Date();
    const cache = await this.ensureCache();
    const existing = cache.entries[url];

    if (!opts?.force && isFresh(existing, now)) {
      return {
        body: existing.body,
        fromCache: true,
        notModified: false,
        fetchedAt: existing.fetchedAt,
      };
    }

    await this.pace();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.options.userAgent,
    };
    if (existing?.etag) headers["If-None-Match"] = existing.etag;

    const response = await this.options.fetchImpl(url, { headers });
    const fetchedAt = (this.options.now?.() ?? new Date()).toISOString();

    if (response.status === 304 && existing) {
      const refreshed: CacheEntry = {
        ...existing,
        fetchedAt,
        expiresAt: expiryFromHeaders(response.headers, new Date(fetchedAt), this.ttl()).toISOString(),
      };
      cache.entries[url] = refreshed;
      await this.options.cache.save(cache);
      return { body: existing.body, fromCache: true, notModified: true, fetchedAt };
    }

    if (response.status === 404) {
      throw new Error(`poe.ninja has no data for ${path}`);
    }
    if (response.status === 429) {
      throw new Error("poe.ninja asked this app to slow down.");
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`poe.ninja returned HTTP ${response.status} for ${path}`);
    }

    const body = await response.json();
    const entry: CacheEntry = {
      url,
      etag: response.headers.get("etag"),
      fetchedAt,
      expiresAt: expiryFromHeaders(response.headers, new Date(fetchedAt), this.ttl()).toISOString(),
      body,
    };
    cache.entries[url] = entry;
    await this.options.cache.save(cache);
    return { body, fromCache: false, notModified: false, fetchedAt };
  }

  private ttl(): number {
    return this.options.fallbackTtlMs ?? 15 * 60 * 1000;
  }

  private async ensureCache(): Promise<CacheFile> {
    if (!this.cacheFile) this.cacheFile = await this.options.cache.load();
    return this.cacheFile;
  }

  private async pace(): Promise<void> {
    const gap = this.options.minGapMs ?? 250;
    const wait = this.lastRequestAt + gap - Date.now();
    if (wait > 0) {
      const sleep = this.options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
      await sleep(wait);
    }
    this.lastRequestAt = Date.now();
  }
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}
