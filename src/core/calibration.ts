import { FavoursGrid } from "./recognition/altars/grid.js";
import { Rect } from "./recognition/image.js";

export interface SavedArea {
  rect: Rect;
  windowWidth: number;
  windowHeight: number;
  dpiScale: number;
  /** Favours grid in window coordinates. Later Altars scans reuse this instead of relocating. */
  grid?: FavoursGrid;
}

export interface CalibrationState {
  expedition: SavedArea | null;
  altars: SavedArea | null;
}

export function emptyCalibration(): CalibrationState {
  return { expedition: null, altars: null };
}

export function areaMatches(area: SavedArea | null, windowWidth: number, windowHeight: number, dpiScale: number): boolean {
  if (!area) return false;
  if (area.windowWidth !== windowWidth || area.windowHeight !== windowHeight) return false;
  return Math.abs(area.dpiScale - dpiScale) < 0.01;
}

/** Recalibrate forgets the saved areas. It does not capture or search. */
export function clearCalibration(): CalibrationState {
  return emptyCalibration();
}

export function calibrationForSize(state: CalibrationState, windowWidth: number, windowHeight: number, dpiScale: number): CalibrationState {
  return {
    expedition: areaMatches(state.expedition, windowWidth, windowHeight, dpiScale) ? state.expedition : null,
    altars: areaMatches(state.altars, windowWidth, windowHeight, dpiScale) ? state.altars : null,
  };
}

/**
 * A v2 Altars area has a rectangle and no Favours grid. Reroll clicks need the grid,
 * so that Altars area is dropped and the next open calibrates again. Runes stays.
 */
export function migrateCalibration(parsed: {
  version?: number;
  expedition?: SavedArea | null;
  altars?: SavedArea | null;
} | null): { state: CalibrationState; droppedAltars: boolean } {
  if (!parsed || (parsed.version !== 2 && parsed.version !== 3)) {
    return { state: emptyCalibration(), droppedAltars: false };
  }
  const expedition = parsed.expedition?.rect && parsed.expedition.windowWidth ? parsed.expedition : null;
  const altars = parsed.altars?.rect && parsed.altars.windowWidth ? parsed.altars : null;
  if (altars && !altars.grid) return { state: { expedition, altars: null }, droppedAltars: true };
  return { state: { expedition, altars }, droppedAltars: false };
}
