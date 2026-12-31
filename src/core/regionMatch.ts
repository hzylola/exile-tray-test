import { FavoursGrid, locateFavoursGrid } from "./recognition/altars/grid.js";
import { Raster } from "./recognition/image.js";
import { findLogbookTooltip, findRumourRows } from "./recognition/logbook.js";
import { detectRuneshapePanelDetailed } from "./recognition/panel.js";

/** A saved region still belongs to its screen only when that screen's structure is present. */
export function regionStillMatches(image: Raster, kind: string): boolean {
  if (kind === "expedition") return expeditionRegion(image);
  if (kind === "logbook") return logbookRegion(image);
  if (kind === "altars") return altarsRegion(image);
  return false;
}

function expeditionRegion(image: Raster): boolean {
  if (parchmentShare(image) < 0.32) return false;
  const detected = detectRuneshapePanelDetailed(image).detection;
  if (detected && detected.rows.length >= 2 && detected.headerScore >= 0.2) return true;
  if (detected && detected.method === "geometry" && detected.rows.length >= 1 && detected.headerScore >= 0.45) return true;
  return rewardBands(image) >= 1 && parchmentShare(image) > 0.4;
}

function logbookRegion(image: Raster): boolean {
  const tooltip = findLogbookTooltip(image) ?? (
    image.width < 900 && parchmentShare(image) > 0.35
      ? { x: 0, y: 0, width: image.width, height: image.height }
      : null
  );
  if (!tooltip) return false;
  return findRumourRows(image, tooltip).length >= 2;
}

/** A saved tooltip crop still shows the rumour box. The 22% width gate does not apply here. */
export function logbookTooltipStillOpen(image: Raster): boolean {
  return logbookRegion(image);
}

function altarsRegion(image: Raster): boolean {
  if (darkShare(image) < 0.28) return false;
  // A dark map can pass a loose edge count. The Favours grid itself has to lock.
  return locateFavoursGrid(image) != null;
}

/**
 * Cheap check that a cropped Altars frame still shows the saved Favours grid.
 * This samples the saved cell lines. It does not search for the grid again.
 */
export function savedGridStillPresent(image: Raster, grid: FavoursGrid): boolean {
  if (!(grid.cell > 8) || grid.columns < 4 || grid.rows < 4) return false;
  if (grid.x < -2 || grid.y < -2) return false;
  if (grid.x + grid.columns * grid.cell > image.width + grid.cell) return false;
  if (grid.y + grid.rows * grid.cell > image.height + grid.cell) return false;
  if (darkShare(image) < 0.22) return false;
  let hits = 0;
  let total = 0;
  for (let column = 0; column <= grid.columns; column++) {
    const x = Math.round(grid.x + column * grid.cell);
    if (x < 1 || x >= image.width - 1) continue;
    for (let row = 0; row < grid.rows; row++) {
      const y = Math.round(grid.y + (row + 0.5) * grid.cell);
      if (y < 1 || y >= image.height - 1) continue;
      total += 1;
      if (lineContrast(image, x, y, true)) hits += 1;
    }
  }
  for (let row = 0; row <= grid.rows; row++) {
    const y = Math.round(grid.y + row * grid.cell);
    if (y < 1 || y >= image.height - 1) continue;
    for (let column = 0; column < grid.columns; column++) {
      const x = Math.round(grid.x + (column + 0.5) * grid.cell);
      if (x < 1 || x >= image.width - 1) continue;
      total += 1;
      if (lineContrast(image, x, y, false)) hits += 1;
    }
  }
  return total > 0 && hits / total >= 0.42;
}

function lineContrast(image: Raster, x: number, y: number, vertical: boolean): boolean {
  const at = (px: number, py: number) => {
    const i = (py * image.width + px) * 4;
    return (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
  };
  const line = at(x, y);
  const inside = vertical ? at(Math.min(image.width - 1, x + 3), y) : at(x, Math.min(image.height - 1, y + 3));
  const outside = vertical ? at(Math.max(0, x - 3), y) : at(x, Math.max(0, y - 3));
  return Math.abs(line - inside) > 8 || Math.abs(line - outside) > 8 || line > inside + 4;
}

function parchmentShare(image: Raster): number {
  let hit = 0;
  let total = 0;
  for (let y = 0; y < image.height; y += 3) {
    for (let x = 0; x < image.width; x += 3) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const lum = (r + g + b) / 3;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      total += 1;
      if (lum >= 90 && lum <= 200 && spread <= 55 && r + 8 >= b) hit += 1;
    }
  }
  return total ? hit / total : 0;
}

function darkShare(image: Raster): number {
  let dark = 0;
  let total = 0;
  for (let y = 0; y < image.height; y += 3) {
    for (let x = 0; x < image.width; x += 3) {
      const i = (y * image.width + x) * 4;
      total += 1;
      if ((image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3 < 48) dark += 1;
    }
  }
  return total ? dark / total : 0;
}

function rewardBands(image: Raster): number {
  let bands = 0;
  let inBand = false;
  for (let y = Math.round(image.height * 0.18); y < image.height * 0.9; y++) {
    let dark = 0;
    let samples = 0;
    for (let x = Math.round(image.width * 0.12); x < image.width * 0.88; x += 2) {
      const i = (y * image.width + x) * 4;
      const lum = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      samples += 1;
      if (lum < 90) dark += 1;
    }
    const ink = samples > 0 && dark / samples > 0.08;
    if (ink && !inBand) bands += 1;
    inBand = ink;
  }
  return bands;
}

