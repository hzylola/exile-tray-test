import { cropRaster, Raster, Rect } from "../image.js";
import { OcrEngine } from "../ocr.js";

const STACKABLE = new Set([
  "Currency",
  "Ritual",
  "Fragments",
  "Essences",
  "Runes",
  "SoulCores",
  "Expedition",
  "Breach",
  "Delirium",
  "Verisium",
  "Abyss",
  "UncutGems",
  "PrecursorTablets",
]);

export function categoryIsStackable(category: string): boolean {
  return STACKABLE.has(category);
}

/** Read a stack count from the top-left of a one-cell reward. Unreadable counts stay 1. */
export async function readStackCount(image: Raster, box: Rect, _ocr: OcrEngine | null): Promise<number> {
  const crop = cropRaster(image, {
    x: box.x,
    y: box.y,
    width: Math.max(6, Math.round(box.width * 0.42)),
    height: Math.max(6, Math.round(box.height * 0.38)),
  });
  const digits = readDigits(crop);
  if (!digits.length) return 1;
  const quantity = Number(digits.join(""));
  if (!Number.isFinite(quantity) || quantity <= 1 || quantity > 500) return 1;
  return quantity;
}

function readDigits(crop: Raster): string[] {
  const mask = digitMask(crop);
  const glyphs = components(mask, crop.width, crop.height)
    .filter((glyph) => glyph.count >= 5
      && glyph.x <= crop.width * 0.28
      && glyph.y <= crop.height * 0.35
      && glyph.h >= Math.max(5, crop.height * 0.38)
      && glyph.w <= Math.max(4, crop.width * 0.42)
      && glyph.h / Math.max(1, glyph.w) >= 1.15)
    .sort((a, b) => a.x - b.x);
  if (!glyphs.length) return [];
  const kept = [glyphs[0]];
  for (const glyph of glyphs.slice(1)) {
    const previous = kept[kept.length - 1];
    if (glyph.x - (previous.x + previous.w) > Math.max(2, crop.width * 0.08)) break;
    if (Math.abs(glyph.y - previous.y) > 2) break;
    kept.push(glyph);
  }
  const digits: string[] = [];
  for (const glyph of kept) {
    const digit = classifyDigit(mask, crop.width, glyph);
    if (digit == null) return [];
    digits.push(digit);
  }
  if (digits.length === 1 && digits[0] === "1") return ["1"];
  return digits;
}

function digitMask(crop: Raster): Uint8Array {
  const mask = new Uint8Array(crop.width * crop.height);
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const i = (y * crop.width + x) * 4;
      const r = crop.data[i];
      const g = crop.data[i + 1];
      const b = crop.data[i + 2];
      const lum = (r + g + b) / 3;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum >= 168 && sat <= 48) mask[y * crop.width + x] = 1;
    }
  }
  return mask;
}

interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  count: number;
}

function components(mask: Uint8Array, width: number, height: number): Glyph[] {
  const seen = new Uint8Array(mask.length);
  const glyphs: Glyph[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let count = 0;
    while (stack.length) {
      const p = stack.pop() ?? 0;
      const x = p % width;
      const y = (p / width) | 0;
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (!mask[ni] || seen[ni]) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    glyphs.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count });
  }
  return glyphs;
}

function classifyDigit(mask: Uint8Array, width: number, glyph: Glyph): string | null {
  const aspect = glyph.h / Math.max(1, glyph.w);
  const fill = glyph.count / Math.max(1, glyph.w * glyph.h);
  if (aspect >= 1.7 && fill >= 0.35 && fill <= 0.85) return "1";
  if (glyph.w < 3 || glyph.h < 5) return null;
  const sample = sampleGlyph(mask, width, glyph);
  let best = "";
  let bestScore = 0.62;
  for (const [digit, template] of DIGITS) {
    const score = templateScore(sample, template);
    if (score > bestScore) {
      bestScore = score;
      best = digit;
    }
  }
  return best || null;
}

function sampleGlyph(mask: Uint8Array, width: number, glyph: Glyph): number[] {
  const out: number[] = [];
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 5; x++) {
      const sx = glyph.x + Math.min(glyph.w - 1, Math.floor((x + 0.5) * glyph.w / 5));
      const sy = glyph.y + Math.min(glyph.h - 1, Math.floor((y + 0.5) * glyph.h / 7));
      out.push(mask[sy * width + sx]);
    }
  }
  return out;
}

function templateScore(sample: number[], template: number[]): number {
  let hit = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === template[i]) hit += 1;
  return hit / sample.length;
}

const DIGITS: Array<[string, number[]]> = [
  ["0", [0, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0]],
  ["1", [0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0]],
  ["2", [0, 1, 1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1]],
  ["3", [1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0]],
  ["4", [0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]],
  ["5", [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0]],
  ["6", [0, 1, 1, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0]],
  ["7", [1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0]],
  ["8", [0, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0]],
  ["9", [0, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0]],
];
