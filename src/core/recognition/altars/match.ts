import { cropRaster, Raster, Rect } from "../image.js";
import { CachedIcon } from "./icons.js";

export interface IconCandidate {
  icon: CachedIcon;
  score: number;
}

export interface ItemAppearance {
  gray: boolean;
  saturation: number;
}

export interface IconMatch {
  best: IconCandidate | null;
  second: IconCandidate | null;
  ranked: IconCandidate[];
  appearance: ItemAppearance;
}

const FINE = 32;
const prepared = new WeakMap<CachedIcon[], Map<string, PreparedGroup>>();

interface PreparedIcon {
  icon: CachedIcon;
  fine: Descriptor;
  silhouette: Int32Array;
}

interface PreparedGroup {
  icons: PreparedIcon[];
}

interface Descriptor {
  width: number;
  height: number;
  gray: Float32Array;
  edge: Float32Array;
  chroma: Float32Array;
  mask: Float32Array;
}

export function clearReferenceCache(): void {
  // Prepared descriptors live with the icon list.
}

export function prepareIcons(icons: CachedIcon[]): void {
  if (prepared.has(icons)) return;
  const groups = new Map<string, PreparedGroup>();
  for (const icon of icons) {
    const key = `${icon.slotWidth}x${icon.slotHeight}`;
    const group = groups.get(key) ?? { icons: [] };
    const fine = renderIcon(icon, icon.slotWidth * FINE, icon.slotHeight * FINE, 1, [36, 36, 44]);
    group.icons.push({
      icon,
      fine,
      silhouette: silhouetteIndices(fine.mask),
    });
    groups.set(key, group);
  }
  prepared.set(icons, groups);
}

/**
 * Score a Favours item crop against cached poe.ninja icons.
 * Gray correlation, edge correlation, and a colour penalty follow the MIT
 * recognition notes in Dev-Jahn/poe2-ritual-checker and saxe78/poe2pricer.
 * A deferred item is drawn grayscale, so colour is ignored for that crop.
 */
export function matchIcon(
  image: Raster,
  box: Rect,
  icons: CachedIcon[],
  slotWidth: number,
  slotHeight: number,
): IconMatch {
  prepareIcons(icons);
  const crop = cropRaster(image, box);
  const appearance = describeAppearance(crop);
  const ground = sampleGround(crop);
  const fineCrop = describeCrop(crop, slotWidth, slotHeight, FINE);
  const pool = prepared.get(icons)?.get(`${slotWidth}x${slotHeight}`)?.icons ?? [];
  const redGround = ground[0] > ground[2] * 1.25 && ground[0] > ground[1] * 1.2;
  const grayMatch = appearance.gray || redGround;
  // Rank on the icon silhouette. Correlating the whole cell lets the dark
  // background outrank the item, which dropped Omen of Gambling off the shortlist.
  const coarse: Array<{ prepared: PreparedIcon; score: number }> = pool.map((entry) => ({
    prepared: entry,
    score: silhouetteCorrelation(fineCrop.gray, entry.fine.gray, fineCrop.mask, entry.silhouette),
  }));
  coarse.sort((a, b) => b.score - a.score);
  const refined = coarse.slice(0, 6).map((candidate) => ({
    icon: candidate.prepared.icon,
    score: bestAlignment(fineCrop, candidate.prepared, grayMatch),
  }));
  refined.sort((a, b) => b.score - a.score);
  return {
    best: refined[0] ?? null,
    second: refined[1] ?? null,
    ranked: refined,
    appearance,
  };
}

/** Re-score a short candidate list on the native crop when the 32 px pass is too close. */
export function disambiguateMatch(
  image: Raster,
  box: Rect,
  match: IconMatch,
  slotWidth: number,
  slotHeight: number,
): IconMatch {
  if (!match.best || !match.second || match.best.score - match.second.score >= 0.055) return match;
  const crop = cropRaster(image, box);
  const ground = sampleGround(crop);
  const redGround = ground[0] > ground[2] * 1.25 && ground[0] > ground[1] * 1.2;
  const gray = match.appearance.gray || redGround;
  const observed = describeCrop(crop, slotWidth, slotHeight, Math.max(crop.width / slotWidth, crop.height / slotHeight));
  const ranked = match.ranked.slice(0, 3).map((candidate) => {
    const reference = renderIcon(candidate.icon, observed.width, observed.height, 1, [36, 36, 44]);
    let score = scoreAgainst(observed, reference, gray);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        score = Math.max(score, scoreAgainst(observed, shiftDescriptor(reference, dx, dy), gray));
      }
    }
    return { icon: candidate.icon, score };
  });
  ranked.sort((a, b) => b.score - a.score);
  return {
    best: ranked[0] ?? match.best,
    second: ranked[1] ?? match.second,
    ranked,
    appearance: match.appearance,
  };
}

export function referenceSimilarity(left: CachedIcon, right: CachedIcon): number {
  if (left.slotWidth !== right.slotWidth || left.slotHeight !== right.slotHeight) return 0;
  const a = renderIcon(left, left.slotWidth * FINE, left.slotHeight * FINE, 1, [36, 36, 44]);
  const b = renderIcon(right, right.slotWidth * FINE, right.slotHeight * FINE, 1, [36, 36, 44]);
  return correlation(a.gray, b.gray, a.mask);
}

function bestAlignment(observed: Descriptor, icon: PreparedIcon, gray: boolean): number {
  let best = scoreAgainst(observed, icon.fine, gray);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const score = scoreAgainst(observed, shiftDescriptor(icon.fine, dx, dy), gray);
      if (score > best) best = score;
    }
  }
  if (best < 0.62) {
    for (const scale of [0.92, 1.08]) {
      const scaled = renderIcon(icon.icon, icon.fine.width, icon.fine.height, scale, [36, 36, 44]);
      const score = scoreAgainst(observed, scaled, gray);
      if (score > best) best = score;
    }
  }
  return best;
}

function scoreAgainst(observed: Descriptor, reference: Descriptor, gray: boolean): number {
  const mask = new Float32Array(observed.mask.length);
  for (let i = 0; i < mask.length; i++) mask[i] = observed.mask[i] > 0 && reference.mask[i] > 0.25 ? 1 : 0;
  const grayScore = correlation(observed.gray, reference.gray, mask);
  const edgeScore = correlation(observed.edge, reference.edge, mask);
  const penalty = gray ? 0 : colorPenalty(observed.chroma, reference.chroma, mask);
  return 0.7 * grayScore + 0.3 * edgeScore - penalty;
}

function describeCrop(crop: Raster, slotWidth: number, slotHeight: number, cell: number): Descriptor {
  const width = Math.max(8, slotWidth * cell);
  const height = Math.max(8, slotHeight * cell);
  const gray = new Float32Array(width * height);
  const chroma = new Float32Array(width * height * 3);
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const srcY = Math.min(crop.height - 1, Math.floor((y + 0.5) * crop.height / height));
    for (let x = 0; x < width; x++) {
      const srcX = Math.min(crop.width - 1, Math.floor((x + 0.5) * crop.width / width));
      const i = (srcY * crop.width + srcX) * 4;
      const r = crop.data[i];
      const g = crop.data[i + 1];
      const b = crop.data[i + 2];
      const index = y * width + x;
      gray[index] = (r + g + b) / 3;
      const sum = r + g + b;
      if (sum >= 40) {
        chroma[index * 3] = r / sum;
        chroma[index * 3 + 1] = g / sum;
        chroma[index * 3 + 2] = b / sum;
      }
      mask[index] = cornerMasked(slotWidth, slotHeight, x, y, width, height) ? 0 : 1;
    }
  }
  return { width, height, gray, edge: sobel(gray, width, height), chroma, mask };
}

function renderIcon(
  icon: CachedIcon,
  width: number,
  height: number,
  scale: number,
  ground: [number, number, number],
): Descriptor {
  const gray = new Float32Array(width * height);
  const chroma = new Float32Array(width * height * 3);
  const mask = new Float32Array(width * height);
  const art = icon.image;
  const fit = Math.min((width * 0.96) / art.width, (height * 0.96) / art.height) * scale;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const srcX = (x - (width - art.width * fit) / 2) / fit;
      const srcY = (y - (height - art.height * fit) / 2) / fit;
      let r = ground[0];
      let g = ground[1];
      let b = ground[2];
      let alpha = 0;
      if (srcX >= 0 && srcY >= 0 && srcX < art.width - 1 && srcY < art.height - 1) {
        const sample = sampleBilinear(art, srcX, srcY);
        alpha = sample[3] / 255;
        r = sample[0] * alpha + ground[0] * (1 - alpha);
        g = sample[1] * alpha + ground[1] * (1 - alpha);
        b = sample[2] * alpha + ground[2] * (1 - alpha);
      }
      gray[index] = (r + g + b) / 3;
      const sum = r + g + b;
      if (sum >= 40) {
        chroma[index * 3] = r / sum;
        chroma[index * 3 + 1] = g / sum;
        chroma[index * 3 + 2] = b / sum;
      }
      mask[index] = alpha;
    }
  }
  return { width, height, gray, edge: sobel(gray, width, height), chroma, mask };
}

function shiftDescriptor(source: Descriptor, dx: number, dy: number): Descriptor {
  const { width, height } = source;
  const gray = new Float32Array(width * height);
  const edge = new Float32Array(width * height);
  const mask = new Float32Array(width * height);
  const chroma = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const di = y * width + x;
      const si = sy * width + sx;
      gray[di] = source.gray[si];
      edge[di] = source.edge[si];
      mask[di] = source.mask[si];
      chroma[di * 3] = source.chroma[si * 3];
      chroma[di * 3 + 1] = source.chroma[si * 3 + 1];
      chroma[di * 3 + 2] = source.chroma[si * 3 + 2];
    }
  }
  return { width, height, gray, edge, chroma, mask };
}

function silhouetteIndices(mask: Float32Array): Int32Array {
  const hits: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] > 0.25) hits.push(i);
  }
  return Int32Array.from(hits);
}

function silhouetteCorrelation(a: Float32Array, b: Float32Array, cropMask: Float32Array, silhouette: Int32Array): number {
  let n = 0;
  let sa = 0;
  let sb = 0;
  let aa = 0;
  let bb = 0;
  let ab = 0;
  for (let k = 0; k < silhouette.length; k++) {
    const i = silhouette[k];
    if (cropMask[i] <= 0) continue;
    n += 1;
    sa += a[i];
    sb += b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
    ab += a[i] * b[i];
  }
  if (n < 8) return -1;
  const denom = Math.sqrt(Math.max(1e-6, (aa - (sa * sa) / n) * (bb - (sb * sb) / n)));
  return (ab - (sa * sb) / n) / denom;
}

function correlation(a: Float32Array, b: Float32Array, mask: Float32Array): number {
  let n = 0;
  let sa = 0;
  let sb = 0;
  let aa = 0;
  let bb = 0;
  let ab = 0;
  for (let i = 0; i < a.length; i++) {
    if (mask[i] <= 0) continue;
    n += 1;
    sa += a[i];
    sb += b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
    ab += a[i] * b[i];
  }
  if (n < 8) return -1;
  const denom = Math.sqrt(Math.max(1e-6, (aa - (sa * sa) / n) * (bb - (sb * sb) / n)));
  return (ab - (sa * sb) / n) / denom;
}

function colorPenalty(a: Float32Array, b: Float32Array, mask: Float32Array): number {
  let distance = 0;
  let saturation = 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] <= 0) continue;
    const j = i * 3;
    if (a[j] + a[j + 1] + a[j + 2] < 0.2 || b[j] + b[j + 1] + b[j + 2] < 0.2) continue;
    saturation += Math.max(a[j], a[j + 1], a[j + 2]) - Math.min(a[j], a[j + 1], a[j + 2]);
    distance += Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2]);
    n += 1;
  }
  if (n <= 12 || saturation / n <= 0.1) return 0;
  return 0.45 * (distance / n);
}

function describeAppearance(crop: Raster): ItemAppearance {
  let saturation = 0;
  let count = 0;
  for (let i = 0; i < crop.data.length; i += 16) {
    const r = crop.data[i];
    const g = crop.data[i + 1];
    const b = crop.data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 28) continue;
    saturation += max - min;
    count += 1;
  }
  const mean = count ? saturation / count : 0;
  return { saturation: mean, gray: mean < 18 };
}

function sampleGround(crop: Raster): [number, number, number] {
  const points = [
    [2, Math.floor(crop.height * 0.55)],
    [Math.floor(crop.width * 0.5), 2],
    [crop.width - 3, Math.floor(crop.height * 0.45)],
    [Math.floor(crop.width * 0.45), crop.height - 3],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= crop.width || y >= crop.height) continue;
    const i = (y * crop.width + x) * 4;
    r += crop.data[i];
    g += crop.data[i + 1];
    b += crop.data[i + 2];
    n += 1;
  }
  return n ? [r / n, g / n, b / n] : [36, 36, 44];
}

function cornerMasked(slotWidth: number, slotHeight: number, x: number, y: number, width: number, height: number): boolean {
  if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return true;
  if (slotWidth !== 1 || slotHeight !== 1) return false;
  const stack = x < width * 0.38 && y < height * 0.42;
  const deferred = x > width * 0.58 && y > height * 0.58;
  return stack || deferred;
}

function sobel(gray: Float32Array, width: number, height: number): Float32Array {
  const edge = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx = gray[y * width + x + 1] - gray[y * width + x - 1];
      const gy = gray[(y + 1) * width + x] - gray[(y - 1) * width + x];
      edge[y * width + x] = Math.abs(gx) + Math.abs(gy);
    }
  }
  return edge;
}

function sampleBilinear(image: Raster, x: number, y: number): [number, number, number, number] {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const p00 = image.data[(y0 * image.width + x0) * 4 + c];
    const p10 = image.data[(y0 * image.width + x1) * 4 + c];
    const p01 = image.data[(y1 * image.width + x0) * 4 + c];
    const p11 = image.data[(y1 * image.width + x1) * 4 + c];
    out[c] = p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy;
  }
  return out;
}
