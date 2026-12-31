import { cropRaster, decodeImage, Raster, Rect, resizeBilinear } from "./recognition/image.js";
import { detectRuneshapePanelDetailed, expectedPanelRect } from "./recognition/panel.js";
import { findLogbookTooltip } from "./recognition/logbook.js";
import { locateFavoursGrid } from "./recognition/altars/grid.js";
import { favoursConfirmed, favoursCues, strongWorldMap, worldMapCues } from "./windowCues.js";

export type RouteKind = "expedition" | "altars" | "logbook" | "none";

export interface RouteDecision {
  kind: RouteKind;
  atlas: boolean;
  elapsedMs: number;
  reason: string;
}

const CLASSIFY_WIDTH = 640;

/** Cheap signature check used by the automatic watcher and the hotkey router. */
export function classifyRaster(image: Raster): RouteDecision {
  const started = Date.now();
  // Split a dual-monitor frame before the 640-wide downscale. Halving a
  // 640x180 probe leaves each monitor too short for the Runeshape detector.
  if (image.width / Math.max(1, image.height) >= 3) {
    const half = Math.floor(image.width / 2);
    // Split first, then downscale each monitor. A 640-wide dual-monitor probe
    // stays intact, and a full dual-monitor capture still classifies quickly.
    const left = classifyView(prepareHalf(cropRaster(image, { x: 0, y: 0, width: half, height: image.height })));
    const right = classifyView(prepareHalf(cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height })));
    // Atlas or an Uncharted Waters tooltip beats Ritual on the other monitor.
    // Ritual never runs while the Atlas is open.
    if (left.kind === "logbook" || right.kind === "logbook") {
      const hit = left.kind === "logbook" ? left : right;
      return { ...hit, atlas: true, elapsedMs: Date.now() - started };
    }
    if ((left.atlas || right.atlas) && left.kind !== "altars" && right.kind !== "altars") {
      return {
        kind: "none",
        atlas: true,
        elapsedMs: Date.now() - started,
        reason: "Atlas is open without an Uncharted Waters tooltip",
      };
    }
    if (left.kind !== "none") return { ...left, elapsedMs: Date.now() - started };
    if (right.kind !== "none") return { ...right, elapsedMs: Date.now() - started };
    return {
      kind: "none",
      atlas: false,
      elapsedMs: Date.now() - started,
      reason: "No Expedition, Ritual, or Logbook window",
    };
  }
  const decision = classifyView(downscale(image));
  return { ...decision, elapsedMs: Date.now() - started };
}

function downscale(image: Raster): Raster {
  if (image.width <= CLASSIFY_WIDTH) return image;
  // Nearest sampling keeps the classify pass inside the watch budget. The cue
  // checks were scored on both the home dual-monitor shots and the work ultrawide shots.
  const width = CLASSIFY_WIDTH;
  const height = Math.max(1, Math.round(image.height * CLASSIFY_WIDTH / image.width));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcY = Math.min(image.height - 1, Math.floor((y + 0.5) * image.height / height));
    for (let x = 0; x < width; x++) {
      const srcX = Math.min(image.width - 1, Math.floor((x + 0.5) * image.width / width));
      const src = (srcY * image.width + srcX) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = image.data[src];
      data[dst + 1] = image.data[src + 1];
      data[dst + 2] = image.data[src + 2];
      data[dst + 3] = 255;
    }
  }
  return { width, height, data };
}

function prepareHalf(image: Raster): Raster {
  return downscale(image);
}

function classifyView(small: Raster): RouteDecision {
  // The world map is confirmed before any other target. Uncharted Waters is
  // searched only after that confirmation, and Runes and Altars stay skipped.
  const map = worldMapCues(small);
  // A confirmed Favours window beats a backup map hit. WORLD plus the map close button still wins.
  const favoursBeatsMap = map.open && !strongWorldMap(map) && favoursConfirmed(small);
  if (map.open && !favoursBeatsMap) {
    const tooltip = findLogbookTooltip(small);
    if (tooltip) {
      return { kind: "logbook", atlas: true, elapsedMs: 0, reason: `Uncharted Waters tooltip (${map.cues.join(", ")})` };
    }
    return {
      kind: "none",
      atlas: true,
      elapsedMs: 0,
      reason: `Atlas is open without an Uncharted Waters tooltip (${map.cues.join(", ")})`,
    };
  }
  if (runeshapePresent(small)) {
    return { kind: "expedition", atlas: false, elapsedMs: 0, reason: "Runeshape panel" };
  }
  const favours = favoursCues(small);
  if (favours.open) {
    return { kind: "altars", atlas: false, elapsedMs: 0, reason: `Ritual Favours window (${favours.cues.join(", ")})` };
  }
  return { kind: "none", atlas: false, elapsedMs: 0, reason: "No Expedition, Ritual, or Logbook window" };
}

export function classifyImageBytes(bytes: Buffer): RouteDecision {
  return classifyRaster(decodeImage(bytes));
}

function eachView(image: Raster): Raster[] {
  if (image.width / Math.max(1, image.height) < 3) return [image];
  const half = Math.floor(image.width / 2);
  return [
    cropRaster(image, { x: 0, y: 0, width: half, height: image.height }),
    cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height }),
  ];
}

/** Atlas is open when the WORLD banner and its close button agree, or the backup cue replaces a covered piece. */
export function atlasPresent(image: Raster): boolean {
  return worldMapCues(image).open;
}

/**
 * Runeshape Combinations. Geometry is enough. The expected left-book layout is
 * accepted only when that rectangle is parchment, so a bright map floor cannot
 * start an Expedition scan.
 */
export function runeshapePresent(image: Raster): boolean {
  // A dual-monitor 640 probe leaves each monitor about 180px tall. The full
  // detector refuses frames under 240px, so the cheap gate uses parchment and
  // reward-row contrast on the expected left book instead.
  if (image.height < 240 || image.width < 320) return shortRuneshapePresent(image);
  const detected = detectRuneshapePanelDetailed(image);
  // Geometry alone is not enough. The header band still has to look like the book.
  if (detected.detection?.method === "geometry" && detected.detection.headerScore >= 0.28 && detected.detection.rows.length >= 2) return true;
  // One reward row is enough when the book geometry and the parchment header are both strong.
  if (detected.detection?.method === "geometry" && detected.detection.headerScore >= 0.45 && detected.detection.rows.length >= 1) return true;
  const panel = detected.detection?.panel ?? expectedPanelRect(image);
  if (panelParchmentFraction(image, panel) < 0.35) return false;
  if (!detected.detection) return false;
  const tall = detected.detection.rows.some((row) => row.box.height > detected.detection!.panel.height * 0.22);
  return detected.detection.rows.length >= 2 && !tall;
}

function shortRuneshapePresent(image: Raster): boolean {
  const panel = expectedPanelRect(image);
  if (panel.width < 24 || panel.height < 40) return false;
  if (panelParchmentFraction(image, panel) < 0.35) return false;
  let bands = 0;
  let inBand = false;
  const x0 = panel.x + Math.round(panel.width * 0.12);
  const x1 = panel.x + Math.round(panel.width * 0.88);
  for (let y = panel.y + Math.round(panel.height * 0.18); y < panel.y + panel.height - 2; y++) {
    let dark = 0;
    let samples = 0;
    for (let x = x0; x < x1; x += 2) {
      if (x < 0 || x >= image.width || y < 0 || y >= image.height) continue;
      const i = (y * image.width + x) * 4;
      const lum = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      samples += 1;
      if (lum < 90) dark += 1;
    }
    const row = samples > 0 && dark / samples > 0.18;
    if (row && !inBand) bands += 1;
    inBand = row;
  }
  // A single reward row still counts. The parchment gate above keeps map floors out.
  return bands >= 1;
}

/** Atlas WORLD header: a short gold caption in the top band of the game view. */
export function atlasWorldPresent(image: Raster): boolean {
  return eachView(image).some((view) => atlasWorldOnView(view));
}

function atlasWorldOnView(image: Raster): boolean {
  const top = Math.max(8, Math.round(image.height * 0.045));
  const minSpan = Math.max(8, Math.round(image.width * 0.012));
  const maxSpan = Math.max(minSpan + 6, Math.round(image.width * 0.045));
  for (let y = 1; y < top; y++) {
    let start = -1;
    let prev = -2;
    let count = 0;
    const close = (end: number) => {
      const span = end - start;
      const mid = (start + end) / 2 / image.width;
      // WORLD sits in the top centre of the game view. Gold UI on a side monitor
      // or a browser window is outside that band.
      if (count >= 8 && span >= minSpan && span <= maxSpan && mid >= 0.42 && mid <= 0.62) return true;
      return false;
    };
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const gold = r > 150 && g > 110 && b < 100 && r > b + 40;
      if (!gold) continue;
      if (start < 0 || x - prev > 4) {
        if (start >= 0 && close(prev)) return true;
        start = x;
        count = 1;
      } else {
        count += 1;
      }
      prev = x;
    }
    if (start >= 0 && close(prev)) return true;
  }
  // A logbook tooltip can cover most of WORLD and leave only a short gold
  // fragment. That fragment stays inside a narrow top-band cluster.
  return partialWorldCaption(image, top);
}

/**
 * Atlas chrome that stays visible when a tooltip covers WORLD: the ACT tab row
 * under the search field, and the QUESTS button on the right.
 */
export function atlasChromePresent(image: Raster): boolean {
  // QUESTS gold often disappears on a 640-wide dual-monitor probe. The ACT tab
  // row stays readable and is enough when WORLD is covered by a tooltip.
  return eachView(image).some((view) => actTabsPresent(view));
}

function actTabsPresent(image: Raster): boolean {
  const y0 = Math.max(1, Math.round(image.height * 0.035));
  const y1 = Math.min(image.height - 1, Math.round(image.height * 0.09));
  const x0 = Math.round(image.width * 0.28);
  const x1 = Math.round(image.width * 0.72);
  let gold = 0;
  let dark = 0;
  let samples = 0;
  const columns = new Set<number>();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const lum = (r + g + b) / 3;
      samples += 1;
      if (lum < 48) dark += 1;
      if (r > 140 && g > 100 && b < 120 && r > b + 30) {
        gold += 1;
        columns.add(Math.floor((x - x0) / Math.max(1, Math.round(image.width * 0.02))));
      }
    }
  }
  // ACT tabs sit on the dark Atlas header. A bright map can have gold pixels
  // without that dark band or a separated row of tab labels.
  const minGold = Math.max(12, Math.round(image.width * 0.04));
  return samples > 40 && dark / samples > 0.45 && gold >= minGold && columns.size >= 4;
}

function questButtonPresent(image: Raster): boolean {
  const x0 = Math.round(image.width * 0.86);
  const y1 = Math.max(8, Math.round(image.height * 0.08));
  let gold = 0;
  let dark = 0;
  let samples = 0;
  for (let y = 1; y < y1; y++) {
    for (let x = x0; x < image.width - 1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const lum = (r + g + b) / 3;
      samples += 1;
      if (lum < 50) dark += 1;
      if (r > 140 && g > 100 && b < 130 && r > b + 25) gold += 1;
    }
  }
  return samples > 20 && dark / samples > 0.35 && gold >= 4;
}

function partialWorldCaption(image: Raster, top: number): boolean {
  const hits: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < top; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      if (r > 150 && g > 110 && b < 100 && r > b + 40) hits.push({ x, y });
    }
  }
  if (hits.length < 12) return false;
  const limit = Math.max(16, Math.round(image.width * 0.06));
  let best = 0;
  let bestRows = 0;
  for (const hit of hits) {
    const rows = new Set<number>();
    let count = 0;
    const mid = (hit.x + limit / 2) / image.width;
    if (mid < 0.40 || mid > 0.64) continue;
    for (const other of hits) {
      if (other.x < hit.x || other.x > hit.x + limit) continue;
      count += 1;
      rows.add(other.y);
    }
    if (count > best) {
      best = count;
      bestRows = rows.size;
    }
  }
  // Scattered gold from other windows can fill a short run. A covered WORLD
  // caption keeps most of the top-band gold inside that one cluster.
  return best >= 12 && bestRows >= 4 && best / hits.length >= 0.75;
}

function panelParchmentFraction(image: Raster, panel: Rect): number {
  let hit = 0;
  let total = 0;
  const x1 = Math.min(image.width, panel.x + panel.width);
  const y1 = Math.min(image.height, panel.y + panel.height);
  for (let y = Math.max(0, panel.y); y < y1; y += 3) {
    for (let x = Math.max(0, panel.x); x < x1; x += 3) {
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

/**
 * Ritual Favours is a dark grid of item cells. This check stays on a downscaled
 * image and does not run the full icon matcher.
 */
export function ritualSignature(image: Raster): boolean {
  return favoursCues(image).open;
}

function ritualSignatureLegacy(image: Raster): boolean {
  const band = favoursTitleBand(image);
  if (!band) return false;
  const width = image.width;
  const height = image.height;
  let dark = 0;
  let samples = 0;
  const x0 = Math.max(0, band.x - Math.round(width * 0.04));
  const x1 = Math.min(width, band.x + band.width + Math.round(width * 0.08));
  const y0 = Math.min(height - 1, band.y + Math.round(height * 0.04));
  const y1 = Math.min(height, band.y + Math.round(height * 0.38));
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 4;
      const lum = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      samples += 1;
      if (lum < 42) dark += 1;
    }
  }
  if (!(samples > 30 && dark / samples > 0.35)) return false;
  // A dark browser or chat can share the gold title colours. Favours cells
  // repeat as a row of bordered squares under that title.
  // A Windows probe is smoothed by DrawImage, so the edge cut is lower on a
  // short frame. The title and the dark cell band still have to be present.
  return favoursCellsPresent(image, band);
}

function favoursCellsPresent(image: Raster, band: { x: number; y: number; width: number }): boolean {
  const y0 = Math.min(image.height - 2, band.y + Math.round(image.height * 0.06));
  const y1 = Math.min(image.height - 1, band.y + Math.round(image.height * 0.55));
  const x0 = Math.max(1, band.x - Math.round(image.width * 0.16));
  const x1 = Math.min(image.width - 1, band.x + band.width + Math.round(image.width * 0.22));
  if (y1 - y0 < 8 || x1 - x0 < 16) return false;
  const colEdge = new Array<number>(image.width).fill(0);
  const rows = Math.max(1, Math.floor((y1 - y0) / 2));
  const edgeCut = image.height < 400 ? 12 : 28;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const j = (y * image.width + x - 1) * 4;
      const lum = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      const prev = (image.data[j] + image.data[j + 1] + image.data[j + 2]) / 3;
      if (Math.abs(lum - prev) > edgeCut) colEdge[x] += 1;
    }
  }
  let strong = 0;
  for (let x = x0; x < x1; x++) if (colEdge[x] > rows / 4) strong += 1;
  return strong >= 4;
}

function favoursTitleBand(image: Raster): { x: number; y: number; width: number } | null {
  const y0 = Math.round(image.height * 0.08);
  const y1 = Math.round(image.height * 0.24);
  const minSpan = Math.round(image.width * 0.05);
  const maxSpan = Math.round(image.width * 0.11);
  for (let y = y0; y < y1; y += 1) {
    let start = -1;
    let prev = -2;
    let count = 0;
    const consider = (end: number) => {
      const span = end - start;
      if (count >= 10 && span >= minSpan && span <= maxSpan) return { x: start, y, width: span };
      return null;
    };
    for (let x = Math.round(image.width * 0.12); x < Math.round(image.width * 0.72); x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const gold = r > 150 && g > 90 && g < 210 && b < 120 && r > b + 35;
      if (!gold) continue;
      if (start < 0 || x - prev > 6) {
        if (start >= 0) {
          const hit = consider(prev);
          if (hit) return hit;
        }
        start = x;
        count = 1;
      } else {
        count += 1;
      }
      prev = x;
    }
    if (start >= 0) {
      const hit = consider(prev);
      if (hit) return hit;
    }
  }
  return null;
}

export function contentHash(image: Raster): string {
  return windowSignature(image, "none");
}

/**
 * Signature of the open window only. The animated world behind the panel and
 * the price overlay beside it are left out, so an unchanged window keeps the
 * same hash after the badges are drawn.
 */
export function windowSignature(image: Raster, kind: RouteKind): string {
  if (image.width / Math.max(1, image.height) >= 3) {
    const half = Math.floor(image.width / 2);
    const left = prepareHalf(cropRaster(image, { x: 0, y: 0, width: half, height: image.height }));
    const right = prepareHalf(cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height }));
    const leftKind = classifyView(left).kind;
    if (leftKind === kind && kind !== "none") return hashRegion(left, kind);
    const rightKind = classifyView(right).kind;
    if (rightKind === kind && kind !== "none") return hashRegion(right, kind);
  }
  return hashRegion(image, kind);
}

function hashRegion(image: Raster, kind: RouteKind): string {
  const region = signatureRegion(image, kind);
  let hash = 2166136261;
  const stepX = Math.max(1, Math.floor(region.width / 24));
  const stepY = Math.max(1, Math.floor(region.height / 16));
  for (let y = region.y; y < region.y + region.height; y += stepY) {
    for (let x = region.x; x < region.x + region.width; x += stepX) {
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
      const i = (y * image.width + x) * 4;
      // Quantize so overlay anti-aliasing and small animation inside the
      // window do not look like a content change.
      hash ^= image.data[i] >> 3;
      hash = Math.imul(hash, 16777619);
      hash ^= image.data[i + 1] >> 3;
      hash = Math.imul(hash, 16777619);
      hash ^= image.data[i + 2] >> 3;
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(16);
}

function signatureRegion(image: Raster, kind: RouteKind): Rect {
  if (kind === "expedition") {
    const detected = detectRuneshapePanelDetailed(image).detection;
    if (detected) return inset(detected.panel, image);
    return inset(expectedPanelRect(image), image);
  }
  if (kind === "logbook") {
    const tooltip = findLogbookTooltip(image);
    if (tooltip) return inset(tooltip, image);
  }
  if (kind === "altars") {
    const grid = locateFavoursGrid(image);
    if (grid) {
      return inset({
        x: Math.round(grid.x),
        y: Math.round(grid.y),
        width: Math.round(grid.columns * grid.cell),
        height: Math.round(grid.rows * grid.cell),
      }, image);
    }
  }
  return {
    x: 0,
    y: 0,
    width: Math.max(1, Math.round(image.width * 0.42)),
    height: Math.max(1, Math.round(image.height * 0.7)),
  };
}

function inset(rect: Rect, image: Raster): Rect {
  const padX = Math.max(2, Math.round(rect.width * 0.08));
  const padY = Math.max(2, Math.round(rect.height * 0.08));
  const x = Math.max(0, rect.x + padX);
  const y = Math.max(0, rect.y + padY);
  return {
    x,
    y,
    width: Math.max(1, Math.min(image.width - x, rect.width - padX * 2)),
    height: Math.max(1, Math.min(image.height - y, rect.height - padY * 2)),
  };
}

export interface WatchState {
  misses: number;
  lastHash: string | null;
  lastKind: RouteKind;
  showing: boolean;
}

export function nextWatchState(state: WatchState, decision: RouteDecision, hash: string): WatchState & { action: "scan" | "hide" | "keep" | "idle" } {
  if (decision.kind === "none") {
    const misses = state.misses + 1;
    if (state.showing && misses >= 2) {
      return { misses, lastHash: null, lastKind: "none", showing: false, action: "hide" };
    }
    return { ...state, misses, action: state.showing ? "keep" : "idle" };
  }
  if (state.showing && state.lastHash === hash && state.lastKind === decision.kind) {
    return { ...state, misses: 0, action: "keep" };
  }
  return { misses: 0, lastHash: hash, lastKind: decision.kind, showing: true, action: "scan" };
}
