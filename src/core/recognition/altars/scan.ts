import { DisplayCurrency, sanitizeDisplayCurrency, trendMark } from "../../prices/displayCurrency.js";
import { layoutRitualBadges, ritualBadgeSizePx } from "./badgeLayout.js";
import { PriceLine } from "../../prices/types.js";
import { decodeImage, Raster, Rect } from "../image.js";
import { formatMatchedPrice, PriceEnd, ratesForLines } from "../matchPrice.js";
import { OcrEngine } from "../ocr.js";
import { NO_DATA_LABEL } from "../scan.js";
import { favoursRegionCutOff } from "../../altarsRegion.js";
import { favoursCues } from "../../windowCues.js";
import { gridAgreesWithChrome, gridFromFavoursChrome } from "./favoursChrome.js";
import { cellRect, FavoursGrid, locateFavoursGrid, occupancyMask } from "./grid.js";
import { CachedIcon, loadIconCache } from "./icons.js";
import { clearReferenceCache, disambiguateMatch, matchIcon, prepareIcons, referenceSimilarity } from "./match.js";
import { selectRegions } from "./partition.js";
import { ritualPriceLines } from "./pricing.js";
import { categoryIsStackable, readStackCount } from "./stack.js";

export interface RitualItem {
  column: number;
  row: number;
  width: number;
  height: number;
  name: string | null;
  quantity: number;
  score: number;
  margin: number;
  uncertain: boolean;
  deferred: boolean;
  priceText: string;
  box: Rect;
}

export interface RitualBadge {
  name: string;
  quantity: number;
  priceText: string;
  detail: null;
  tier: "plain" | "exalted" | "chaos" | "divine";
  low: PriceEnd | null;
  high: PriceEnd | null;
  trend: "up" | "down" | "flat" | null;
  sizePx: number;
  label: "no-data" | null;
  box: Rect;
  anchor: { x: number; y: number };
  placement: "bottom";
}

export interface RitualScanResult {
  found: boolean;
  status: string | null;
  grid: FavoursGrid | null;
  items: RitualItem[];
  badges: RitualBadge[];
  elapsedMs: number;
  imageWidth: number;
  imageHeight: number;
  iconCount: number;
}

export interface RitualScanOptions {
  prices: PriceLine[];
  iconDir: string;
  displayCurrency?: DisplayCurrency | string;
  ocr?: OcrEngine | null;
  /** Grid already measured on the calibrated window, offset into this image. */
  grid?: FavoursGrid | null;
}

const MIN_SCORE = 0.48;
const MIN_MARGIN = 0.035;
const MIN_MULTI_SCORE = 0.48;
const MIN_MULTI_MARGIN = 0.06;

export async function scanRitualImage(bytes: Buffer, options: RitualScanOptions): Promise<RitualScanResult> {
  const started = Date.now();
  const image = decodeImage(bytes);
  const saved = usableGrid(image, options.grid);
  const chrome = gridFromFavoursChrome(image);
  // A saved grid is reused only when it still sits on the Favours chrome.
  const grid = saved && (!chrome || gridAgreesWithChrome(saved, chrome)) ? saved : locateFavoursGrid(image);
  if (!grid || favoursRegionCutOff(image, grid)) {
    return emptyResult(image, started, "Ritual Favours window not found", 0);
  }
  clearReferenceCache();
  const icons = loadIconCache(options.iconDir, options.prices);
  prepareIcons(icons);
  if (!icons.length) {
    return {
      ...emptyResult(image, started, "Ritual icons are not cached yet. Update prices from poe.ninja.", 0),
      found: true,
      grid,
    };
  }
  const occupied = occupancyMask(image, grid);
  const proposals = proposeItems(image, grid, occupied, icons);
  const chosen = selectRegions(proposals.map((proposal, index) => ({
    x: proposal.column,
    y: proposal.row,
    width: proposal.width,
    height: proposal.height,
    score: proposal.score,
    index,
  })), grid.columns, grid.rows);

  const currency = sanitizeDisplayCurrency(options.displayCurrency ?? "ecd");
  const rates = ratesForLines(options.prices);
  const items: RitualItem[] = [];
  const badges: RitualBadge[] = [];
  const used = occupied.map((row) => row.map(() => false));

  for (const index of chosen) {
    const proposal = refineProposal(image, grid, nudgeProposal(image, grid, proposals[index], icons), icons);
    mark(used, proposal);
    const item = await priceProposal(image, grid, proposal, icons, options, currency, rates);
    items.push(item.item);
    badges.push(item.badge);
  }

  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      if (!occupied[row][column] || used[row][column]) continue;
      const box = cellRect(grid, column, row);
      const item: RitualItem = {
        column,
        row,
        width: 1,
        height: 1,
        name: null,
        quantity: 1,
        score: 0,
        margin: 0,
        uncertain: true,
        deferred: false,
        priceText: "?",
        box,
      };
      items.push(item);
      badges.push(unsureBadge(item, grid, image));
      used[row][column] = true;
    }
  }

  const order = items.map((_, index) => index).sort((a, b) => items[a].row - items[b].row || items[a].column - items[b].column);
  const orderedItems = order.map((index) => items[index]);
  const orderedBadges = order.map((index) => badges[index]);
  items.length = 0;
  badges.length = 0;
  items.push(...orderedItems);
  badges.push(...orderedBadges);
  const placed = layoutRitualBadges(badges, { width: image.width, height: image.height });
  for (let index = 0; index < badges.length; index++) {
    badges[index].anchor = { x: placed[index].x, y: placed[index].y };
  }
  return {
    found: true,
    status: items.length ? null : "No rewards on the Ritual Favours grid",
    grid,
    items,
    badges,
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    iconCount: icons.length,
  };
}

interface Proposal {
  column: number;
  row: number;
  width: number;
  height: number;
  score: number;
  margin: number;
  best: CachedIcon;
  second: CachedIcon | null;
  deferred: boolean;
  close: CachedIcon[];
}

function proposeItems(image: Raster, grid: FavoursGrid, occupied: boolean[][], icons: CachedIcon[]): Proposal[] {
  const sizes = uniqueSizes(icons);
  const proposals: Proposal[] = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      if (!occupied[row][column]) continue;
      for (const size of sizes) {
        if (column + size.width > grid.columns || row + size.height > grid.rows) continue;
        if (!rectangleOccupied(occupied, column, row, size.width, size.height)) continue;
        const box = cellRect(grid, column, row, size.width, size.height);
        let matched = matchIcon(image, box, icons, size.width, size.height);
        const multi = size.width * size.height > 1;
        if (!multi && matched.best && matched.best.score < 0.5) {
          matched = matchWithNudge(image, box, icons, size.width, size.height, matched);
        }
        if (!matched.best) continue;
        let margin = matched.best.score - (matched.second?.score ?? 0);
        // A tall item can sit a few pixels off the grid lock. Nudge only a
        // plausible multi-cell match, so each half cannot outscore the real item.
        if (multi && matched.best.score >= 0.38 && matched.best.score < 0.56 && margin >= 0.12) {
          const nudged = matchWithNudge(image, box, icons, size.width, size.height, matched);
          if (nudged.best && nudged.best.score > matched.best.score) {
            matched = nudged;
            margin = nudged.best.score - (nudged.second?.score ?? 0);
          }
        }
        if (!matched.best) continue;
        const multiOk = matched.best.score >= MIN_MULTI_SCORE && margin >= MIN_MULTI_MARGIN
          || matched.best.score >= 0.38 && margin >= 0.12
          || matched.best.score >= 0.32 && margin >= 0.18;
        if (multi && !multiOk) continue;
        if (!multi && matched.best.score < 0.34) continue;
        const close = closeIcons(matched.ranked, matched.appearance.gray);
        proposals.push({
          column,
          row,
          width: size.width,
          height: size.height,
          score: matched.best.score,
          margin,
          best: matched.best.icon,
          second: matched.second?.icon ?? null,
          deferred: matched.appearance.gray,
          close,
        });
      }
    }
  }
  return proposals;
}

function nudgeProposal(image: Raster, grid: FavoursGrid, proposal: Proposal, icons: CachedIcon[]): Proposal {
  if (proposal.score >= 0.5) return proposal;
  const box = cellRect(grid, proposal.column, proposal.row, proposal.width, proposal.height);
  const matched = matchWithNudge(image, box, icons, proposal.width, proposal.height);
  if (!matched.best || matched.best.score <= proposal.score) return proposal;
  const margin = matched.best.score - (matched.second?.score ?? 0);
  return {
    ...proposal,
    score: matched.best.score,
    margin,
    best: matched.best.icon,
    second: matched.second?.icon ?? null,
    deferred: matched.appearance.gray,
    close: closeIcons(matched.ranked, matched.appearance.gray),
  };
}

function matchWithNudge(
  image: Raster,
  box: Rect,
  icons: CachedIcon[],
  slotWidth: number,
  slotHeight: number,
  seed?: ReturnType<typeof matchIcon>,
): ReturnType<typeof matchIcon> {
  let best = seed ?? matchIcon(image, box, icons, slotWidth, slotHeight);
  if (!best.best || best.best.score >= 0.56) return best;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (dx === 0 && dy === 0) continue;
      const shifted = matchIcon(image, { ...box, x: box.x + dx, y: box.y + dy }, icons, slotWidth, slotHeight);
      if (shifted.best && (!best.best || shifted.best.score > best.best.score + 0.01)) best = shifted;
    }
  }
  return best;
}

function refineProposal(image: Raster, grid: FavoursGrid, proposal: Proposal, icons: CachedIcon[]): Proposal {
  if (proposal.margin >= 0.055 && proposal.score >= 0.5) return proposal;
  const box = cellRect(grid, proposal.column, proposal.row, proposal.width, proposal.height);
  if (proposal.width * proposal.height === 1) {
    const nudged = matchWithNudge(image, box, icons, proposal.width, proposal.height);
    if (nudged.best && nudged.best.score >= proposal.score) {
      const margin = nudged.best.score - (nudged.second?.score ?? 0);
      proposal = {
        ...proposal,
        score: nudged.best.score,
        margin,
        best: nudged.best.icon,
        second: nudged.second?.icon ?? null,
        deferred: nudged.appearance.gray,
        close: closeIcons(nudged.ranked, nudged.appearance.gray),
      };
      if (proposal.score >= 0.5) return proposal;
    }
  }
  const matched = disambiguateMatch(
    image,
    box,
    {
      best: { icon: proposal.best, score: proposal.score },
      second: proposal.second ? { icon: proposal.second, score: proposal.score - proposal.margin } : null,
      ranked: [
        { icon: proposal.best, score: proposal.score },
        ...(proposal.second ? [{ icon: proposal.second, score: proposal.score - proposal.margin }] : []),
        ...proposal.close.filter((icon) => icon !== proposal.best && icon !== proposal.second).map((icon) => ({ icon, score: proposal.score - proposal.margin })),
      ],
      appearance: { gray: proposal.deferred, saturation: proposal.deferred ? 0 : 40 },
    },
    proposal.width,
    proposal.height,
  );
  if (!matched.best) return proposal;
  const margin = matched.best.score - (matched.second?.score ?? 0);
  return {
    ...proposal,
    score: matched.best.score,
    margin,
    best: matched.best.icon,
    second: matched.second?.icon ?? null,
    close: closeIcons(matched.ranked, proposal.deferred),
  };
}

async function priceProposal(
  image: Raster,
  grid: FavoursGrid,
  proposal: Proposal,
  icons: CachedIcon[],
  options: RitualScanOptions,
  currency: DisplayCurrency,
  rates: ReturnType<typeof ratesForLines>,
): Promise<{ item: RitualItem; badge: RitualBadge }> {
  const box = cellRect(grid, proposal.column, proposal.row, proposal.width, proposal.height);
  const uncertain = proposal.score < 0.32
    || (proposal.score < 0.42 && proposal.margin < 0.08)
    || (proposal.margin < 0.03 && proposal.close.length < 2 && proposal.score < 0.55);
  let quantity = 1;
  if (!uncertain && proposal.width === 1 && proposal.height === 1 && categoryIsStackable(proposal.best.lines[0]?.category ?? "")) {
    quantity = await readStackCount(image, box, options.ocr ?? null);
  }
  const lines = ritualPriceLines(
    uniqueLines(proposal.close.length > 1 ? proposal.close.flatMap((icon) => icon.lines) : proposal.best.lines),
    options.prices,
  );
  const item: RitualItem = {
    column: proposal.column,
    row: proposal.row,
    width: proposal.width,
    height: proposal.height,
    name: uncertain ? null : displayName(lines, proposal.best),
    quantity,
    score: proposal.score,
    margin: proposal.margin,
    uncertain,
    deferred: proposal.deferred,
    priceText: "?",
    box,
  };
  if (uncertain) {
    return { item, badge: unsureBadge(item, grid, image) };
  }
  const priced = lines.filter((line) => line.primaryValue != null || line.divineValue != null);
  if (!priced.length) {
    item.priceText = NO_DATA_LABEL;
    return {
      item,
      badge: makeBadge(item, NO_DATA_LABEL, "plain", null, null, null, 13, "no-data", image),
    };
  }
  const range = priced.length > 1 && priceSpread(priced);
  const formatted = formatMatchedPrice(
    range
      ? { line: null, lines: priced, score: 1, kind: "range" }
      : { line: priced[0], lines: [priced[0]], score: 1, kind: "exact" },
    quantity,
    currency,
    rates,
  );
  if (!formatted) {
    item.priceText = "?";
    item.uncertain = true;
    return { item, badge: unsureBadge(item, grid, image) };
  }
  item.priceText = formatted.text;
  const single = !range;
  const chaos = single && priced[0].chaosValue != null ? priced[0].chaosValue * quantity : null;
  const divine = single && priced[0].divineValue != null ? priced[0].divineValue * quantity : null;
  return {
    item,
    badge: makeBadge(
      item,
      formatted.text,
      formatted.tier,
      formatted.low,
      formatted.high,
      single ? trendMark(priced[0].changePercent) : null,
      single ? ritualBadgeSizePx(chaos, divine, rates.chaosPerDivine) : 13,
      null,
      image,
    ),
  };
}

function closeIcons(
  ranked: Array<{ icon: CachedIcon; score: number }>,
  gray: boolean,
): CachedIcon[] {
  const best = ranked[0];
  if (!best) return [];
  const group = [best.icon];
  for (const candidate of ranked.slice(1)) {
    const gap = best.score - candidate.score;
    if (gap > (gray ? 0.045 : MIN_MARGIN)) break;
    const sameName = candidate.icon.lines[0]?.name === best.icon.lines[0]?.name;
    if (!sameName && referenceSimilarity(best.icon, candidate.icon) < 0.97) continue;
    // Same-name icons that the crop cannot separate, such as Grand Spectrum jewel
    // colours on a deferred grayscale reward, stay together so the price is a range.
    if (!sameName && referenceSimilarity(best.icon, candidate.icon) < (gray ? 0.93 : 0.92)) continue;
    if (sameName && referenceSimilarity(best.icon, candidate.icon) < 0.55 && gap > 0.02) continue;
    group.push(candidate.icon);
  }
  return group;
}

function unsureBadge(item: RitualItem, _grid: FavoursGrid, image: Raster): RitualBadge {
  return makeBadge(item, "?", "plain", null, null, null, 13, null, image);
}

function makeBadge(
  item: RitualItem,
  priceText: string,
  tier: RitualBadge["tier"],
  low: PriceEnd | null,
  high: PriceEnd | null,
  trend: RitualBadge["trend"],
  sizePx: number,
  label: RitualBadge["label"],
  image: Raster,
): RitualBadge {
  return {
    name: item.name ?? "Unknown reward",
    quantity: item.quantity,
    priceText,
    detail: null,
    tier,
    low,
    high,
    trend,
    sizePx,
    label,
    box: item.box,
    anchor: {
      x: item.box.x + item.box.width / 2,
      y: item.box.y + item.box.height - 1,
    },
    placement: "bottom",
  };
}

function uniqueSizes(icons: CachedIcon[]): Array<{ width: number; height: number }> {
  const seen = new Set<string>();
  const sizes: Array<{ width: number; height: number }> = [];
  for (const icon of icons) {
    const key = `${icon.slotWidth}x${icon.slotHeight}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sizes.push({ width: icon.slotWidth, height: icon.slotHeight });
  }
  return sizes;
}

function rectangleOccupied(occupied: boolean[][], column: number, row: number, width: number, height: number): boolean {
  for (let y = row; y < row + height; y++) {
    for (let x = column; x < column + width; x++) {
      if (!occupied[y]?.[x]) return false;
    }
  }
  return true;
}

function mark(used: boolean[][], proposal: Proposal): void {
  for (let y = proposal.row; y < proposal.row + proposal.height; y++) {
    for (let x = proposal.column; x < proposal.column + proposal.width; x++) used[y][x] = true;
  }
}

function uniqueLines(lines: PriceLine[]): PriceLine[] {
  const seen = new Set<string>();
  const out: PriceLine[] = [];
  for (const line of lines) {
    if (seen.has(line.key)) continue;
    seen.add(line.key);
    out.push(line);
  }
  return out;
}

function displayName(lines: PriceLine[], icon: CachedIcon): string {
  const names = [...new Set(lines.map((line) => line.name))];
  if (names.length === 1) return names[0];
  return names[0] ?? icon.lines[0]?.name ?? "Unknown reward";
}

function priceSpread(lines: PriceLine[]): boolean {
  const values = lines.map((line) => line.divineValue ?? (line.primaryCurrency === "divine" ? line.primaryValue : null)).filter((value): value is number => value != null);
  if (values.length < 2) return false;
  return Math.max(...values) - Math.min(...values) > 0.0001;
}

function usableGrid(image: Raster, grid: FavoursGrid | null | undefined): FavoursGrid | null {
  if (!grid) return null;
  if (!(grid.cell > 8) || grid.columns < 4 || grid.rows < 4) return null;
  if (grid.x < -grid.cell || grid.y < -grid.cell) return null;
  if (grid.x + grid.columns * grid.cell > image.width + grid.cell) return null;
  if (grid.y + grid.rows * grid.cell > image.height + grid.cell) return null;
  return grid;
}

function emptyResult(image: Raster, started: number, status: string, iconCount: number): RitualScanResult {
  return {
    found: false,
    status,
    grid: null,
    items: [],
    badges: [],
    elapsedMs: Date.now() - started,
    imageWidth: image.width,
    imageHeight: image.height,
    iconCount,
  };
}

export function ritualPanelPresent(bytes: Buffer): boolean {
  const image = decodeImage(bytes);
  const grid = locateFavoursGrid(image);
  if (!grid || favoursRegionCutOff(image, grid)) return false;
  // A full Favours window shows its close button. A saved crop can hide that cue
  // because the crop is narrower than the search band, and the grid still locks.
  return favoursCues(image).open || grid.x >= grid.cell * 0.35;
}
