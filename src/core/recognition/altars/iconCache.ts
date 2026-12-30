import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PriceLine } from "../../prices/types.js";
import { decodeImage, encodePng } from "../image.js";

/**
 * Download poe.ninja icons into a local cache during a price refresh.
 * A Ritual scan reads this cache and does not download artwork.
 */
export async function cacheRitualIcons(
  iconDir: string,
  lines: PriceLine[],
  userAgent: string,
): Promise<{ saved: number; failed: number }> {
  mkdirSync(iconDir, { recursive: true });
  const urls = [...new Set(lines.map((line) => line.iconUrl).filter((url): url is string => Boolean(url)))];
  let saved = 0;
  let failed = 0;
  let cursor = 0;
  const workers = Array.from({ length: 6 }, async () => {
    while (cursor < urls.length) {
      const url = urls[cursor];
      cursor += 1;
      const file = join(iconDir, `${iconFileName(url)}.png`);
      if (existsSync(file)) continue;
      try {
        const response = await fetch(url, { headers: { "User-Agent": userAgent } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        const image = decodeImage(bytes);
        writeFileSync(file, encodePng(image));
        saved += 1;
      } catch {
        failed += 1;
      }
    }
  });
  await Promise.all(workers);
  return { saved, failed };
}

function iconFileName(url: string): string {
  return createHash("sha1").update(url).digest("hex");
}
