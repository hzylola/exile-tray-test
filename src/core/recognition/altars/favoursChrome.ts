import { cropRaster, Raster } from "../image.js";

export interface ChromeGrid {
  x: number;
  y: number;
  cell: number;
  columns: number;
  rows: number;
  score: number;
}

const FAVOURS_COLUMNS = 12;
const FAVOURS_ROWS = 10;

interface Pixel {
  r: number;
  g: number;
  b: number;
}

interface Banner {
  y: number;
  start: number;
  end: number;
  mid: number;
}

interface Mark {
  x: number;
  y: number;
}

/** Favours cells scale with window height. 1080p cells are about 52.5 px. */
const CELL_PER_HEIGHT = 52.5 / 1080;

function pixel(image: Raster, x: number, y: number): Pixel {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2] };
}

function gold(p: Pixel): boolean {
  return p.r > 145 && p.g > 105 && p.b < 125 && p.r > p.b + 28;
}

function brightGold(p: Pixel): boolean {
  return p.r > 150 && p.g > 110 && p.b < 170 && p.r > p.b + 18;
}

function red(p: Pixel): boolean {
  return p.r >= 62 && p.r > p.g + 22 && p.r > p.b + 22 && p.g < 115 && p.b < 105;
}

function views(image: Raster): Array<{ image: Raster; x: number }> {
  if (image.width / Math.max(1, image.height) < 2.15) return [{ image, x: 0 }];
  const half = Math.floor(image.width / 2);
  return [
    { image: cropRaster(image, { x: 0, y: 0, width: half, height: image.height }), x: 0 },
    { image: cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height }), x: half },
  ];
}

function findBanner(image: Raster): Banner | null {
  const y0 = Math.round(image.height * 0.08);
  const y1 = Math.round(image.height * 0.20);
  const x0 = Math.round(image.width * 0.05);
  const x1 = Math.round(image.width * 0.92);
  const minSpan = Math.round(image.height * 0.08);
  const maxSpan = Math.round(image.height * 0.22);
  let best: Banner & { count: number } | null = null;
  for (let y = y0; y < y1; y++) {
    let start = -1;
    let prev = -4;
    let count = 0;
    const close = (end: number) => {
      const span = end - start;
      if (count >= 16 && span >= minSpan && span <= maxSpan && (!best || count > best.count)) {
        best = { y, start, end, mid: (start + end) / 2, count };
      }
    };
    for (let x = x0; x < x1; x++) {
      if (!brightGold(pixel(image, x, y))) {
        if (start >= 0) close(prev);
        start = -1;
        count = 0;
        continue;
      }
      if (start < 0 || x - prev > 4) {
        if (start >= 0) close(prev);
        start = x;
        count = 1;
      } else {
        count += 1;
      }
      prev = x;
    }
    if (start >= 0) close(prev);
  }
  return best;
}

function findClose(image: Raster, banner: Banner): Mark | null {
  const size = Math.max(8, Math.round(image.height * 0.028));
  const x0 = Math.min(image.width - 2, banner.end + Math.round(image.width * 0.02));
  const x1 = Math.min(image.width - 2, banner.end + Math.round(image.height * 0.42));
  const y0 = Math.max(0, banner.y - Math.round(image.height * 0.04));
  const y1 = Math.min(image.height - 2, banner.y + Math.round(image.height * 0.02));
  const cell = image.height * CELL_PER_HEIGHT;
  const expectedX = banner.mid + cell * 6.4;
  let best: Mark | null = null;
  let bestDist = cell * 0.9;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!red(pixel(image, x, y))) continue;
      if (x > x0 && red(pixel(image, x - 1, y))) continue;
      let reds = 0;
      let golds = 0;
      for (let yy = y; yy < Math.min(image.height, y + size); yy++) {
        for (let xx = x; xx < Math.min(image.width, x + size); xx++) {
          const p = pixel(image, xx, yy);
          if (red(p)) reds += 1;
          else if (gold(p)) golds += 1;
        }
      }
      if (reds < 6 || golds < 2 || reds > size * 3) continue;
      // Zone text and inventory marks can sit farther right. Keep the button beside the banner.
      const dist = Math.abs(x - expectedX);
      if (dist < bestDist) {
        best = { x, y };
        bestDist = dist;
      }
    }
  }
  return best;
}

function squareGold(image: Raster, x0: number, x1: number, y0: number, y1: number): number {
  let golds = 0;
  const left = Math.max(0, Math.round(x0));
  const right = Math.min(image.width - 1, Math.round(x1));
  const top = Math.max(0, Math.round(y0));
  const bottom = Math.min(image.height - 1, Math.round(y1));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (gold(pixel(image, x, y))) golds += 1;
    }
  }
  return golds;
}

function tributeSquares(image: Raster, banner: Banner, cell: number): boolean {
  const y0 = banner.y + cell * 0.15;
  const y1 = banner.y + cell * 1.7;
  const left = squareGold(image, banner.mid - cell * 5.2, banner.mid - cell * 3.2, y0, y1);
  const right = squareGold(image, banner.mid + cell * 3.2, banner.mid + cell * 5.2, y0, y1);
  const need = Math.max(8, Math.round(cell * 0.35));
  return left >= need && right >= need;
}

function darkBandBelow(image: Raster, grid: ChromeGrid): boolean {
  const y0 = Math.round(grid.y + grid.rows * grid.cell + grid.cell * 0.15);
  const y1 = Math.min(image.height - 1, Math.round(grid.y + grid.rows * grid.cell + grid.cell * 1.3));
  if (y1 <= y0) return false;
  let dark = 0;
  let samples = 0;
  const x0 = Math.round(grid.x + grid.cell);
  const x1 = Math.round(grid.x + (grid.columns - 1) * grid.cell);
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 3) {
      if (x < 0 || x >= image.width) continue;
      const p = pixel(image, x, y);
      samples += 1;
      if ((p.r + p.g + p.b) / 3 < 48) dark += 1;
    }
  }
  return samples > 8 && dark / samples >= 0.45;
}

function darkGrid(image: Raster, grid: ChromeGrid): boolean {
  let dark = 0;
  let samples = 0;
  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      const x = Math.round(grid.x + (column + 0.5) * grid.cell);
      const y = Math.round(grid.y + (row + 0.5) * grid.cell);
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) return false;
      const p = pixel(image, x, y);
      samples += 1;
      if ((p.r + p.g + p.b) / 3 < 42) dark += 1;
    }
  }
  return samples > 0 && dark / samples >= 0.45;
}

function gridFits(grid: ChromeGrid, width: number, height: number): boolean {
  return grid.x >= 1 && grid.y >= 1 && grid.cell >= 12
    && grid.x + grid.columns * grid.cell < width - 1
    && grid.y + grid.rows * grid.cell < height - 1;
}

function chromeOnView(image: Raster): ChromeGrid | null {
  const banner = findBanner(image);
  if (!banner) return null;
  const close = findClose(image, banner);
  if (!close) return null;
  const cell = image.height * CELL_PER_HEIGHT;
  if (!tributeSquares(image, banner, cell)) return null;
  const grid: ChromeGrid = {
    x: banner.mid - 6 * cell + cell * 0.08,
    y: banner.y + 1.92 * cell,
    cell,
    columns: FAVOURS_COLUMNS,
    rows: FAVOURS_ROWS,
    score: 1,
  };
  // The close button sits just past the right edge of the grid.
  const right = grid.x + grid.columns * grid.cell;
  if (close.x < right - cell * 0.4 || close.x > right + cell * 1.1) return null;
  if (!gridFits(grid, image.width, image.height)) return null;
  if (!darkGrid(image, grid) || !darkBandBelow(image, grid)) return null;
  return grid;
}

/** Grid placed from the Favours banner, close button, tribute squares, and the bar under the grid. */
export function gridFromFavoursChrome(image: Raster): ChromeGrid | null {
  for (const view of views(image)) {
    const grid = chromeOnView(view.image);
    if (grid) return { ...grid, x: grid.x + view.x };
  }
  return null;
}

export function gridAgreesWithChrome(grid: ChromeGrid, chrome: ChromeGrid): boolean {
  const cell = Math.max(grid.cell, chrome.cell);
  return Math.abs(grid.x - chrome.x) <= cell * 0.45
    && Math.abs(grid.y - chrome.y) <= cell * 0.45
    && Math.abs(grid.cell - chrome.cell) <= cell * 0.12;
}
