import { SavedArea } from "./calibration.js";
import { FavoursGrid, locateFavoursGrid } from "./recognition/altars/grid.js";
import { gridAgreesWithChrome, gridFromFavoursChrome } from "./recognition/altars/favoursChrome.js";
import { cropRaster, Raster, Rect } from "./recognition/image.js";
import { favoursCues } from "./windowCues.js";
import { gridInRegion } from "./rerollButton.js";
import { savedGridStillPresent } from "./regionMatch.js";

/** Saved Altars crop around a Favours grid, including the close button and Offer Tribute bar. */
export function altarsRectForGrid(grid: FavoursGrid, image: { width: number; height: number }): Rect {
  const x = Math.max(0, Math.round(grid.x) - 80);
  const y = Math.max(0, Math.round(grid.y) - 140);
  return {
    x,
    y,
    width: Math.min(image.width - x, Math.round(grid.columns * grid.cell) + 220),
    height: Math.min(image.height - y, Math.round(grid.rows * grid.cell) + 280),
  };
}

/**
 * A saved Altars region is usable only when it still sits on the Favours window.
 * The close button, banner, tribute squares, and the bar under the grid fix that window.
 */
export function savedAltarsFitsWindow(image: Raster, area: SavedArea | null | undefined): boolean {
  if (!area?.grid || !area.rect) return false;
  const chrome = gridFromFavoursChrome(image);
  if (!chrome || !gridAgreesWithChrome(area.grid, chrome)) return false;
  const grid = area.grid;
  const right = grid.x + grid.columns * grid.cell;
  const bottom = grid.y + grid.rows * grid.cell;
  if (area.rect.x > grid.x - grid.cell * 0.3) return false;
  if (area.rect.y > grid.y - grid.cell * 0.4) return false;
  // The close button sits just past the right edge. A crop that ends on the grid cut the window off.
  if (area.rect.x + area.rect.width < right + grid.cell * 0.7) return false;
  if (area.rect.y + area.rect.height < bottom + grid.cell * 0.5) return false;
  if (area.rect.x < 0 || area.rect.y < 0) return false;
  if (area.rect.x + area.rect.width > image.width + 2 || area.rect.y + area.rect.height > image.height + 2) return false;
  const cropped = cropRaster(image, area.rect);
  const local = gridInRegion(grid, area.rect);
  return savedGridStillPresent(cropped, local);
}

/**
 * A region crop that ends on the Favours grid, with the close button cut off,
 * is not a window the scanner should price.
 */
export function favoursRegionCutOff(image: Raster, grid: FavoursGrid): boolean {
  if (gridFromFavoursChrome(image) || favoursCues(image).open) return false;
  const rightGap = image.width - (grid.x + grid.columns * grid.cell);
  const leftGap = grid.x;
  return rightGap < grid.cell * 0.7 || leftGap < grid.cell * 0.35;
}

/** Grid and crop to use for this full frame, ignoring a saved region that no longer matches the window. */
export function altarsCaptureForFrame(
  image: Raster,
  saved: SavedArea | null | undefined,
): { grid: FavoursGrid; rect: Rect; reused: boolean } | null {
  if (saved && savedAltarsFitsWindow(image, saved) && saved.grid) {
    return { grid: saved.grid, rect: saved.rect, reused: true };
  }
  if (!favoursCues(image).open) return null;
  const grid = locateFavoursGrid(image);
  const chrome = gridFromFavoursChrome(image);
  if (!grid || !chrome || !gridAgreesWithChrome(grid, chrome)) return null;
  return { grid, rect: altarsRectForGrid(grid, image), reused: false };
}
