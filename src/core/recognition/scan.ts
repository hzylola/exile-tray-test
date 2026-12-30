import { badgeFontPx, DisplayCurrency, trendMark, TrendMark } from "../prices/displayCurrency.js";
import { PriceLine } from "../prices/types.js";
import { cropRaster, decodeImage, prepareDarkOcrImage, prepareOcrImage, Raster, Rect } from "./image.js";
import { formatMatchedPrice, matchPriceName, PriceEnd, ratesForLines } from "./matchPrice.js";
import { createOcrPool, createTesseractEngine, OcrEngine } from "./ocr.js";
import { detectRuneshapePanelDetailed, expectedPanelRect, findRewardBands, PanelDetection } from "./panel.js";
import { headerLooksLikeRuneshape, parseRewardLine, rewardLabel } from "./parseReward.js";

export interface ScanBadge {
  name: string;
  quantity: number;
  priceText: string;
  detail: string | null;
  tier: "plain" | "exalted" | "chaos" | "divine";
  low: PriceEnd | null;
  high: PriceEnd | null;
  trend: TrendMark | null;
  sizePx: number;
  label: "no-data" | "not-tradeable" | null;
  box: Rect;
  anchor: { x: number; y: number };
  recommended?: boolean;
}

export const NO_DATA_LABEL = "No poe.ninja data";
export const NOT_TRADEABLE_LABEL = "Not tradeable";

export function isPricedBadge(badge: { priceText: string; label?: string | null }): boolean {
  return !badge.label && badge.priceText !== "?" && badge.priceText !== NO_DATA_LABEL && badge.priceText !== NOT_TRADEABLE_LABEL;
}

export interface ScanRow {
  raw: string;
  cleaned: string;
  quantity: number;
  name: string;
  tradeable: boolean;
  matchedName: string | null;
  priceText: string | null;
  detail: string | null;
  unpricedReason: string | null;
  box: Rect;
  textBox: Rect;
}

export interface ScanTimings {
  decodeMs: number;
  detectMs: number;
  headerMs: number;
  rowOcrMs: number;
  matchMs: number;
  totalMs: number;
}

export interface ScanResult {
  found: boolean;
  status: string | null;
  headerText: string;
  headerVerified: boolean;
  panel: Rect | null;
  rows: ScanRow[];
  badges: ScanBadge[];
  elapsedMs: number;
  imageWidth: number;
  imageHeight: number;
  failureStage: string | null;
  detectionMethod: string | null;
  timings: ScanTimings;
}

export interface ScanRowAnchor {
  index: number;
  x: number;
  y: number;
}

export type ScanProgress =
  | {
    type: "rows";
    imageWidth: number;
    imageHeight: number;
    anchors: ScanRowAnchor[];
  }
  | {
    type: "row";
    index: number;
    row: ScanRow;
    badge: ScanBadge | null;
  };

export interface ScanOptions {
  prices: PriceLine[];
  ocr?: OcrEngine;
  displayCurrency?: DisplayCurrency;
  onProgress?: (progress: ScanProgress) => void;
}

/**
 * Local reward scan. This function only reads the supplied image and the
 * already-cached price lines. It does not download prices.
 */
export async function scanRuneshapeImage(bytes: Buffer, options: ScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const decodeStarted = Date.now();
  const image = decodeImage(bytes);
  const decodeMs = Date.now() - decodeStarted;
  const ocr = options.ocr ?? createOcrPool(3, createTesseractEngine());
  const detectStarted = Date.now();
  const detected = detectRuneshapePanelDetailed(image);
  let detection = detected.detection;
  let failureStage = detected.detection ? null : detected.stage;
  let headerText = "";
  let headerMs = 0;
  if (detection?.method === "expected") {
    const headerStarted = Date.now();
    headerText = await readHeader(ocr, image, detection.header);
    headerMs += Date.now() - headerStarted;
    if (!headerLooksLikeRuneshape(headerText)) {
      detection = null;
      failureStage = "expected-header";
    }
  }
  if (!detection) {
    const headerStarted = Date.now();
    const fallback = await detectByHeaderOcr(image, ocr);
    headerMs += Date.now() - headerStarted;
    if (fallback) detection = fallback;
  }
  const detectMs = Date.now() - detectStarted - headerMs;
  if (!detection) {
    return emptyResult(image, started, "Runeshape panel not found", failureStage ?? "not-found", {
      decodeMs,
      detectMs,
      headerMs,
      rowOcrMs: 0,
      matchMs: 0,
      totalMs: Date.now() - started,
    });
  }

  // Geometry locates the panel from contrast. The header still has to agree,
  // otherwise a bright map rectangle can be read as Runeshape.
  if (detection.method === "geometry" && detection.headerScore < 0.28 && !headerText) {
    const headerStarted = Date.now();
    headerText = await readHeader(ocr, image, detection.header);
    headerMs += Date.now() - headerStarted;
  }
  const headerVerified = headerLooksLikeRuneshape(headerText) || detection.headerScore >= 0.28;
  if (detection.method === "geometry" && !headerVerified) {
    return emptyResult(image, started, "Runeshape panel not found", "geometry-header", {
      decodeMs,
      detectMs,
      headerMs,
      rowOcrMs: 0,
      matchMs: 0,
      totalMs: Date.now() - started,
    });
  }

  const rates = ratesForLines(options.prices);
  const currency = options.displayCurrency ?? "ecd";
  options.onProgress?.({
    type: "rows",
    imageWidth: image.width,
    imageHeight: image.height,
    anchors: detection.rows.map((band, index) => ({
      index,
      x: detection.panel.x + detection.panel.width + Math.round(image.height * 0.012),
      y: band.textBox.y + Math.round(band.textBox.height / 2),
    })),
  });

  const rows: ScanRow[] = new Array(detection.rows.length);
  const badges: ScanBadge[] = [];
  const rowStarted = Date.now();
  let matchMs = 0;
  await Promise.all(detection.rows.map(async (band, index) => {
    const raw = await readRewardText(ocr, image, band.textBox, options.prices);
    const matchStarted = Date.now();
    const pricedRow = priceRewardRow(raw, band, detection, image, options.prices, currency, rates);
    matchMs += Date.now() - matchStarted;
    rows[index] = pricedRow.row;
    if (pricedRow.badge) badges.push(pricedRow.badge);
    options.onProgress?.({ type: "row", index, row: pricedRow.row, badge: pricedRow.badge });
  }));
  const rowOcrMs = Date.now() - rowStarted - matchMs;
  badges.sort((left, right) => left.anchor.y - right.anchor.y);
  return {
    found: true,
    status: badges.length ? null : "No priced rewards on this panel",
    headerText,
    headerVerified,
    panel: detection.panel,
    rows,
    badges,
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    failureStage: null,
    detectionMethod: detection.method,
    timings: {
      decodeMs,
      detectMs,
      headerMs,
      rowOcrMs,
      matchMs,
      totalMs: Date.now() - started,
    },
  };
}

export function scanUsesNetwork(): false {
  return false;
}

function priceRewardRow(
  raw: string,
  band: { box: Rect; textBox: Rect },
  detection: PanelDetection,
  image: Raster,
  prices: PriceLine[],
  currency: DisplayCurrency,
  rates: ReturnType<typeof ratesForLines>,
): { row: ScanRow; badge: ScanBadge | null } {
  const parsed = parseRewardLine(raw);
  const row: ScanRow = {
    raw,
    cleaned: parsed.cleaned,
    quantity: parsed.quantity,
    name: parsed.name,
    tradeable: parsed.tradeable,
    matchedName: null,
    priceText: null,
    detail: null,
    unpricedReason: null,
    box: band.box,
    textBox: band.textBox,
  };
  const knownLabel = rewardLabel(`${raw} ${parsed.cleaned}`) ?? (parsed.skipReason === "not-tradeable" || parsed.skipReason === "no-data" ? parsed.skipReason : null);
  if (knownLabel || !parsed.tradeable) {
    const label = knownLabel ?? "no-data";
    row.unpricedReason = label === "not-tradeable" ? "not tradeable" : parsed.cleaned ? "no poe.ninja data" : "unreadable";
    row.priceText = label === "not-tradeable" ? NOT_TRADEABLE_LABEL : NO_DATA_LABEL;
    return {
      row,
      badge: makeBadge(parsed.name || parsed.cleaned, parsed.quantity, row.priceText, null, "plain", null, null, null, 12, label, band, detection, image),
    };
  }
  const match = matchPriceName(parsed.name, prices);
  const formatted = formatMatchedPrice(match, parsed.quantity, currency, rates);
  if (formatted && match.kind !== "none") {
    row.matchedName = match.line?.name ?? (match.kind === "range" ? rangeBaseName(match.lines) : null);
    row.priceText = formatted.text;
    row.detail = formatted.detail;
    const single = match.kind !== "range" && formatted.low == null && formatted.high == null;
    const total = single && match.line ? rowTotal(match.line, parsed.quantity) : null;
    return {
      row,
      badge: makeBadge(
        row.matchedName ?? parsed.name,
        parsed.quantity,
        formatted.text,
        formatted.detail,
        formatted.tier,
        formatted.low,
        formatted.high,
        single ? trendMark(match.line?.changePercent) : null,
        single && total ? badgeFontPx(total.chaos, total.divine, rates.chaosPerDivine) : 13,
        null,
        band,
        detection,
        image,
      ),
    };
  }
  row.unpricedReason = match.kind === "none" ? "no price match" : "no usable price";
  row.priceText = NO_DATA_LABEL;
  return {
    row,
    badge: makeBadge(parsed.name, parsed.quantity, NO_DATA_LABEL, null, "plain", null, null, null, 12, "no-data", band, detection, image),
  };
}

function rowTotal(line: PriceLine, quantity: number): { chaos: number | null; divine: number | null } {
  return {
    chaos: line.chaosValue == null ? null : line.chaosValue * quantity,
    divine: line.divineValue == null ? null : line.divineValue * quantity,
  };
}

function rangeBaseName(lines: PriceLine[]): string | null {
  const name = lines[0]?.name;
  if (!name) return null;
  return name.replace(/\s*\(level\s*\d+\)\s*$/i, "").trim() || name;
}

function makeBadge(
  name: string,
  quantity: number,
  priceText: string,
  detail: string | null,
  tier: ScanBadge["tier"],
  low: PriceEnd | null,
  high: PriceEnd | null,
  trend: TrendMark | null,
  sizePx: number,
  label: ScanBadge["label"],
  band: { box: Rect; textBox: Rect },
  detection: PanelDetection,
  image: Raster,
): ScanBadge {
  return {
    name,
    quantity,
    priceText,
    detail,
    tier,
    low,
    high,
    trend,
    sizePx,
    label,
    box: band.box,
    anchor: {
      x: detection.panel.x + detection.panel.width + Math.round(image.height * 0.012),
      y: band.textBox.y + Math.round(band.textBox.height / 2),
    },
  };
}

async function readRewardText(
  ocr: OcrEngine,
  image: Raster,
  textBox: Rect,
  prices: PriceLine[],
): Promise<string> {
  const crop = cropRaster(image, textBox);
  const padded = cropRaster(image, padTextBox(image, textBox, 3));
  const seen: string[] = [];
  const consider = async (raster: Raster, prepared: boolean, dark: boolean): Promise<string | null> => {
    const source = dark ? prepareDarkOcrImage(raster, 72) : prepared ? prepareOcrImage(raster, 68) : raster;
    const text = (await ocr.recognize(source, "7")).replace(/\s+/g, " ").trim();
    if (text) seen.push(text);
    return rewardTextIsComplete(text, prices) ? text : null;
  };

  // The plain padded crop is the reliable read on both dark home captures and
  // bright office captures. Contrast stretching can turn "2x" into "22x01".
  const direct = await consider(padded, false, false);
  if (direct) return direct;
  if (cropMedian(crop) < 150) {
    const stretched = await consider(padded, false, true);
    if (stretched) return stretched;
  }

  const prepared = await consider(crop, true, false);
  if (prepared) return prepared;
  const mildText = (await ocr.recognize(prepareOcrImage(crop, 84), "7")).replace(/\s+/g, " ").trim();
  if (mildText) seen.push(mildText);
  if (rewardTextIsComplete(mildText, prices)) return mildText;
  const plain = await consider(crop, false, false);
  if (plain) return plain;
  const stretched = await consider(padded, false, true);
  if (stretched) return stretched;
  return seen.find((text) => rewardTextIsUseful(text, prices)) || seen.find(Boolean) || "";
}

function padTextBox(image: Raster, box: Rect, pad: number): Rect {
  const y = Math.max(0, box.y - pad);
  const bottom = Math.min(image.height, box.y + box.height + pad);
  return { x: box.x, y, width: box.width, height: Math.max(1, bottom - y) };
}

function cropMedian(crop: Raster): number {
  const values: number[] = [];
  for (let i = 0; i < crop.data.length; i += 16) {
    values.push((crop.data[i] + crop.data[i + 1] + crop.data[i + 2]) / 3);
  }
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function rewardTextIsUseful(raw: string, prices: PriceLine[]): boolean {
  const parsed = parseRewardLine(raw);
  if (!parsed.cleaned) return false;
  if (!parsed.tradeable) return parsed.skipReason === "not-tradeable" || parsed.skipReason === "no-data" || parsed.skipReason === "non-tradeable";
  return matchPriceName(parsed.name, prices).kind !== "none";
}

function rewardTextIsComplete(raw: string, prices: PriceLine[]): boolean {
  if (!rewardTextIsUseful(raw, prices)) return false;
  const parsed = parseRewardLine(raw);
  if (!parsed.tradeable) return true;
  if (/\buncut (skill|support|spirit) gem\b/i.test(parsed.name)) return true;
  if (/\(level\s*\d+\)/i.test(parsed.name)) return true;
  // "22x01" is a broken read, not a quantity. The marker must be followed by a name.
  return /(?:^|[^A-Za-z0-9])(?:[0-9]{1,2}|[Il])\s*[xX×][\s.]*[A-Za-z]/.test(raw);
}

async function readHeader(ocr: OcrEngine, image: Raster, header: Rect): Promise<string> {
  const headerCrop = cropRaster(image, header);
  const headerAttempts = [
    await ocr.recognize(headerCrop, "11"),
    await ocr.recognize(headerCrop, "7"),
  ];
  const matched = headerAttempts.map((text) => text.replace(/\s+/g, " ").trim()).find((text) => headerLooksLikeRuneshape(text));
  if (matched) return matched;
  const prepared = (await ocr.recognize(prepareOcrImage(headerCrop, 56), "7")).replace(/\s+/g, " ").trim();
  if (headerLooksLikeRuneshape(prepared)) return prepared;
  const stretched = (await ocr.recognize(prepareDarkOcrImage(headerCrop, 56), "11")).replace(/\s+/g, " ").trim();
  if (headerLooksLikeRuneshape(stretched)) return stretched;
  return headerAttempts.map((text) => text.replace(/\s+/g, " ").trim()).find(Boolean) || prepared || stretched;
}

async function detectByHeaderOcr(image: Raster, ocr: OcrEngine): Promise<PanelDetection | null> {
  const panel = expectedPanelRect(image);
  const header: Rect = {
    x: panel.x + Math.round(panel.width * 0.08),
    y: panel.y + Math.round(image.height * 0.008),
    width: Math.round(panel.width * 0.84),
    height: Math.max(12, Math.round(image.height * 0.055)),
  };
  const headerText = await readHeader(ocr, image, header);
  if (!headerLooksLikeRuneshape(headerText)) return null;
  const rows = findRewardBands(image, panel);
  if (!rows.length) return null;
  return { panel, header, rows, headerScore: 0.3, method: "expected" };
}

function emptyResult(image: Raster, started: number, status: string, failureStage: string, timings: ScanTimings): ScanResult {
  return {
    found: false,
    status,
    headerText: "",
    headerVerified: false,
    panel: null,
    rows: [],
    badges: [],
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    failureStage,
    detectionMethod: null,
    timings,
  };
}

export function detectionSummary(detection: PanelDetection | null): string {
  if (!detection) return "not found";
  return `${detection.rows.length} rows`;
}
