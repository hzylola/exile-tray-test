import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cropRaster, decodeImage, encodePng, Raster, Rect } from "../image.js";
import { FavoursGrid } from "./grid.js";
import { RitualScanResult } from "./scan.js";

/** Crop around the Favours window, including the title and tribute button. */
export function favoursWindowRect(image: Raster, grid: FavoursGrid): Rect {
  const left = Math.max(0, Math.floor(grid.x - grid.cell * 1.35));
  const top = Math.max(0, Math.floor(grid.y - grid.cell * 2.2));
  const right = Math.min(image.width, Math.ceil(grid.x + grid.columns * grid.cell + grid.cell * 1.45));
  const bottom = Math.min(image.height, Math.ceil(grid.y + grid.rows * grid.cell + grid.cell * 1.9));
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/**
 * Draw Ritual prices with the same overlay HTML and CSS the app uses.
 * The crop is the Favours window. Debug grid lines are not drawn.
 */
export async function renderRitualPreview(bytes: Buffer, scan: RitualScanResult, workDir: string): Promise<Buffer> {
  const image = decodeImage(bytes);
  const crop = scan.grid ? favoursWindowRect(image, scan.grid) : { x: 0, y: 0, width: image.width, height: image.height };
  const shot = cropRaster(image, crop);
  mkdirSync(workDir, { recursive: true });
  const renderer = rendererDir();
  copyFileSync(join(renderer, "overlay.css"), join(workDir, "overlay.css"));
  copyFileSync(join(renderer, "overlay.js"), join(workDir, "overlay.js"));
  writeFileSync(join(workDir, "shot.png"), encodePng(shot));
  const badges = scan.badges.map((badge) => ({
    x: (badge.anchor.x - crop.x) / shot.width,
    y: (badge.anchor.y - crop.y) / shot.height,
    priceText: badge.priceText,
    tier: badge.tier,
    low: badge.low,
    high: badge.high,
    trend: badge.trend,
    sizePx: badge.sizePx,
    label: badge.label,
    placement: badge.placement,
  }));
  writeFileSync(join(workDir, "preview.html"), previewHtml(shot.width, shot.height, scan, badges));
  const out = join(workDir, "preview.png");
  rmSync(out, { force: true });
  await screenshot(join(workDir, "preview.html"), out, shot.width, shot.height, join(workDir, "chrome-profile"));
  return decodePreview(out, shot.width, shot.height);
}

function previewHtml(
  width: number,
  height: number,
  scan: RitualScanResult,
  badges: unknown[],
): string {
  const payload = JSON.stringify({
    scanning: false,
    found: scan.found,
    status: scan.status,
    badges,
    paintId: 1,
  });
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Ritual preview</title>
    <link rel="stylesheet" href="./overlay.css" />
    <style>
      html, body { width: ${width}px; height: ${height}px; background: #000; }
      #shot { position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; }
    </style>
  </head>
  <body>
    <img id="shot" src="./shot.png" alt="" />
    <div id="layer"></div>
    <script>
      window.exileOverlay = {
        onUpdate(handler) { window.__paint = handler; },
        painted() {},
      };
    </script>
    <script src="./overlay.js"></script>
    <script>window.__paint(${payload});</script>
  </body>
</html>
`;
}

function rendererDir(): string {
  return join(__dirname, "..", "..", "..", "renderer");
}

async function screenshot(page: string, out: string, width: number, height: number, profile: string): Promise<void> {
  const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
  const launched = Date.now();
  const child = spawn(chrome, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-sandbox",
    "--allow-file-access-from-files",
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    "--virtual-time-budget=2500",
    `--screenshot=${out}`,
    `file://${page}`,
  ], { detached: true, stdio: "ignore" });
  const started = Date.now();
  while (Date.now() - started < 15000) {
    if (existsSync(out) && statSync(out).mtimeMs >= launched && statSync(out).size > 1000 && Date.now() - statSync(out).mtimeMs > 400) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (child.pid) {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
  if (!existsSync(out)) throw new Error("The overlay preview could not be rendered.");
}

function decodePreview(path: string, width: number, height: number): Buffer {
  const image = decodeImage(readFileSync(path));
  if (image.width === width && image.height === height) return encodePng(image);
  const cropped = cropRaster(image, { x: 0, y: 0, width: Math.min(width, image.width), height: Math.min(height, image.height) });
  return encodePng(cropped);
}
