import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { renderRitualPreview } from "../core/recognition/altars/preview.js";
import { scanRitualImage } from "../core/recognition/altars/scan.js";
import { PriceLine } from "../core/prices/types.js";

async function main(): Promise<void> {
  const imagePath = resolve(process.argv[2] ?? "");
  const pricePath = resolve(process.argv[3] ?? "");
  const iconDir = resolve(process.argv[4] ?? "");
  const outDir = resolve(process.argv[5] ?? "artifacts");
  if (!process.argv[2] || !process.argv[3] || !process.argv[4]) {
    console.error("Usage: ritualPreview <image> <prices.json> <iconDir> [outDir]");
    process.exitCode = 2;
    return;
  }
  const prices = withConvertedValues((JSON.parse(await readFile(pricePath, "utf8")) as { lines: Array<PriceLine & { rates?: { exalted?: number; chaos?: number } }> }).lines);
  const bytes = await readFile(imagePath);
  const scan = await scanRitualImage(bytes, {
    prices,
    iconDir,
    displayCurrency: "ecd",
    ocr: null,
  });
  await mkdir(outDir, { recursive: true });
  const out = join(outDir, `${basename(imagePath).replace(/\.[^.]+$/, "")}-preview.png`);
  await writeFile(out, await renderRitualPreview(bytes, scan, join(outDir, `${basename(imagePath).replace(/\.[^.]+$/, "")}-overlay`)));
  console.log(JSON.stringify({
    out,
    elapsedMs: scan.elapsedMs,
    found: scan.found,
    status: scan.status,
    grid: scan.grid,
    iconCount: scan.iconCount,
    items: scan.items,
    badges: scan.badges.map((badge) => ({
      name: badge.name,
      priceText: badge.priceText,
      low: badge.low,
      high: badge.high,
      trend: badge.trend,
      anchor: badge.anchor,
    })),
  }, null, 2));
}

function withConvertedValues(lines: Array<PriceLine & { rates?: { exalted?: number; chaos?: number } }>): PriceLine[] {
  return lines.map((line) => {
    const divine = line.divineValue ?? (line.primaryCurrency === "divine" ? line.primaryValue : null);
    const exaltedRate = line.rates?.exalted ?? null;
    const chaosRate = line.rates?.chaos ?? null;
    return {
      ...line,
      divineValue: divine,
      exaltedValue: line.exaltedValue ?? (divine != null && exaltedRate != null ? divine * exaltedRate : null),
      chaosValue: line.chaosValue ?? (divine != null && chaosRate != null ? divine * chaosRate : null),
    };
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
