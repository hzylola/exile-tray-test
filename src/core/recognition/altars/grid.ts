import { cropRaster, Raster, Rect, resizeBilinear } from "../image.js";
import { gridAgreesWithChrome, gridFromFavoursChrome } from "./favoursChrome.js";

export const FAVOURS_COLUMNS = 12;
export const FAVOURS_ROWS = 10;

export interface FavoursGrid {
  x: number;
  y: number;
  cell: number;
  columns: number;
  rows: number;
  score: number;
}

/**
 * Find the Ritual Favours grid from its 12 by 10 cell borders.
 * The search does not use a fixed resolution. A lock is returned only when the
 * cell borders and the dark Favours cells agree; otherwise the caller shows no
 * prices.
 *
 * Grid-border scoring follows the public Favours layout described by
 * saxe78/poe2pricer and Dev-Jahn/poe2-ritual-checker (MIT). No game artwork
 * is bundled; the locator uses only the captured pixels.
 */
export function locateFavoursGrid(image: Raster): FavoursGrid | null {
  const lined = locateFavoursGridByLines(image);
  const chrome = gridFromFavoursChrome(image);
  // Item icons can hide the left borders and pull the line lock several columns off.
  // The banner, close button, and tribute squares stay fixed, so a lock that misses them is rejected.
  if (chrome && lined && gridAgreesWithChrome(lined, chrome)) return lined;
  // A filled first row can lock the borders one cell high, or a few columns off.
  // The cell size is still right, so shift by whole cells until the lock sits on the chrome.
  const snapped = chrome && lined ? snapGridToChrome(lined, chrome) : null;
  if (chrome && snapped && gridFits(snapped, image.width, image.height) && gridAgreesWithChrome(snapped, chrome)) return snapped;
  if (chrome && gridFits(chrome, image.width, image.height)) return chrome;
  return lined;
}

function snapGridToChrome(lined: FavoursGrid, chrome: FavoursGrid): FavoursGrid | null {
  if (!(lined.cell > 8)) return null;
  const dx = Math.round((chrome.x - lined.x) / lined.cell);
  const dy = Math.round((chrome.y - lined.y) / lined.cell);
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) return null;
  return { ...lined, x: lined.x + dx * lined.cell, y: lined.y + dy * lined.cell };
}

function locateFavoursGridByLines(image: Raster): FavoursGrid | null {
  // An ultrawide or dual-monitor capture puts the inventory on the right.
  // Search each half before the combined frame, whose extra UI keeps the
  // Favours borders from locking or can pull the search onto the inventory.
  if (image.width / Math.max(1, image.height) >= 2.15) {
    const half = Math.floor(image.width / 2);
    const left = locateFavoursGridInContent(cropRaster(image, { x: 0, y: 0, width: half, height: image.height }));
    const leftOk = left && gridFits(left, image.width, image.height) ? left : null;
    const rightFound = locateFavoursGridInContent(cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height }));
    const right = rightFound ? { ...rightFound, x: rightFound.x + half } : null;
    const rightOk = right && gridFits(right, image.width, image.height) ? right : null;
    if (leftOk && rightOk) return leftOk.score >= rightOk.score * 0.8 ? leftOk : rightOk;
    if (leftOk) return leftOk;
    if (rightOk) return rightOk;
  }
  return locateFavoursGridInContent(image);
}

function locateFavoursGridInContent(image: Raster): FavoursGrid | null {
  const content = contentBounds(image);
  const view = content.width === image.width && content.height === image.height
    ? image
    : cropRaster(image, content);
  const found = locateFavoursGridInView(view);
  if (!found) return null;
  const grid = { ...found, x: found.x + content.x, y: found.y + content.y };
  return gridFits(grid, image.width, image.height) ? grid : null;
}

function locateFavoursGridInView(image: Raster): FavoursGrid | null {
  const { width, height } = image;
  if (width < 320 || height < 240) return null;
  const scale = height > 640 ? 640 / height : 1;
  const small = scale === 1 ? image : resizeBilinear(image, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const seeds = coarseSeeds(small);
  if (!seeds.length) return null;

  const gray = luminancePlane(image);
  const vertical = verticalEdges(gray, width, height);
  const horizontal = horizontalEdges(gray, width, height);
  const ranked = seeds
    .map((seed) => {
      const scaled = { x: seed.x / scale, y: seed.y / scale, cell: seed.cell / scale, score: 0 };
      return { ...scaled, score: lineSum(vertical, horizontal, width, height, scaled.x, scaled.y, scaled.cell, 2) };
    })
    .sort((a, b) => b.score - a.score);
  for (const seed of ranked) {
    const refined = refineGrid(vertical, horizontal, width, height, seed);
    const snapped = snapOrigin(vertical, horizontal, width, height, refined);
    const finished = polishGrid(vertical, horizontal, width, height, snapped);
    if (!trustGrid(image, vertical, horizontal, finished)) continue;
    const settled = settleGridOrigin(image, vertical, horizontal, finished);
    const grid = {
      x: settled.x,
      y: settled.y,
      cell: settled.cell,
      columns: FAVOURS_COLUMNS,
      rows: FAVOURS_ROWS,
      score: settled.score,
    };
    if (gridFits(grid, width, height)) return grid;
  }
  return null;
}

export function cellRect(grid: FavoursGrid, column: number, row: number, columns = 1, rows = 1): Rect {
  const x = Math.round(grid.x + column * grid.cell);
  const y = Math.round(grid.y + row * grid.cell);
  const right = Math.round(grid.x + (column + columns) * grid.cell);
  const bottom = Math.round(grid.y + (row + rows) * grid.cell);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** Blue, red, green, or bright content marks a used cell. An empty cell is a dark ornament. */
export function cellOccupied(image: Raster, grid: FavoursGrid, column: number, row: number): boolean {
  const box = cellRect(grid, column, row);
  const insetX = Math.max(1, Math.round(grid.cell * 0.09));
  const insetY = Math.max(1, Math.round(grid.cell * 0.08));
  const innerW = Math.max(4, Math.round(grid.cell * 0.8));
  const innerH = Math.max(4, Math.round(grid.cell * 0.8));
  let blue = 0;
  let red = 0;
  let green = 0;
  let bright = 0;
  let samples = 0;
  for (let y = box.y + insetY; y < box.y + insetY + innerH && y < image.height; y += 2) {
    for (let x = box.x + insetX; x < box.x + insetX + innerW && x < image.width; x += 2) {
      if (x < 0 || y < 0) continue;
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      samples += 1;
      if (b > r * 1.3 + 4 && b > g * 1.15 + 3) blue += 1;
      if (r > b * 1.3 + 4 && r > g * 1.3 + 4) red += 1;
      if (g > r * 1.3 + 4 && g > b * 1.3 + 4) green += 1;
      if (Math.max(r, g, b) > 65) bright += 1;
    }
  }
  if (!samples) return false;
  return blue / samples > 0.14 || red / samples > 0.14 || green / samples > 0.14 || bright / samples > 0.08;
}

export function occupancyMask(image: Raster, grid: FavoursGrid): boolean[][] {
  const mask: boolean[][] = [];
  for (let row = 0; row < FAVOURS_ROWS; row++) {
    const line: boolean[] = [];
    for (let column = 0; column < FAVOURS_COLUMNS; column++) line.push(cellOccupied(image, grid, column, row));
    mask.push(line);
  }
  return mask;
}

interface Seed {
  x: number;
  y: number;
  cell: number;
  score: number;
}

function coarseSeeds(image: Raster): Seed[] {
  const { width, height } = image;
  const gray = luminancePlane(image);
  const vertical = verticalEdges(gray, width, height);
  const horizontal = horizontalEdges(gray, width, height);
  const column = new Float32Array(width);
  const bandTop = Math.floor(height * 0.16);
  const bandBottom = Math.ceil(height * 0.8);
  for (let x = 0; x < width - 1; x++) {
    let sum = 0;
    let count = 0;
    for (let y = bandTop; y < bandBottom; y += 2) {
      sum += vertical[y * (width - 1) + x];
      count += 1;
    }
    column[x] = sum / Math.max(1, count);
  }
  const minCell = Math.max(14, height * 0.032);
  const maxCell = height * 0.075;
  const found: Seed[] = [];
  for (let step = 0; step < 40; step++) {
    const cell = minCell + ((maxCell - minCell) * step) / 39;
    const xLimit = Math.floor(width - 12 * cell - 2);
    const yLimit = Math.floor(height - 10 * cell - 2);
    if (xLimit <= 4 || yLimit <= 4) continue;
    const xPeaks: Array<{ x: number; score: number }> = [];
    for (let x0 = 2; x0 < xLimit; x0++) {
      let score = 0;
      let fits = true;
      for (let i = 0; i <= 12; i++) {
        const x = Math.round(x0 + i * cell);
        if (x < 1 || x >= column.length - 1) {
          fits = false;
          break;
        }
        score += column[x];
      }
      if (fits) xPeaks.push({ x: x0, score });
    }
    xPeaks.sort((a, b) => b.score - a.score);
    const pickedX: number[] = [];
    for (const peak of xPeaks) {
      if (pickedX.some((x) => Math.abs(x - peak.x) < cell * 0.4)) continue;
      pickedX.push(peak.x);
      if (pickedX.length >= 8) break;
    }
    for (const x0 of pickedX) {
      const row = rowProfile(horizontal, width, height, x0, cell);
      const yPeaks: Array<{ y: number; score: number }> = [];
      for (let y0 = 2; y0 < yLimit; y0++) {
        let score = 0;
        let fits = true;
        for (let j = 0; j <= 10; j++) {
          const y = Math.round(y0 + j * cell);
          if (y < 1 || y >= row.length - 1) {
            fits = false;
            break;
          }
          score += row[y];
        }
        if (fits) yPeaks.push({ y: y0, score });
      }
      yPeaks.sort((a, b) => b.score - a.score);
      let kept = 0;
      for (const peak of yPeaks) {
        if (kept >= 2) break;
        if (found.some((other) => Math.abs(other.x - x0) < cell * 0.3 && Math.abs(other.y - peak.y) < cell * 0.3 && Math.abs(other.cell - cell) < 0.7)) continue;
        if (!darkEnough(image, x0, peak.y, cell) || !favoursTone(image, x0, peak.y, cell)) continue;
        found.push({ x: x0, y: peak.y, cell, score: peak.score });
        kept += 1;
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  const seeds: Seed[] = [];
  for (const candidate of found) {
    if (seeds.some((other) => Math.abs(other.x - candidate.x) < candidate.cell * 0.4 && Math.abs(other.y - candidate.y) < candidate.cell * 0.4 && Math.abs(other.cell - candidate.cell) < 1.2)) continue;
    seeds.push(candidate);
    if (seeds.length >= 4) break;
  }
  return seeds;
}

function rowProfile(horizontal: Float32Array, width: number, height: number, x0: number, cell: number): Float32Array {
  const profile = new Float32Array(height);
  const left = Math.max(0, Math.round(x0));
  const right = Math.min(width, Math.round(x0 + 12 * cell));
  for (let y = 0; y < height - 1; y++) {
    let sum = 0;
    let count = 0;
    for (let x = left; x < right; x += 2) {
      sum += horizontal[y * width + x];
      count += 1;
    }
    profile[y] = sum / Math.max(1, count);
  }
  return profile;
}

function refineGrid(
  vertical: Float32Array,
  horizontal: Float32Array,
  width: number,
  height: number,
  seed: Seed,
): Seed {
  let best = { ...seed, score: lineSum(vertical, horizontal, width, height, seed.x, seed.y, seed.cell, 2) };
  for (let dc = -0.6; dc <= 0.6; dc += 0.1) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const score = lineSum(vertical, horizontal, width, height, seed.x + dx, seed.y + dy, seed.cell + dc, 2);
        if (score > best.score) best = { x: seed.x + dx, y: seed.y + dy, cell: seed.cell + dc, score };
      }
    }
  }
  return best;
}

function snapOrigin(
  vertical: Float32Array,
  horizontal: Float32Array,
  width: number,
  height: number,
  grid: Seed,
): Seed {
  let best = grid;
  for (let sy = -2; sy <= 2; sy++) {
    for (let sx = -2; sx <= 2; sx++) {
      if (sx === 0 && sy === 0) continue;
      const x = grid.x + sx * grid.cell;
      const y = grid.y + sy * grid.cell;
      const score = lineSum(vertical, horizontal, width, height, x, y, grid.cell, 2);
      if (score > best.score) best = { x, y, cell: grid.cell, score };
    }
  }
  if (best.x === grid.x && best.y === grid.y) return grid;
  return refineGrid(vertical, horizontal, width, height, best);
}

function polishGrid(
  vertical: Float32Array,
  horizontal: Float32Array,
  width: number,
  height: number,
  grid: Seed,
): Seed {
  // The earlier line score finds the right cell alignment. The border score
  // then settles on the cell edges, which icon matching needs.
  let best = { ...grid, score: borderScore(vertical, horizontal, width, height, grid.x, grid.y, grid.cell, 2) };
  for (let dc = -0.45; dc <= 0.45; dc += 0.05) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const score = borderScore(vertical, horizontal, width, height, grid.x + dx, grid.y + dy, grid.cell + dc, 2);
        if (score > best.score) best = { x: grid.x + dx, y: grid.y + dy, cell: grid.cell + dc, score };
      }
    }
  }
  const polished = { ...best, score: borderScore(vertical, horizontal, width, height, best.x, best.y, best.cell, 1) };
  for (let dc = -0.08; dc <= 0.08; dc += 0.02) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const score = borderScore(vertical, horizontal, width, height, best.x + dx, best.y + dy, best.cell + dc, 1);
        if (score > polished.score) {
          polished.x = best.x + dx;
          polished.y = best.y + dy;
          polished.cell = best.cell + dc;
          polished.score = score;
        }
      }
    }
  }
  return polished;
}

function borderScore(
  vertical: Float32Array,
  horizontal: Float32Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  cell: number,
  stride: number,
): number {
  if (!gridFits({ x: x0, y: y0, cell, columns: 12, rows: 10, score: 0 }, width, height)) return -1e9;
  const xLines: number[] = [];
  for (let i = -1; i <= 13; i++) xLines.push(verticalLine(vertical, width, height, x0 + i * cell, y0, cell, stride));
  const yLines: number[] = [];
  for (let j = -1; j <= 11; j++) yLines.push(horizontalLine(horizontal, width, height, y0 + j * cell, x0, cell, stride));
  return lineGroupScore(xLines) + lineGroupScore(yLines);
}

function lineGroupScore(lines: number[]): number {
  const inside = lines.slice(1, lines.length - 1);
  const mean = inside.reduce((sum, value) => sum + value, 0) / inside.length;
  const weakest = Math.min(...inside);
  const outside = lines[0] + lines[lines.length - 1];
  return mean + weakest - 0.7 * outside;
}

function lineSum(
  vertical: Float32Array,
  horizontal: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  cell: number,
  stride: number,
): number {
  if (!gridFits({ x, y, cell, columns: 12, rows: 10, score: 0 }, width, height)) return -1e9;
  let sum = 0;
  const verticalLines: number[] = [];
  const horizontalLines: number[] = [];
  for (let i = 0; i <= 12; i++) {
    const value = verticalLine(vertical, width, height, x + i * cell, y, cell, stride);
    verticalLines.push(value);
    sum += value;
  }
  for (let j = 0; j <= 10; j++) {
    const value = horizontalLine(horizontal, width, height, y + j * cell, x, cell, stride);
    horizontalLines.push(value);
    sum += value;
  }
  const outside = verticalLine(vertical, width, height, x - cell, y, cell, stride)
    + verticalLine(vertical, width, height, x + 13 * cell, y, cell, stride)
    + horizontalLine(horizontal, width, height, y - cell, x, cell, stride)
    + horizontalLine(horizontal, width, height, y + 11 * cell, x, cell, stride);
  const border = verticalLines[0] + verticalLines[12] + horizontalLines[0] + horizontalLines[10];
  return sum - 0.55 * outside + 0.45 * border;
}

/**
 * Item icons can hide the left cell borders and make the lock land one or two
 * columns too far right. The Favours frame is brighter than the cells, so a
 * shifted lock has one dark outer strip and one bright outer strip.
 */
function settleGridOrigin(
  image: Raster,
  vertical: Float32Array,
  horizontal: Float32Array,
  grid: Seed,
): Seed {
  const current = frameBalance(image, grid);
  if (current.diff <= 10) return grid;
  let best = grid;
  let bestDiff = current.diff;
  for (const shift of [-2, -1, 1, 2]) {
    const candidate = { ...grid, x: grid.x + shift * grid.cell };
    if (!gridFits(asGrid(candidate), image.width, image.height)) continue;
    const polished = polishGrid(vertical, horizontal, image.width, image.height, candidate);
    if (!gridFits(asGrid(polished), image.width, image.height)) continue;
    const balance = frameBalance(image, polished);
    if (balance.insideDark < 0.88 || balance.insideLum > 22) continue;
    if (balance.diff + 1 < bestDiff) {
      best = polished;
      bestDiff = balance.diff;
    }
  }
  return bestDiff <= 10 ? best : grid;
}

function asGrid(seed: Seed): FavoursGrid {
  return { x: seed.x, y: seed.y, cell: seed.cell, columns: FAVOURS_COLUMNS, rows: FAVOURS_ROWS, score: seed.score };
}

function frameBalance(image: Raster, grid: Seed): { diff: number; insideLum: number; insideDark: number } {
  const inside = stripTone(image, grid.x, grid.y, 12 * grid.cell, 10 * grid.cell);
  const left = stripTone(image, grid.x - grid.cell * 0.35, grid.y, grid.cell * 0.3, 10 * grid.cell);
  const right = stripTone(image, grid.x + 12 * grid.cell + grid.cell * 0.05, grid.y, grid.cell * 0.3, 10 * grid.cell);
  return {
    diff: Math.abs(left.lum - right.lum),
    insideLum: inside.lum,
    insideDark: inside.dark,
  };
}

function stripTone(image: Raster, x: number, y: number, width: number, height: number): { lum: number; dark: number } {
  let lum = 0;
  let dark = 0;
  let count = 0;
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(image.width, Math.round(x + width));
  const y1 = Math.min(image.height, Math.round(y + height));
  for (let yy = y0; yy < y1; yy += 2) {
    for (let xx = x0; xx < x1; xx += 2) {
      const i = (yy * image.width + xx) * 4;
      const value = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      lum += value;
      count += 1;
      if (value < 36) dark += 1;
    }
  }
  return { lum: lum / Math.max(1, count), dark: dark / Math.max(1, count) };
}

function trustGrid(image: Raster, vertical: Float32Array, horizontal: Float32Array, grid: Seed): boolean {
  if (!appearanceOk(image, grid)) return false;
  const verticalLines: number[] = [];
  const horizontalLines: number[] = [];
  for (let i = 0; i <= 12; i++) verticalLines.push(verticalLine(vertical, image.width, image.height, grid.x + i * grid.cell, grid.y, grid.cell, 1));
  for (let j = 0; j <= 10; j++) horizontalLines.push(horizontalLine(horizontal, image.width, image.height, grid.y + j * grid.cell, grid.x, grid.cell, 1));
  const verticalMedian = median(verticalLines);
  const horizontalMedian = median(horizontalLines);
  if (verticalMedian < 10 || horizontalMedian < 10) return false;
  if (Math.min(...verticalLines) < 7 || Math.min(...horizontalLines) < 7) return false;
  if (verticalLines.filter((value) => value >= verticalMedian * 0.45).length < 11) return false;
  if (horizontalLines.filter((value) => value >= horizontalMedian * 0.45).length < 9) return false;
  return true;
}

function darkEnough(image: Raster, x: number, y: number, cell: number): boolean {
  let dark = 0;
  let lum = 0;
  let count = 0;
  for (let row = 0; row < FAVOURS_ROWS; row++) {
    for (let column = 0; column < FAVOURS_COLUMNS; column++) {
      const xx = Math.round(x + (column + 0.5) * cell);
      const yy = Math.round(y + (row + 0.5) * cell);
      if (xx < 0 || yy < 0 || xx >= image.width || yy >= image.height) return false;
      const i = (yy * image.width + xx) * 4;
      const value = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      lum += value;
      count += 1;
      if (value < 36) dark += 1;
    }
  }
  return count > 0 && dark / count >= 0.55 && lum / count < 42;
}

function favoursTone(image: Raster, x: number, y: number, cell: number): boolean {
  let lum = 0;
  let sat = 0;
  let count = 0;
  for (let row = 0; row < FAVOURS_ROWS; row++) {
    for (let column = 0; column < FAVOURS_COLUMNS; column++) {
      const xx = Math.round(x + (column + 0.5) * cell);
      const yy = Math.round(y + (row + 0.5) * cell);
      if (xx < 0 || yy < 0 || xx >= image.width || yy >= image.height) return false;
      const i = (yy * image.width + xx) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      lum += (r + g + b) / 3;
      sat += Math.max(r, g, b) - Math.min(r, g, b);
      count += 1;
    }
  }
  return count > 0 && lum / count < 30 && sat / count < 14;
}

function appearanceOk(image: Raster, grid: Seed): boolean {
  let lum = 0;
  let sat = 0;
  let samples = 0;
  let darkCells = 0;
  for (let row = 0; row < FAVOURS_ROWS; row++) {
    for (let column = 0; column < FAVOURS_COLUMNS; column++) {
      let cellDark = 0;
      let cellSamples = 0;
      const x0 = Math.round(grid.x + (column + 0.25) * grid.cell);
      const y0 = Math.round(grid.y + (row + 0.25) * grid.cell);
      const x1 = Math.round(grid.x + (column + 0.75) * grid.cell);
      const y1 = Math.round(grid.y + (row + 0.75) * grid.cell);
      for (let y = y0; y < y1; y += 3) {
        for (let x = x0; x < x1; x += 3) {
          if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
          const i = (y * image.width + x) * 4;
          const r = image.data[i];
          const g = image.data[i + 1];
          const b = image.data[i + 2];
          const value = (r + g + b) / 3;
          lum += value;
          sat += Math.max(r, g, b) - Math.min(r, g, b);
          samples += 1;
          if (value < 24) cellDark += 1;
          cellSamples += 1;
        }
      }
      if (cellSamples && cellDark / cellSamples > 0.55) darkCells += 1;
    }
  }
  return samples > 0 && lum / samples < 34 && sat / samples < 16 && darkCells >= 40;
}

function verticalLine(edges: Float32Array, width: number, height: number, x: number, y0: number, cell: number, stride: number): number {
  const xi = Math.round(x);
  if (xi < 1 || xi >= width - 2) return 0;
  const top = Math.max(0, Math.round(y0));
  const bottom = Math.min(height - 1, Math.round(y0 + 10 * cell));
  const pitch = width - 1;
  let sum = 0;
  let count = 0;
  for (let y = top; y < bottom; y += stride) {
    const row = y * pitch + xi;
    const left = edges[row - 1];
    const mid = edges[row];
    const right = edges[row + 1];
    let peak = left > mid ? left : mid;
    if (right > peak) peak = right;
    sum += peak;
    count += 1;
  }
  return count ? sum / count : 0;
}

function horizontalLine(edges: Float32Array, width: number, height: number, y: number, x0: number, cell: number, stride: number): number {
  const yi = Math.round(y);
  if (yi < 1 || yi >= height - 2) return 0;
  const left = Math.max(0, Math.round(x0));
  const right = Math.min(width - 1, Math.round(x0 + 12 * cell));
  const row = yi * width;
  let sum = 0;
  let count = 0;
  for (let x = left; x < right; x += stride) {
    const up = edges[row - width + x];
    const mid = edges[row + x];
    const down = edges[row + width + x];
    let peak = up > mid ? up : mid;
    if (down > peak) peak = down;
    sum += peak;
    count += 1;
  }
  return count ? sum / count : 0;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function gridFits(grid: FavoursGrid, width: number, height: number): boolean {
  return grid.x >= 1 && grid.y >= 1 && grid.cell >= 12 && grid.x + 12 * grid.cell < width - 1 && grid.y + 10 * grid.cell < height - 1;
}

/** Drop letterbox or pillarbox bars so cell size is measured against the game view. */
function contentBounds(image: Raster): Rect {
  const { width, height, data } = image;
  const rowLit = (y: number) => {
    let lit = 0;
    for (let x = 0; x < width; x += 8) {
      const i = (y * width + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] > 24) lit += 1;
    }
    return lit > width / 8 * 0.04;
  };
  const colLit = (x: number) => {
    let lit = 0;
    for (let y = 0; y < height; y += 8) {
      const i = (y * width + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] > 24) lit += 1;
    }
    return lit > height / 8 * 0.04;
  };
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  while (top < height * 0.2 && !rowLit(top)) top += 1;
  while (bottom > height * 0.8 && !rowLit(bottom)) bottom -= 1;
  while (left < width * 0.2 && !colLit(left)) left += 1;
  while (right > width * 0.8 && !colLit(right)) right -= 1;
  const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  if (box.width < width * 0.7 || box.height < height * 0.7) {
    return { x: 0, y: 0, width, height };
  }
  return box;
}

function luminancePlane(image: Raster): Float32Array {
  const gray = new Float32Array(image.width * image.height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (image.data[p] + image.data[p + 1] + image.data[p + 2]) / 3;
  }
  return gray;
}

function verticalEdges(gray: Float32Array, width: number, height: number): Float32Array {
  const edges = new Float32Array((width - 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) {
      edges[y * (width - 1) + x] = Math.abs(gray[y * width + x + 1] - gray[y * width + x]);
    }
  }
  return edges;
}

function horizontalEdges(gray: Float32Array, width: number, height: number): Float32Array {
  const edges = new Float32Array(width * (height - 1));
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      edges[y * width + x] = Math.abs(gray[(y + 1) * width + x] - gray[y * width + x]);
    }
  }
  return edges;
}
