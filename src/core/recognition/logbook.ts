import { rumourBadgeText, matchRumour, RumourEntry, DEFAULT_RUMOURS } from "../rumours.js";
import { placeRumourBadges, RumourRowBox } from "../rumourPlace.js";
import { cropRaster, decodeImage, Raster, Rect, resizeBilinear } from "./image.js";
import { OcrEngine, OcrLine } from "./ocr.js";

export interface LogbookBadge {
  name: string;
  quantity: number;
  priceText: string;
  detail: null;
  tier: "plain";
  low: null;
  high: null;
  trend: null;
  sizePx: number;
  label: null;
  box: Rect;
  anchor: { x: number; y: number };
  recommended: boolean;
  rumour: true;
}

export interface LogbookScanResult {
  found: boolean;
  status: string | null;
  headerText: string;
  rows: Array<{ raw: string; name: string; rank: string | null; description: string | null }>;
  badges: LogbookBadge[];
  elapsedMs: number;
  imageWidth: number;
  imageHeight: number;
  tooltip: Rect | null;
  timings: { detectMs: number; ocrMs: number; matchMs: number; totalMs: number };
}

export function findLogbookTooltip(image: Raster): Rect | null {
  const scale = image.width > 720 ? 720 / image.width : 1;
  const small = scale < 1
    ? resizeBilinear(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
    : image;
  const mask = parchmentMask(small);
  const box = largestParchmentBox(mask, small.width, small.height);
  if (!box) return null;
  const full = {
    x: Math.round(box.x / scale),
    y: Math.round(box.y / scale),
    width: Math.round(box.width / scale),
    height: Math.round(box.height / scale),
  };
  if (full.width < image.width * 0.05 || full.height < image.height * 0.10) return null;
  if (full.width > image.width * 0.22 || full.height > image.height * 0.55) return null;
  const aspect = full.width / Math.max(1, full.height);
  // A 640-wide probe can clip the tooltip foot and push the aspect just past 1.9.
  if (aspect < 0.7 || aspect > 2.15) return null;
  if (medianLuma(image, full) > 190) return null;
  return full;
}

/** Expedition badge size steps, chosen from the screenshot height. */
export function rumourBadgeSizePx(imageHeight: number): number {
  if (imageHeight >= 1400) return 20;
  if (imageHeight >= 1000) return 17;
  if (imageHeight >= 800) return 15;
  return 13;
}

export function findRumourRows(image: Raster, tooltip: Rect, extend = false): RumourRowBox[] {
  const rows: RumourRowBox[] = [];
  const x0 = tooltip.x + Math.round(tooltip.width * 0.12);
  const x1 = tooltip.x + Math.round(tooltip.width * 0.88);
  // Start below the Island Rumours header and continue through the last rumour line.
  const y0 = tooltip.y + Math.round(tooltip.height * 0.40);
  const y1 = Math.min(image.height, tooltip.y + Math.round(tooltip.height * (extend ? 1.06 : 0.98)));
  let start = -1;
  for (let y = y0; y < y1; y++) {
    let dark = 0;
    let samples = 0;
    for (let x = x0; x < x1; x += 2) {
      const i = (y * image.width + x) * 4;
      const lum = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3;
      samples += 1;
      if (lum < 95) dark += 1;
    }
    const ink = samples > 0 && dark / samples > 0.08;
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) {
      if (y - start >= 6) rows.push({ y: start, height: y - start });
      start = -1;
    }
  }
  if (start >= 0 && y1 - start >= 6) rows.push({ y: start, height: y1 - start });
  return rows.slice(0, 6);
}

export async function scanLogbookImage(
  bytes: Buffer,
  ocr: OcrEngine,
  table: RumourEntry[] = DEFAULT_RUMOURS,
  knownTooltip: Rect | null = null,
): Promise<LogbookScanResult> {
  const started = Date.now();
  const image = decodeImage(bytes);
  const detectStarted = Date.now();
  // A known rect is already in this image. Searching again rejects a tooltip
  // that fills a tight crop, which is what the 0.5.5 auto path sent.
  const tooltip = usableTooltip(image, knownTooltip) ?? findLogbookTooltip(image);
  const detectMs = Date.now() - detectStarted;
  if (!tooltip) {
    return emptyLogbook(image, started, detectMs, "Uncharted Waters tooltip not found");
  }
  const ocrStarted = Date.now();
  // The first pass keeps the original tooltip crop so badge rows stay on the OCR lines.
  const cropRect = pad(image, tooltip, 4);
  const crop = cropRaster(image, cropRect);
  const prepared = prepareTooltipOcr(crop);
  const ocrLines = await readTooltipLines(ocr, prepared);
  let ocrMs = Date.now() - ocrStarted;
  const matchStarted = Date.now();
  const lines = ocrLines.map((line) => ({
    raw: line.text.replace(/\s+/g, " ").trim(),
    box: mapOcrBox(line.box, cropRect, prepared.width / Math.max(1, crop.width)),
  })).filter((line) => line.raw);
  let headerText = lines.map((line) => line.raw).join(" ");
  const matched = lines
    .map((line) => ({ raw: line.raw, box: line.box, entry: matchRumour(line.raw, table) }))
    .filter((line) => line.entry && !isRumourHeader(line.raw));
  // A tight tooltip can clip the last short row, including Sulphite. Re-read only then.
  if (matched.length < 3) {
    const extended = pad(image, {
      ...tooltip,
      height: Math.min(image.height - tooltip.y, tooltip.height + Math.round(tooltip.height * 0.08)),
    }, 8);
    const extraStarted = Date.now();
    const extraCrop = cropRaster(image, extended);
    const extraPrepared = prepareTooltipOcr(extraCrop);
    const extraLines = await readTooltipLines(ocr, extraPrepared);
    ocrMs += Date.now() - extraStarted;
    for (const line of extraLines) {
      const raw = line.text.replace(/\s+/g, " ").trim();
      const entry = matchRumour(raw, table);
      if (!raw || !entry || isRumourHeader(raw) || matched.some((row) => row.entry?.id === entry.id)) continue;
      matched.push({
        raw,
        box: mapOcrBox(line.box, extended, extraPrepared.width / Math.max(1, extraCrop.width)),
        entry,
      });
    }
    if (!headerText) headerText = extraLines.map((line) => line.text.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
  }
  if (matched.length < 3) await recoverMissedRumours(image, tooltip, matched, ocr, table);
  if (matched.length < 3) await recoverExpectedSlots(image, tooltip, matched, ocr, table);
  if (matched.length < 3) await recoverLowerRumours(image, tooltip, matched, ocr, table);
  matched.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  if (matched.length > 3) matched.length = 3;
  const looksLikeLogbook = /uncharted|island|rumour|rumor|logbook/i.test(headerText) || matched.length > 0;
  const matchMs = Date.now() - matchStarted;
  if (!looksLikeLogbook || matched.length === 0) {
    return {
      ...emptyLogbook(image, started, detectMs, "Island Rumours were not read"),
      headerText,
      tooltip,
      timings: { detectMs, ocrMs, matchMs, totalMs: Date.now() - started },
    };
  }
  const sizePx = rumourBadgeSizePx(image.height);
  const badgeWidth = Math.min(420, Math.max(200, Math.round(image.width * 0.16)));
  // Each row is that rumour's own OCR line box, so a missed line cannot shift the badges.
  const lineRows = matched.map((line) => ({ y: line.box.y, height: Math.max(8, line.box.height) }));
  const placedRows = placeRumourBadges(tooltip, lineRows, { width: image.width, height: image.height }, badgeWidth, sizePx + 10);
  const badges: LogbookBadge[] = matched.map((line, index) => {
    const entry = line.entry!;
    const place = placedRows[index];
    return {
      name: entry.name,
      quantity: 1,
      priceText: rumourBadgeText(entry),
      detail: null,
      tier: "plain",
      low: null,
      high: null,
      trend: null,
      sizePx,
      label: null,
      box: tooltip,
      anchor: { x: place.x, y: place.y },
      recommended: entry.rank === "S",
      rumour: true,
    };
  });
  return {
    found: true,
    status: null,
    headerText,
    rows: matched.map((line) => ({
      raw: line.raw,
      name: line.entry!.name,
      rank: line.entry!.rank,
      description: line.entry!.description,
    })),
    badges,
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    tooltip,
    timings: { detectMs, ocrMs, matchMs, totalMs: Date.now() - started },
  };
}

/**
 * Whole-tooltip OCR sometimes drops a readable rumour line. Re-read only the
 * ink rows that have no matched line, so a complete tooltip stays one OCR pass.
 */
async function recoverMissedRumours(
  image: Raster,
  tooltip: Rect,
  matched: Array<{ raw: string; box: Rect; entry: RumourEntry | null }>,
  ocr: OcrEngine,
  table: RumourEntry[],
): Promise<void> {
  const ink = findRumourRows(image, tooltip, true);
  if (ink.length <= matched.length && matched.length >= 3) return;
  for (const row of ink) {
    const center = row.y + row.height / 2;
    if (matched.some((line) => Math.abs(line.box.y + line.box.height / 2 - center) <= 16)) continue;
    const rect = {
      x: tooltip.x + 16,
      y: Math.max(0, row.y - 10),
      width: Math.max(8, tooltip.width - 32),
      height: row.height + 20,
    };
    const crop = cropRaster(image, rect);
    let text = (await ocr.recognize(crop, "7")).replace(/\s+/g, " ").trim();
    let entry = matchRumour(text, table);
    if (!entry) {
      // The script rumour line is often read as a single word by the line mode.
      text = (await ocr.recognize(crop, "8")).replace(/\s+/g, " ").trim();
      entry = matchRumour(text, table);
    }
    if (!entry || matched.some((line) => line.entry?.id === entry.id)) continue;
    matched.push({
      raw: text,
      box: { x: rect.x, y: row.y, width: rect.width, height: row.height },
      entry,
    });
  }
}

/** Expected rumour rows follow the fixed spacing of the first readable line. */
async function recoverExpectedSlots(
  image: Raster,
  tooltip: Rect,
  matched: Array<{ raw: string; box: Rect; entry: RumourEntry | null }>,
  ocr: OcrEngine,
  table: RumourEntry[],
): Promise<void> {
  const ink = findRumourRows(image, tooltip, true);
  const spacing = ink.length >= 2
    ? Math.max(12, Math.round((ink[ink.length - 1].y - ink[0].y) / Math.max(1, ink.length - 1)))
    : Math.max(16, Math.round(tooltip.height * 0.16));
  const firstY = ink[0]?.y ?? matched[0]?.box.y ?? tooltip.y + Math.round(tooltip.height * 0.42);
  const slots = Math.max(3, ink.length, matched.length);
  for (let index = 0; index < slots; index++) {
    const y = firstY + index * spacing;
    if (y + 8 > tooltip.y + tooltip.height + Math.round(tooltip.height * 0.08)) break;
    if (matched.some((line) => Math.abs(line.box.y - y) <= spacing * 0.45)) continue;
    // Only re-read a slot that still has rumour ink. An empty slot is not a missing row.
    if (ink.length > 0 && !ink.some((row) => Math.abs(row.y - y) <= spacing * 0.55)) continue;
    const rect = {
      x: tooltip.x + 10,
      y: Math.max(0, y - 6),
      width: Math.max(8, tooltip.width - 20),
      height: Math.min(image.height - Math.max(0, y - 6), spacing + 8),
    };
    const crop = prepareTooltipOcr(cropRaster(image, rect));
    let text = (await ocr.recognize(crop, "7")).replace(/\s+/g, " ").trim();
    let entry = matchRumour(text, table);
    if (!entry) {
      text = (await ocr.recognize(crop, "8")).replace(/\s+/g, " ").trim();
      entry = matchRumour(text, table);
    }
    if (!entry || matched.some((line) => line.entry?.id === entry.id)) continue;
    matched.push({
      raw: text,
      box: { x: rect.x, y, width: rect.width, height: Math.max(8, ink[index]?.height ?? 16) },
      entry,
    });
  }
}

/** A third rumour can sit on the last ink row even when the first OCR pass stopped early. */
async function recoverLowerRumours(
  image: Raster,
  tooltip: Rect,
  matched: Array<{ raw: string; box: Rect; entry: RumourEntry | null }>,
  ocr: OcrEngine,
  table: RumourEntry[],
): Promise<void> {
  const ink = findRumourRows(image, tooltip, true);
  const last = matched.reduce((bottom, line) => Math.max(bottom, line.box.y + line.box.height), tooltip.y);
  for (const row of ink) {
    if (row.y + row.height / 2 <= last + 8) continue;
    const rect = {
      x: tooltip.x + 12,
      y: Math.max(0, row.y - 8),
      width: Math.max(8, tooltip.width - 24),
      height: row.height + 16,
    };
    const crop = cropRaster(image, rect);
    let text = (await ocr.recognize(crop, "7")).replace(/\s+/g, " ").trim();
    let entry = matchRumour(text, table);
    if (!entry) {
      text = (await ocr.recognize(crop, "6")).replace(/\s+/g, " ").trim();
      entry = matchRumour(text, table);
    }
    if (!entry || matched.some((line) => line.entry?.id === entry.id)) continue;
    matched.push({
      raw: text,
      box: { x: rect.x, y: row.y, width: rect.width, height: row.height },
      entry,
    });
  }
}

async function readTooltipLines(ocr: OcrEngine, prepared: Raster): Promise<OcrLine[]> {
  if (ocr.recognizeLines) return ocr.recognizeLines(prepared, "6");
  const text = await ocr.recognize(prepared, "6");
  return text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).map((line, index) => ({
    text: line,
    box: { x: 0, y: index, width: prepared.width, height: 1 },
  }));
}

function mapOcrBox(box: Rect, crop: Rect, scale: number): Rect {
  const factor = scale > 0 ? scale : 1;
  return {
    x: crop.x + box.x / factor,
    y: crop.y + box.y / factor,
    width: box.width / factor,
    height: box.height / factor,
  };
}

function isRumourHeader(text: string): boolean {
  return /island\s+rumou?rs|uncharted\s+waters|use a logbook/i.test(text);
}

/** Prefer OCR line boxes. Fall back to ink rows below the Island Rumours header. */
export function rumourRowsForBadges(image: Raster, tooltip: Rect, ocrBoxes: Rect[]): RumourRowBox[] {
  const usable = ocrBoxes.filter((box) => box.height >= 6 && box.y >= tooltip.y + tooltip.height * 0.38);
  if (usable.length === ocrBoxes.length && usable.length > 0) {
    return usable.map((box) => ({ y: box.y, height: box.height }));
  }
  const ink = findRumourRows(image, tooltip);
  if (ink.length >= ocrBoxes.length) return ink.slice(0, ocrBoxes.length);
  return ocrBoxes.map((box, index) => ink[index] ?? {
    y: box.y,
    height: Math.max(8, box.height),
  });
}

function prepareTooltipOcr(crop: Raster): Raster {
  const scaled = resizeBilinear(crop, crop.width * 2, crop.height * 2);
  let min = 255;
  let max = 0;
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }
  const span = Math.max(1, max - min);
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    const stretched = Math.round(((lum - min) / span) * 255);
    scaled.data[i] = stretched;
    scaled.data[i + 1] = stretched;
    scaled.data[i + 2] = stretched;
  }
  return scaled;
}

function medianLuma(image: Raster, rect: Rect): number {
  const values: number[] = [];
  const x1 = Math.min(image.width, rect.x + rect.width);
  const y1 = Math.min(image.height, rect.y + rect.height);
  for (let y = Math.max(0, rect.y); y < y1; y += 3) {
    for (let x = Math.max(0, rect.x); x < x1; x += 3) {
      const i = (y * image.width + x) * 4;
      values.push((image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3);
    }
  }
  if (!values.length) return 255;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

function parchmentMask(image: Raster): Uint8Array {
  const mask = new Uint8Array(image.width * image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      const lum = (r + g + b) / 3;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum >= 100 && lum <= 185 && spread <= 48 && r + 8 >= b) mask[y * image.width + x] = 1;
    }
  }
  return mask;
}

function largestParchmentBox(mask: Uint8Array, width: number, height: number): Rect | null {
  const seen = new Uint8Array(mask.length);
  let best: Rect | null = null;
  let bestArea = 0;
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let count = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const current = stack.pop()!;
      const x = current % width;
      const y = (current - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neighbors = [current - 1, current + 1, current - width, current + width];
      for (const next of neighbors) {
        if (next < 0 || next >= mask.length || seen[next] || !mask[next]) continue;
        const nx = next % width;
        if (Math.abs(nx - x) > 1) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
    const area = box.width * box.height;
    const fill = count / Math.max(1, area);
    if (fill < 0.35 || area < 400) continue;
    if (area > bestArea) {
      best = box;
      bestArea = area;
    }
  }
  return best;
}

function usableTooltip(image: Raster, known: Rect | null): Rect | null {
  if (!known) return null;
  if (known.width < 24 || known.height < 24) return null;
  if (known.x < 0 || known.y < 0) return null;
  if (known.x + known.width > image.width + 2 || known.y + known.height > image.height + 2) return null;
  return {
    x: Math.max(0, Math.round(known.x)),
    y: Math.max(0, Math.round(known.y)),
    width: Math.min(image.width - Math.max(0, Math.round(known.x)), Math.round(known.width)),
    height: Math.min(image.height - Math.max(0, Math.round(known.y)), Math.round(known.height)),
  };
}

function pad(image: Raster, rect: Rect, amount: number): Rect {
  const x = Math.max(0, rect.x - amount);
  const y = Math.max(0, rect.y - amount);
  return {
    x,
    y,
    width: Math.min(image.width - x, rect.width + amount * 2),
    height: Math.min(image.height - y, rect.height + amount * 2),
  };
}

function emptyLogbook(image: Raster, started: number, detectMs: number, status: string): LogbookScanResult {
  return {
    found: false,
    status,
    headerText: "",
    rows: [],
    badges: [],
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    tooltip: null,
    timings: { detectMs, ocrMs: 0, matchMs: 0, totalMs: Date.now() - started },
  };
}
