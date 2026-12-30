import { FavoursGrid } from "./recognition/altars/grid.js";
import { Rect } from "./recognition/image.js";

/**
 * The square reroll button sits above the Favours grid, left of the Tribute count.
 * Measured on the home 1920x1080 and work 3440x1440 Ritual shots:
 * the button runs from about 0.85 to 2.15 cells right of the grid origin,
 * and from about 1.55 cells above the grid to 0.30 cells above it.
 */
export function rerollButtonRect(grid: FavoursGrid): Rect {
  const cell = Math.max(1, grid.cell);
  const x = Math.round(grid.x + cell * 0.84);
  const y = Math.round(grid.y - cell * 1.56);
  const right = Math.round(grid.x + cell * 2.16);
  const bottom = Math.round(grid.y - cell * 0.28);
  return {
    x,
    y,
    width: Math.max(8, right - x),
    height: Math.max(8, bottom - y),
  };
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
}

export function gridInRegion(grid: FavoursGrid, origin: { x: number; y: number }): FavoursGrid {
  return { ...grid, x: grid.x - origin.x, y: grid.y - origin.y };
}
