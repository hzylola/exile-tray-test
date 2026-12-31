import { cropRaster, Raster, Rect } from "./recognition/image.js";
import { cheapTargetFromImage } from "./cheapTarget.js";
import { findLogbookTooltip } from "./recognition/logbook.js";
import { altarsCaptureForFrame, altarsRectForGrid } from "./altarsRegion.js";
import { locateFavoursGrid, FavoursGrid } from "./recognition/altars/grid.js";
import { detectRuneshapePanelDetailed } from "./recognition/panel.js";
import { resizeBilinear } from "./recognition/image.js";
import { SavedArea } from "./calibration.js";
import { gridInRegion } from "./rerollButton.js";

export interface AutoCapturePlan {
  route: "expedition" | "altars" | "logbook" | "none";
  capture: "probe" | "region" | "full";
  rect: Rect | null;
  tooltip: Rect | null;
  grid: FavoursGrid | null;
  scanImage: Raster;
  origin: { x: number; y: number };
}

function probeOf(image: Raster): Raster {
  if (image.width <= 640) return image;
  return resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
}

function runesRect(image: Raster): Rect {
  const panel = detectRuneshapePanelDetailed(image).detection?.panel;
  const badgeRoom = Math.round(image.height * 0.18);
  const width = panel ? Math.min(image.width, panel.x + panel.width + badgeRoom) : Math.round(image.width * 0.42);
  return { x: 0, y: 0, width, height: image.height };
}

function altarsRect(grid: FavoursGrid, image: Raster): Rect {
  return altarsRectForGrid(grid, image);
}

/**
 * Plan the automatic capture from one window image.
 * Runes and Altars stay region scans. The world map path takes the full frame.
 */
export function planAutoScan(
  image: Raster,
  calibration: { expedition: SavedArea | null; altars: SavedArea | null } = { expedition: null, altars: null },
): AutoCapturePlan {
  const probe = probeOf(image);
  const checked = cheapTargetFromImage(
    probe,
    { width: image.width, height: image.height },
    { runeshapeAuto: true, altarsAuto: true, logbookAuto: true },
    calibration,
  );
  if (checked.target === "map") {
    const tooltip = findLogbookTooltip(image);
    return {
      route: tooltip ? "logbook" : "none",
      capture: "full",
      rect: null,
      tooltip,
      grid: null,
      scanImage: image,
      origin: { x: 0, y: 0 },
    };
  }
  if (checked.target === "expedition") {
    const rect = calibration.expedition?.rect ?? runesRect(image);
    return {
      route: "expedition",
      capture: calibration.expedition ? "region" : "full",
      rect,
      tooltip: null,
      grid: null,
      scanImage: cropRaster(image, rect),
      origin: { x: rect.x, y: rect.y },
    };
  }
  if (checked.target === "altars") {
    const chosen = altarsCaptureForFrame(image, calibration.altars);
    // A saved region that misses the Favours chrome is dropped. Search the full frame again.
    const grid = chosen?.grid ?? (calibration.altars ? null : locateFavoursGrid(image));
    if (!grid) {
      return { route: "none", capture: "full", rect: null, tooltip: null, grid: null, scanImage: image, origin: { x: 0, y: 0 } };
    }
    const reused = Boolean(chosen?.reused);
    const rect = chosen?.rect ?? altarsRect(grid, image);
    return {
      route: "altars",
      capture: reused ? "region" : "full",
      rect,
      tooltip: null,
      grid: gridInRegion(grid, rect),
      scanImage: cropRaster(image, rect),
      origin: { x: rect.x, y: rect.y },
    };
  }
  return { route: "none", capture: "probe", rect: null, tooltip: null, grid: null, scanImage: probe, origin: { x: 0, y: 0 } };
}

/** Logbook and Altars draws follow the route. Missing badges are not an Expedition miss. */
export function autoDrawKind(route: string | null, scan: { badges?: Array<{ rumour?: boolean }>; items?: unknown[]; rows?: unknown[] }): "logbook" | "altars" | "expedition" {
  if (route === "logbook") return "logbook";
  if (route === "altars") return "altars";
  if (scan.badges?.some((badge) => badge.rumour)) return "logbook";
  if (Array.isArray(scan.items) && !scan.rows) return "altars";
  return "expedition";
}
