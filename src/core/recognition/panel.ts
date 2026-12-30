import { luminance, Raster, Rect } from "./image.js";

export interface PanelDetection {
  panel: Rect;
  header: Rect;
  rows: RewardBand[];
  headerScore: number;
  method: "geometry" | "expected";
}

export interface RewardBand {
  box: Rect;
  textBox: Rect;
  twoLine: boolean;
}

export interface PanelDetectResult {
  detection: PanelDetection | null;
  stage: string;
}

/**
 * Path of Exile scales this book with window height and anchors it to the left edge.
 * Edges and reward rows are found from contrast inside the capture, not from fixed brightness.
 */
export function detectRuneshapePanel(image: Raster): PanelDetection | null {
  return detectRuneshapePanelDetailed(image).detection;
}

export function detectRuneshapePanelDetailed(image: Raster): PanelDetectResult {
  const geometric = detectByContrast(image);
  if (geometric.detection) return geometric;
  const expected = detectExpectedPanel(image);
  if (expected.detection) return expected;
  return { detection: null, stage: geometric.stage };
}

export function expectedPanelRect(image: Raster): Rect {
  const left = Math.max(0, Math.round(image.height * 0.042));
  const top = Math.max(0, Math.round(image.height * 0.068));
  const width = Math.round(image.height * 0.50);
  const height = Math.round(image.height * 0.62);
  return {
    x: left,
    y: top,
    width: Math.min(width, Math.max(0, image.width - left)),
    height: Math.min(height, Math.max(0, image.height - top)),
  };
}

function detectByContrast(image: Raster): PanelDetectResult {
  const { width, height } = image;
  if (width < 320 || height < 240) return { detection: null, stage: "image-too-small" };

  const leftEdge = findLeftEdge(image);
  if (leftEdge == null) return { detection: null, stage: "left-edge" };
  const rightEdge = findRightEdge(image, leftEdge);
  if (rightEdge == null) return { detection: null, stage: "right-edge" };
  const left = leftEdge;
  const right = rightEdge;
  const panelWidth = right - left;
  const widthOverHeight = panelWidth / height;
  if (widthOverHeight < 0.40 || widthOverHeight > 0.64) return { detection: null, stage: "panel-width" };
  if (left / height > 0.16) return { detection: null, stage: "panel-left" };
  if (right / height < 0.42 || right / height > 0.66) return { detection: null, stage: "panel-right" };

  const topEdge = findTopEdge(image, left, right);
  if (topEdge == null) return { detection: null, stage: "top-edge" };
  const bottomEdge = findBottomEdge(image, left, right, topEdge);
  if (bottomEdge == null) return { detection: null, stage: "bottom-edge" };
  if (bottomEdge - topEdge < height * 0.28) return { detection: null, stage: "panel-height" };

  const panel: Rect = { x: left, y: topEdge, width: panelWidth, height: bottomEdge - topEdge };
  return finishPanel(image, panel, "geometry");
}

function detectExpectedPanel(image: Raster): PanelDetectResult {
  if (image.width < 320 || image.height < 240) return { detection: null, stage: "image-too-small" };
  const panel = expectedPanelRect(image);
  if (panel.width < 40 || panel.height < 40) return { detection: null, stage: "expected-rows" };
  return finishPanel(image, panel, "expected");
}

function finishPanel(image: Raster, panel: Rect, method: PanelDetection["method"]): PanelDetectResult {
  const header: Rect = {
    x: panel.x + Math.round(panel.width * 0.08),
    y: panel.y + Math.round(image.height * 0.008),
    width: Math.round(panel.width * 0.84),
    height: Math.max(12, Math.round(image.height * 0.055)),
  };
  const headerScore = parchmentFraction(image, header, panel);
  if (headerScore < 0.12) return { detection: null, stage: method === "expected" ? "expected-header" : "header-parchment" };
  // The expected layout is a fallback. A bright map floor can pass the relative
  // luminance check, so require the book rectangle to actually be parchment.
  if (method === "expected" && panelParchmentColor(image, panel) < 0.25) {
    return { detection: null, stage: "expected-parchment" };
  }
  const rows = findRewardBands(image, panel);
  if (rows.length === 0) return { detection: null, stage: method === "expected" ? "expected-rows" : "reward-rows" };
  if (method === "expected" && (rows.length < 2 || rows.some((row) => row.box.height > panel.height * 0.22))) {
    return { detection: null, stage: "expected-rows" };
  }
  return { detection: { panel, header, rows, headerScore, method }, stage: method };
}

function findLeftEdge(image: Raster): number | null {
  const { height } = image;
  const y0 = Math.round(height * 0.14);
  const y1 = Math.round(height * 0.42);
  const limit = Math.min(image.width - 2, Math.round(height * 0.18));
  const medians = columnMedians(image, 0, limit + 8, y0, y1);
  const margin = percentile(medians.slice(0, Math.max(4, Math.round(height * 0.02))), 0.4);
  const interior = percentile(medians.slice(Math.round(limit * 0.35)), 0.7);
  if (interior - margin < 12) return null;
  const rise = margin + Math.max(10, (interior - margin) * 0.38);
  for (let x = 0; x < limit; x++) {
    if (medians[x] >= rise && medians[Math.min(medians.length - 1, x + 6)] >= rise) {
      let edge = x;
      const floor = margin + Math.max(6, (interior - margin) * 0.22);
      while (edge > 0 && medians[edge - 1] >= floor) edge -= 1;
      return edge;
    }
  }
  return null;
}

function findRightEdge(image: Raster, left: number): number | null {
  const { height, width } = image;
  const y0 = Math.round(height * 0.16);
  const y1 = Math.round(height * 0.42);
  const start = Math.min(width - 3, left + Math.round(height * 0.38));
  const end = Math.min(width - 2, left + Math.round(height * 0.70));
  const interior = percentile(columnMedians(image, left + 8, Math.max(left + 9, start), y0, y1), 0.55);
  const outside = percentile(
    columnMedians(image, Math.min(width - 2, end), Math.min(width - 1, end + Math.round(height * 0.04)), y0, y1),
    0.4,
  );
  if (interior - outside < 12) return null;
  const recent: number[] = [];
  let lastBright = start;
  const ahead = Math.max(10, Math.round(height * 0.02));
  for (let x = start; x <= end; x++) {
    const median = columnMedian(image, x, y0, y1);
    const panelLevel = recent.length ? percentile(recent, 0.5) : interior;
    const drop = Math.max(outside + 10, panelLevel * 0.56);
    if (median >= drop) {
      lastBright = x;
      recent.push(median);
      if (recent.length > 8) recent.shift();
      continue;
    }
    if (x <= lastBright + 1) continue;
    const recover = Math.max(drop + 12, panelLevel * 0.74);
    let recovered = false;
    for (let look = x + 1; look <= Math.min(width - 1, x + ahead); look++) {
      if (columnMedian(image, look, y0, y1) >= recover) {
        recovered = true;
        break;
      }
    }
    if (!recovered) return lastBright + 1;
  }
  return lastBright > start ? lastBright + 1 : null;
}

function findTopEdge(image: Raster, left: number, right: number): number | null {
  const limit = Math.round(image.height * 0.22);
  const x0 = left + Math.round((right - left) * 0.2);
  const x1 = right - Math.round((right - left) * 0.15);
  const medians = rowMedians(image, 0, limit, x0, x1);
  const margin = percentile(medians.slice(0, Math.max(3, Math.round(image.height * 0.02))), 0.4);
  const interior = percentile(medians.slice(Math.round(limit * 0.45)), 0.7);
  if (interior - margin < 10) return null;
  const rise = margin + Math.max(8, (interior - margin) * 0.32);
  for (let y = 0; y < limit; y++) {
    if (medians[y] >= rise) return y;
  }
  return null;
}

function findBottomEdge(image: Raster, left: number, right: number, top: number): number | null {
  const x0 = left + Math.round((right - left) * 0.18);
  const x1 = right - Math.round((right - left) * 0.12);
  const sampleTop = Math.min(image.height - 1, top + Math.round(image.height * 0.18));
  const sampleBottom = Math.min(image.height - 1, top + Math.round(image.height * 0.48));
  const interior = percentile(rowMedians(image, sampleTop, sampleBottom, x0, x1), 0.55);
  const belowTop = Math.min(image.height - 1, top + Math.round(image.height * 0.74));
  const belowBottom = Math.min(image.height - 1, belowTop + Math.round(image.height * 0.08));
  const outside = percentile(rowMedians(image, belowTop, Math.max(belowTop, belowBottom), x0, x1), 0.4);
  if (interior - outside < 10) return null;
  const floor = outside + Math.max(10, (interior - outside) * 0.34);
  let last = top;
  let darkRun = 0;
  const start = Math.min(image.height - 1, top + Math.round(image.height * 0.2));
  for (let y = start; y < image.height; y++) {
    if (rowMedian(image, y, x0, x1) >= floor) {
      last = y;
      darkRun = 0;
    } else {
      darkRun += 1;
      if (darkRun >= Math.max(4, Math.round(image.height * 0.012)) && last > top) return last + 1;
    }
  }
  return last > top ? last + 1 : null;
}

export function findRewardBands(image: Raster, panel: Rect): RewardBand[] {
  // 0.048 of the window height started inside the first reward row on a long
  // 1080p list, so that row was clipped and dropped. The title sits above 0.03.
  const headerBottom = panel.y + Math.round(image.height * 0.028);
  const searchBottom = Math.min(image.height - 1, panel.y + panel.height - Math.round(image.height * 0.02));
  const x0 = panel.x + Math.round(panel.width * 0.22);
  const x1 = Math.min(image.width - 1, panel.x + Math.round(panel.width * 0.9));
  if (x1 <= x0 || searchBottom <= headerBottom) return [];
  const rowValues: number[] = [];
  for (let y = headerBottom; y <= searchBottom; y++) rowValues.push(rowMedian(image, y, x0, x1));
  const gap = percentile(rowValues, 0.12);
  const peak = percentile(rowValues, 0.93);
  if (peak - gap < 16) return [];
  const threshold = gap + (peak - gap) * 0.42;
  const bright: boolean[] = [];
  for (let y = headerBottom; y <= searchBottom; y++) {
    bright[y] = rowMedian(image, y, x0, x1) >= threshold || brightFraction(image, y, x0, x1, threshold) >= 0.4;
  }

  const raw: Array<{ y0: number; y1: number }> = [];
  let y = headerBottom;
  while (y <= searchBottom) {
    if (!bright[y]) {
      y += 1;
      continue;
    }
    const y0 = y;
    while (y <= searchBottom && bright[y]) y += 1;
    raw.push({ y0, y1: y - 1 });
  }

  const merged: Array<{ y0: number; y1: number }> = [];
  const joinGap = Math.max(2, Math.round(image.height * 0.0045));
  const twoLineMax = Math.round(image.height * 0.085);
  for (const band of raw) {
    const prev = merged[merged.length - 1];
    const gapRows = prev ? band.y0 - prev.y1 : 99;
    const combined = prev ? band.y1 - prev.y0 + 1 : 0;
    if (prev && gapRows <= joinGap && combined <= twoLineMax) prev.y1 = band.y1;
    else merged.push({ ...band });
  }

  const expected = Math.max(10, image.height * 0.036);
  const kept = mergeIconRows(image, panel, merged.filter((band) => {
    const h = band.y1 - band.y0 + 1;
    const clipped = band.y1 >= panel.y + panel.height - Math.round(image.height * 0.012);
    if (h < expected * 0.62) return false;
    if (clipped && h < expected * 0.85) return false;
    return true;
  }));

  const singles = kept
    .map((band) => band.y1 - band.y0 + 1)
    .filter((h) => h < expected * 1.45)
    .sort((a, b) => a - b);
  const singleHeight = singles.length ? singles[Math.floor(singles.length / 2)] : expected;

  return kept.map((band) => {
    const height = band.y1 - band.y0 + 1;
    const twoLine = height >= singleHeight * 1.5;
    const textTop = twoLine ? band.y0 + Math.floor(height * 0.48) : band.y0;
    const textLeftFrac = twoLine ? 0.42 : 0.3;
    const textLeft = panel.x + Math.round(panel.width * textLeftFrac);
    // Reward text is right-aligned. A fixed 0.935 cutoff clipped the last letters
    // of names such as "Exalted Orb". Crop to the ink instead, and stop before
    // the panel border so OCR does not read the frame as extra characters.
    const textRight = rewardTextRight(image, panel, textTop, band.y1, textLeft);
    const textBox: Rect = {
      x: textLeft,
      y: textTop,
      width: Math.max(8, textRight - textLeft),
      height: band.y1 - textTop + 1,
    };
    return {
      box: { x: panel.x, y: band.y0, width: panel.width, height },
      textBox,
      twoLine,
    };
  });
}

/** A wrapped reward puts rune icons on the first line and the name on the second. */
function mergeIconRows(image: Raster, panel: Rect, bands: Array<{ y0: number; y1: number }>): Array<{ y0: number; y1: number }> {
  const merged: Array<{ y0: number; y1: number }> = [];
  const maxGap = Math.max(4, Math.round(image.height * 0.014));
  for (let index = 0; index < bands.length; index++) {
    const band = bands[index];
    const next = bands[index + 1];
    if (next && next.y0 - band.y1 <= maxGap && rightTextFraction(image, panel, band) < 0.008 && rightTextFraction(image, panel, next) >= 0.012) {
      merged.push({ y0: band.y0, y1: next.y1 });
      index += 1;
      continue;
    }
    merged.push({ ...band });
  }
  return merged;
}

function rightTextFraction(image: Raster, panel: Rect, band: { y0: number; y1: number }): number {
  const x0 = panel.x + Math.round(panel.width * 0.42);
  const x1 = Math.min(image.width - 1, panel.x + Math.round(panel.width * 0.92));
  let dark = 0;
  let total = 0;
  for (let y = band.y0; y <= band.y1; y++) {
    for (let x = x0; x <= x1; x += 2) {
      total += 1;
      if (luminance(image, x, y) < 90) dark += 1;
    }
  }
  return total ? dark / total : 0;
}

function columnMedians(image: Raster, x0: number, x1: number, y0: number, y1: number): number[] {
  const values: number[] = [];
  for (let x = x0; x <= x1; x++) values.push(columnMedian(image, x, y0, y1));
  return values;
}

function rowMedians(image: Raster, y0: number, y1: number, x0: number, x1: number): number[] {
  const values: number[] = [];
  for (let y = y0; y <= y1; y++) values.push(rowMedian(image, y, x0, x1));
  return values;
}

function columnMedian(image: Raster, x: number, y0: number, y1: number): number {
  const values: number[] = [];
  const step = Math.max(1, Math.floor((y1 - y0) / 40));
  for (let y = y0; y <= y1; y += step) values.push(luminance(image, x, y));
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function rowMedian(image: Raster, y: number, x0: number, x1: number): number {
  const values: number[] = [];
  const step = Math.max(1, Math.floor((x1 - x0) / 40));
  for (let x = x0; x <= x1; x += step) values.push(luminance(image, x, y));
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function brightFraction(image: Raster, y: number, x0: number, x1: number, threshold: number): number {
  let bright = 0;
  let total = 0;
  for (let x = x0; x <= x1; x += 2) {
    total += 1;
    if (luminance(image, x, y) >= threshold) bright += 1;
  }
  return total ? bright / total : 0;
}

function rewardTextRight(image: Raster, panel: Rect, y0: number, y1: number, textLeft: number): number {
  const panelRight = panel.x + panel.width;
  const start = Math.max(textLeft, panel.x + Math.round(panel.width * 0.34));
  const top = Math.max(0, y0);
  const bottom = Math.min(image.height - 1, y1);
  const height = Math.max(1, bottom - top + 1);
  if (panelRight - 4 <= start || bottom < top) return Math.max(textLeft + 8, panelRight - 4);
  const background = rowMedian(image, Math.round((top + bottom) / 2), start, panelRight - 2);
  let border = panelRight - 2;
  for (let x = panelRight - 1; x >= panelRight - Math.max(8, Math.round(panel.width * 0.04)); x--) {
    let dark = 0;
    for (let y = top; y <= bottom; y++) {
      if (luminance(image, x, y) <= background - 22) dark += 1;
    }
    // The panel frame is a dark vertical stroke. Stop the crop before it.
    if (dark >= height * 0.55) border = x;
  }
  let last = start;
  for (let x = start; x < border - 1; x++) {
    let dark = 0;
    for (let y = top; y <= bottom; y++) {
      if (luminance(image, x, y) <= background - 28) dark += 1;
    }
    if (dark >= 2 && dark < height * 0.72) last = x;
  }
  const padded = Math.min(border - 1, last + 3);
  if (last <= start + 4) return Math.max(textLeft + 8, border - 1);
  return padded;
}

function panelParchmentColor(image: Raster, panel: Rect): number {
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

function parchmentFraction(image: Raster, rect: Rect, panel: Rect): number {
  const samples: number[] = [];
  const x1 = Math.min(image.width - 1, panel.x + panel.width);
  const y1 = Math.min(image.height - 1, panel.y + Math.round(panel.height * 0.35));
  for (let y = Math.max(0, panel.y); y < y1; y += 3) {
    for (let x = Math.max(0, panel.x); x < x1; x += 3) samples.push(luminance(image, x, y));
  }
  const floor = percentile(samples, 0.35);
  let hit = 0;
  let total = 0;
  const hx1 = Math.min(image.width - 1, rect.x + rect.width);
  const hy1 = Math.min(image.height - 1, rect.y + rect.height);
  for (let y = Math.max(0, rect.y); y < hy1; y += 2) {
    for (let x = Math.max(0, rect.x); x < hx1; x += 2) {
      total += 1;
      if (luminance(image, x, y) >= floor) hit += 1;
    }
  }
  return total ? hit / total : 0;
}

function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.min(sorted.length - 1, Math.round((sorted.length - 1) * fraction)));
  return sorted[index] ?? 0;
}
