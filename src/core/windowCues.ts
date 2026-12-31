import { cropRaster, Raster } from "./recognition/image.js";

const PROBE_WIDTH = 640;

/**
 * Build the 640-wide cue probe from captured rectangles. Empty areas stay black.
 * This avoids allocating a full dual-monitor or ultrawide canvas on every idle check.
 */
export function probeFromParts(
  windowWidth: number,
  windowHeight: number,
  parts: Array<{ image: Raster; x: number; y: number }>,
): Raster {
  if (windowWidth <= PROBE_WIDTH) {
    const data = new Uint8Array(windowWidth * windowHeight * 4);
    for (const part of parts) blitPart(data, windowWidth, windowHeight, part);
    return { width: windowWidth, height: windowHeight, data };
  }
  const width = PROBE_WIDTH;
  const height = Math.max(1, Math.round(windowHeight * PROBE_WIDTH / windowWidth));
  const data = new Uint8Array(width * height * 4);
  const xRatio = windowWidth / width;
  const yRatio = windowHeight / height;
  for (let y = 0; y < height; y++) {
    const srcY = Math.min(windowHeight - 1, (y + 0.5) * yRatio - 0.5);
    const y0 = Math.max(0, Math.floor(srcY));
    const y1 = Math.min(windowHeight - 1, y0 + 1);
    const fy = srcY - y0;
    for (let x = 0; x < width; x++) {
      const srcX = Math.min(windowWidth - 1, (x + 0.5) * xRatio - 0.5);
      const x0 = Math.max(0, Math.floor(srcX));
      const x1 = Math.min(windowWidth - 1, x0 + 1);
      const fx = srcX - x0;
      const p00 = sampleParts(parts, x0, y0);
      const p10 = sampleParts(parts, x1, y0);
      const p01 = sampleParts(parts, x0, y1);
      const p11 = sampleParts(parts, x1, y1);
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = p00[c] + (p10[c] - p00[c]) * fx;
        const bot = p01[c] + (p11[c] - p01[c]) * fx;
        data[dst + c] = Math.round(top + (bot - top) * fy);
      }
      data[dst + 3] = 255;
    }
  }
  return { width, height, data };
}

function blitPart(data: Uint8Array, width: number, height: number, part: { image: Raster; x: number; y: number }): void {
  for (let y = 0; y < part.image.height; y++) {
    const dy = part.y + y;
    if (dy < 0 || dy >= height) continue;
    for (let x = 0; x < part.image.width; x++) {
      const dx = part.x + x;
      if (dx < 0 || dx >= width) continue;
      const src = (y * part.image.width + x) * 4;
      const dst = (dy * width + dx) * 4;
      data[dst] = part.image.data[src];
      data[dst + 1] = part.image.data[src + 1];
      data[dst + 2] = part.image.data[src + 2];
      data[dst + 3] = 255;
    }
  }
}

function sampleParts(parts: Array<{ image: Raster; x: number; y: number }>, x: number, y: number): [number, number, number] {
  for (const part of parts) {
    const sx = x - part.x;
    const sy = y - part.y;
    if (sx < 0 || sy < 0 || sx >= part.image.width || sy >= part.image.height) continue;
    const i = (sy * part.image.width + sx) * 4;
    return [part.image.data[i], part.image.data[i + 1], part.image.data[i + 2]];
  }
  return [0, 0, 0];
}

export interface CueHit {
  open: boolean;
  cues: string[];
}

interface Pixel {
  r: number;
  g: number;
  b: number;
}

function pixel(image: Raster, x: number, y: number): Pixel {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2] };
}

function gold(p: Pixel): boolean {
  return p.r > 145 && p.g > 105 && p.b < 125 && p.r > p.b + 28;
}

function red(p: Pixel): boolean {
  // Smoothed probes darken the close mark. Keep the gate on a red-dominant pixel.
  return p.r >= 62 && p.r > p.g + 22 && p.r > p.b + 22 && p.g < 115 && p.b < 105;
}

function views(image: Raster): Raster[] {
  if (image.width / Math.max(1, image.height) < 3) return [image];
  const half = Math.floor(image.width / 2);
  return [
    cropRaster(image, { x: 0, y: 0, width: half, height: image.height }),
    cropRaster(image, { x: half, y: 0, width: image.width - half, height: image.height }),
  ];
}

interface GoldRun {
  y: number;
  start: number;
  end: number;
  span: number;
  count: number;
}

function goldRuns(image: Raster, y0: number, y1: number, x0: number, x1: number): GoldRun[] {
  const runs: GoldRun[] = [];
  const top = Math.max(0, y0);
  const bottom = Math.min(image.height, y1);
  const left = Math.max(0, x0);
  const right = Math.min(image.width, x1);
  for (let y = top; y < bottom; y++) {
    let start = -1;
    let prev = -3;
    let count = 0;
    const close = (end: number) => {
      if (count >= 4) runs.push({ y, start, end, span: end - start, count });
    };
    for (let x = left; x < right; x++) {
      if (!gold(pixel(image, x, y))) continue;
      if (start < 0 || x - prev > 3) {
        if (start >= 0) close(prev);
        start = x;
        count = 1;
      } else {
        count += 1;
      }
      prev = x;
    }
    if (start >= 0) close(prev);
  }
  return runs;
}

interface Mark {
  x: number;
  y: number;
  red: number;
  gold: number;
}

function markSize(image: Raster): number {
  return Math.max(5, Math.round(Math.min(image.width, image.height) * 0.03));
}

/** Compact red close mark with gold trim. Large red areas are ignored. */
function closeMarks(image: Raster, x0: number, y0: number, x1: number, y1: number): Mark[] {
  const size = markSize(image);
  const found: Mark[] = [];
  const left = Math.max(0, x0);
  const top = Math.max(0, y0);
  const right = Math.min(image.width, x1);
  const bottom = Math.min(image.height, y1);
  const minRed = Math.max(3, Math.round(size * 0.35));
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      if (!red(pixel(image, x, y))) continue;
      // Start a mark only at the left edge of a red stroke.
      if (x > left && red(pixel(image, x - 1, y))) continue;
      let reds = 0;
      let golds = 0;
      let maxX = x;
      let maxY = y;
      const yEnd = Math.min(image.height, y + size + 2);
      const xEnd = Math.min(image.width, x + size + 2);
      for (let yy = Math.max(0, y - 2); yy < yEnd; yy++) {
        for (let xx = Math.max(0, x - 2); xx < xEnd; xx++) {
          const p = pixel(image, xx, yy);
          const inside = xx >= x && xx < x + size && yy >= y && yy < y + size;
          if (inside && red(p)) {
            reds += 1;
            if (xx > maxX) maxX = xx;
            if (yy > maxY) maxY = yy;
          } else if (gold(p)) {
            golds += 1;
          }
        }
      }
      if (reds < minRed || golds < 1) continue;
      if (maxX - x > size || maxY - y > size) continue;
      if (reds > size * 3) continue;
      // A close mark is a short red stroke. A combat wash stays red across the row.
      let run = 0;
      for (let xx = x; xx < Math.min(image.width, x + size + 2) && red(pixel(image, xx, y)); xx++) run += 1;
      if (run > size) continue;
      // A close mark sits on a dark header. Combat red sits on a lit scene.
      let dark = 0;
      let samples = 0;
      let nearbyRed = 0;
      for (let yy = Math.max(0, y - 3); yy < Math.min(image.height, y + size + 4); yy++) {
        for (let xx = Math.max(0, x - 3); xx < Math.min(image.width, x + size + 4); xx++) {
          const p = pixel(image, xx, yy);
          samples += 1;
          if ((p.r + p.g + p.b) / 3 < 62) dark += 1;
          if (red(p)) nearbyRed += 1;
        }
      }
      if (samples < 8 || dark / samples < 0.42) continue;
      if (nearbyRed > size * 4) continue;
      if (found.some((mark) => Math.abs(mark.x - x) < size && Math.abs(mark.y - y) < size)) continue;
      found.push({ x, y, red: reds, gold: golds });
    }
  }
  return found;
}

function worldCaption(image: Raster): GoldRun | null {
  const y1 = Math.max(4, Math.round(image.height * 0.05));
  const minSpan = Math.max(8, Math.round(image.width * 0.018));
  const maxSpan = Math.max(minSpan + 4, Math.round(image.width * 0.10));
  const runs = goldRuns(image, 0, y1, Math.round(image.width * 0.38), Math.round(image.width * 0.64));
  return runs.find((run) => {
    const mid = (run.start + run.end) / 2 / image.width;
    return run.span >= minSpan && run.span <= maxSpan && run.count >= Math.max(6, Math.round(run.span * 0.42)) && mid >= 0.44 && mid <= 0.58;
  }) ?? null;
}

/** A tooltip can hide WORLD and still leave a short centered gold stroke on a few header rows. */
function coveredWorld(image: Raster): boolean {
  const y1 = Math.max(3, Math.round(image.height * 0.05));
  const x0 = Math.round(image.width * 0.42);
  const x1 = Math.round(image.width * 0.62);
  let golds = 0;
  let best = 0;
  let rows = 0;
  for (let y = 0; y < y1; y++) {
    let run = 0;
    let rowBest = 0;
    let rowGold = 0;
    for (let x = x0; x < x1; x++) {
      if (!gold(pixel(image, x, y))) {
        run = 0;
        continue;
      }
      golds += 1;
      rowGold += 1;
      run += 1;
      if (run > rowBest) rowBest = run;
    }
    if (rowGold >= 4) rows += 1;
    if (rowBest > best) best = rowBest;
  }
  return golds >= Math.max(36, Math.round(image.width * 0.08)) && best >= 5 && rows >= 3 && rows <= 10;
}

function headerDark(image: Raster): boolean {
  let dark = 0;
  let samples = 0;
  const y1 = Math.max(3, Math.round(image.height * 0.045));
  for (let y = 0; y < y1; y++) {
    for (let x = Math.round(image.width * 0.40); x < Math.round(image.width * 0.66); x++) {
      const p = pixel(image, x, y);
      samples += 1;
      if ((p.r + p.g + p.b) / 3 < 58) dark += 1;
    }
  }
  return samples > 10 && dark / samples > 0.50;
}

function actTabs(image: Raster): boolean {
  const y0 = Math.round(image.height * 0.045);
  const y1 = Math.min(image.height - 1, Math.round(image.height * 0.11));
  const x0 = Math.round(image.width * 0.34);
  const x1 = Math.round(image.width * 0.66);
  const columns = new Set<number>();
  let golds = 0;
  let dark = 0;
  let samples = 0;
  const bucket = Math.max(3, Math.round(image.width * 0.028));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = pixel(image, x, y);
      samples += 1;
      if ((p.r + p.g + p.b) / 3 < 62) dark += 1;
      if (gold(p)) {
        golds += 1;
        columns.add(Math.floor((x - x0) / bucket));
      }
    }
  }
  return samples > 20 && dark / samples > 0.40 && columns.size >= 4 && golds >= Math.max(8, Math.round(image.width * 0.01));
}

function mapClose(image: Raster, caption: GoldRun | null): Mark | null {
  // The map close button sits in the top header. Lower red marks are combat or loot.
  const y1 = Math.max(6, Math.round(image.height * 0.042));
  const x0 = caption ? caption.end + Math.round(image.width * 0.012) : Math.round(image.width * 0.54);
  const x1 = caption ? caption.end + Math.round(image.width * 0.12) : Math.round(image.width * 0.66);
  const marks = closeMarks(image, x0, 0, Math.min(image.width, x1), y1);
  return marks.find((mark) => {
    if (mark.red < 8) return false;
    if (mark.x / image.width < 0.54 || mark.x / image.width > 0.66) return false;
    // The map close button sits in the top header. A lower red mark is scenery or zone text.
    if (mark.y / image.height > 0.024) return false;
    // The map button is isolated. Combat red continues well past the mark.
    let nearby = 0;
    const reach = markSize(image) * 2;
    for (let yy = Math.max(0, mark.y - 4); yy < Math.min(image.height, mark.y + reach); yy++) {
      for (let xx = Math.max(0, mark.x - 4); xx < Math.min(image.width, mark.x + reach); xx++) {
        if (red(pixel(image, xx, yy))) nearby += 1;
      }
    }
    return nearby <= Math.max(28, mark.red + 12);
  }) ?? null;
}

function mapOnView(image: Raster): CueHit {
  // A reward-panel crop is taller than it is wide. The world map header belongs
  // to a landscape game view, so a crop must not open the map gate.
  if (image.width / Math.max(1, image.height) < 1.55) return { open: false, cues: [] };
  const caption = worldCaption(image);
  const close = mapClose(image, caption);
  const tabs = actTabs(image);
  const dark = headerDark(image);
  const cues: string[] = [];
  if (caption) cues.push("world");
  if (close) cues.push("map-x");
  if (tabs) cues.push("act-tabs");
  // WORLD plus the close button beside it is the open map. Both sit on the dark header.
  if (caption && close && dark) return { open: true, cues };
  // A tooltip can cover the close button. The WORLD caption still has to be intact.
  if (caption && !close && tabs && dark) return { open: true, cues };
  // A tooltip can cover WORLD and leave the close button over the dark header.
  if (close && !caption && tabs && dark) return { open: true, cues };
  // A tooltip can cover both the caption and the close button. The dark header
  // still holds a block of WORLD gold, which combat smoke does not.
  if (!caption && !close && tabs && dark && coveredWorld(image)) {
    cues.push("world-covered");
    return { open: true, cues };
  }
  return { open: false, cues };
}

/** World map is open only from the WORLD banner and its close button, or one covered-piece backup. */
export function worldMapCues(image: Raster): CueHit {
  const hits = views(image).map(mapOnView);
  const open = hits.find((hit) => hit.open);
  return open ?? { open: false, cues: hits.flatMap((hit) => hit.cues) };
}

function darkUnder(image: Raster, banner: GoldRun): boolean {
  let dark = 0;
  let samples = 0;
  const y0 = Math.min(image.height - 1, banner.y + Math.round(image.height * 0.035));
  const y1 = Math.min(image.height, banner.y + Math.round(image.height * 0.22));
  for (let y = y0; y < y1; y += 2) {
    for (let x = banner.start; x < banner.end; x += 2) {
      const p = pixel(image, x, y);
      samples += 1;
      if ((p.r + p.g + p.b) / 3 < 52) dark += 1;
    }
  }
  return samples >= 8 && dark / samples >= 0.85;
}

function favoursBanner(image: Raster, mark: Mark): GoldRun | null {
  const minSpan = Math.max(8, Math.round(image.width * 0.030));
  const maxSpan = Math.max(minSpan + 4, Math.round(image.width * 0.10));
  const left = Math.max(0, mark.x - Math.round(image.width * 0.28));
  const right = Math.max(left + 1, mark.x - Math.round(image.width * 0.02));
  const top = Math.max(0, mark.y - Math.round(image.height * 0.02));
  const bottom = Math.min(image.height, mark.y + Math.round(image.height * 0.12));
  const runs = goldRuns(image, top, bottom, left, right);
  // FAVOURS sits below the Atlas header. WORLD and the map close button live in the top strip.
  const banner = runs.find((run) => run.y >= image.height * 0.08 && run.y <= image.height * 0.20 && run.span >= minSpan && run.span <= maxSpan && run.count >= Math.round(run.span * 0.45)) ?? null;
  if (!banner) return null;
  if (mark.x < banner.end - Math.round(image.width * 0.03)) return null;
  if (mark.x > banner.end + Math.round(image.width * 0.18)) return null;
  // The close button sits at the top-right of the banner, not on the Atlas header or a loot label.
  if (mark.y < banner.y - Math.round(image.height * 0.03)) return null;
  if (mark.y > banner.y + Math.round(image.height * 0.035)) return null;
  if (!darkUnder(image, banner)) return null;
  return banner;
}

function offerTribute(image: Raster, mark: Mark): boolean {
  const y0 = Math.min(image.height - 1, mark.y + Math.round(image.height * 0.28));
  const y1 = Math.min(image.height, mark.y + Math.round(image.height * 0.55));
  const x0 = Math.max(0, mark.x - Math.round(image.width * 0.22));
  const x1 = Math.min(image.width, mark.x + Math.round(image.width * 0.03));
  let bestRun = 0;
  for (let y = y0; y < y1; y++) {
    let run = 0;
    for (let x = x0; x < x1; x++) {
      const p = pixel(image, x, y);
      if (p.r > 120 && p.r > p.g + 40 && p.r > p.b + 30 && p.g < 95) {
        run += 1;
        if (run > bestRun) bestRun = run;
      } else {
        run = 0;
      }
    }
  }
  return bestRun >= Math.max(14, Math.round(image.width * 0.03));
}

function tributeSquares(image: Raster, mark: Mark): boolean {
  const y0 = Math.max(0, mark.y + Math.round(image.height * 0.04));
  const y1 = Math.min(image.height, mark.y + Math.round(image.height * 0.16));
  const x0 = Math.max(0, mark.x - Math.round(image.width * 0.16));
  const x1 = Math.max(x0 + 1, mark.x - Math.round(image.width * 0.02));
  let edges = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (gold(pixel(image, x, y))) edges += 1;
    }
  }
  return edges >= Math.max(10, Math.round(image.width * 0.02));
}

function favoursOnView(image: Raster): CueHit {
  const marks = closeMarks(
    image,
    Math.round(image.width * 0.22),
    Math.round(image.height * 0.01),
    Math.round(image.width * 0.94),
    Math.round(image.height * 0.32),
  );
  for (const mark of marks) {
    if (mark.y < image.height * 0.06) continue;
    const banner = favoursBanner(image, mark);
    const offer = offerTribute(image, mark);
    const squares = tributeSquares(image, mark);
    const cues = ["favours-x"];
    if (banner) cues.push("favours-banner");
    if (squares) cues.push("tribute-squares");
    if (offer) cues.push("offer-tribute");
    // The close button has to sit with the FAVOURS banner on the dark grid.
    // Tribute squares and Offer Tribute are recorded when they are also visible.
    if (banner) return { open: true, cues };
  }
  return { open: false, cues: [] };
}

/** Favours is open only when the close button is paired with one fixed cue. */
export function favoursCues(image: Raster): CueHit {
  const hits = views(image).map(favoursOnView);
  const open = hits.find((hit) => hit.open);
  return open ?? { open: false, cues: [] };
}

/** Close button, FAVOURS banner, and the two tribute squares. */
export function favoursConfirmed(image: Raster): boolean {
  const hits = views(image).map(favoursOnView);
  return hits.some((hit) => hit.open && hit.cues.includes("favours-banner") && hit.cues.includes("tribute-squares"));
}

/** WORLD plus its close button is the strong map. The other open rules are backups. */
export function strongWorldMap(hit: CueHit): boolean {
  return hit.open && hit.cues.includes("world") && hit.cues.includes("map-x");
}
