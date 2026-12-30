import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PriceLine } from "../../prices/types.js";
import { decodeImage, Raster } from "../image.js";
import { slotFromAspect, slotFromIconUrl } from "./slot.js";

export interface CachedIcon {
  url: string;
  file: string;
  image: Raster;
  slotWidth: number;
  slotHeight: number;
  lines: PriceLine[];
}

export interface IconCacheIndex {
  icons: Record<string, string>;
}

interface MemoryCache {
  key: string;
  icons: CachedIcon[];
}

let memory: MemoryCache | null = null;

export function iconCacheKey(url: string): string {
  return createHash("sha1").update(url).digest("hex");
}

export function loadIconCache(iconDir: string, lines: PriceLine[]): CachedIcon[] {
  const key = cacheStamp(iconDir, lines);
  if (memory && memory.key === key) return memory.icons;
  const indexPath = join(iconDir, "index.json");
  let index: IconCacheIndex = { icons: {} };
  if (existsSync(indexPath)) {
    try {
      index = JSON.parse(readFileSync(indexPath, "utf8")) as IconCacheIndex;
    } catch {
      index = { icons: {} };
    }
  }
  const grouped = new Map<string, PriceLine[]>();
  for (const line of lines) {
    if (!line.iconUrl) continue;
    const list = grouped.get(line.iconUrl) ?? [];
    list.push(line);
    grouped.set(line.iconUrl, list);
  }
  const icons: CachedIcon[] = [];
  for (const [url, group] of grouped) {
    const file = index.icons[url] ?? `${iconCacheKey(url)}.png`;
    const path = join(iconDir, file);
    if (!existsSync(path)) continue;
    try {
      const image = decodeImage(readFileSync(path));
      const slot = slotFromIconUrl(url) ?? slotFromAspect(image.width, image.height);
      icons.push({
        url,
        file,
        image,
        slotWidth: slot.width,
        slotHeight: slot.height,
        lines: group,
      });
    } catch {
      // A damaged cache entry is skipped. The next price refresh can replace it.
    }
  }
  memory = { key, icons };
  return icons;
}

export function iconCacheReady(iconDir: string, lines: PriceLine[]): boolean {
  return loadIconCache(iconDir, lines).length > 0;
}

function cacheStamp(iconDir: string, lines: PriceLine[]): string {
  let mtime = 0;
  try {
    mtime = statSync(iconDir).mtimeMs;
  } catch {
    mtime = 0;
  }
  return `${iconDir}|${mtime}|${lines.length}|${lines[0]?.key ?? ""}|${lines[lines.length - 1]?.key ?? ""}`;
}
