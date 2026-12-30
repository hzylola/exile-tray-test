import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { renderScanPreview } from "../core/recognition/preview.js";
import { scanRuneshapeImage } from "../core/recognition/scan.js";
import { PriceLine } from "../core/prices/types.js";

async function main(): Promise<void> {
  const imagePath = resolve(process.argv[2] ?? "");
  const pricePath = resolve(process.argv[3] ?? "");
  const outDir = resolve(process.argv[4] ?? "artifacts");
  if (!process.argv[2] || !process.argv[3]) {
    console.error("Usage: preview <image> <prices.json> [outDir]");
    process.exitCode = 2;
    return;
  }
  const prices = (JSON.parse(await readFile(pricePath, "utf8")) as { lines: PriceLine[] }).lines;
  const bytes = await readFile(imagePath);
  const scan = await scanRuneshapeImage(bytes, { prices });
  await mkdir(outDir, { recursive: true });
  const out = join(outDir, `${basename(imagePath).replace(/\.[^.]+$/, "")}-preview.png`);
  await writeFile(out, renderScanPreview(bytes, scan));
  console.log(JSON.stringify({ out, elapsedMs: scan.elapsedMs, found: scan.found, badges: scan.badges, rows: scan.rows.map((row) => row.cleaned) }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
