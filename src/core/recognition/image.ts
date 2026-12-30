import { decode as decodeWebp } from "@cwasm/webp";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel. */
  data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);

export function decodeImage(bytes: Buffer): Raster {
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(PNG_SIG)) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: png.data };
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(JPEG_SIG)) {
    const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    const decoded = decodeWebp(bytes);
    return { width: decoded.width, height: decoded.height, data: Uint8Array.from(decoded.data) };
  }
  throw new Error("The image is not a PNG, JPEG, or WebP.");
}

export function encodePng(image: Raster): Buffer {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  return PNG.sync.write(png);
}

export function createRaster(width: number, height: number, fill = 255): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill;
    data[i + 1] = fill;
    data[i + 2] = fill;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

export function clampRect(image: Raster, rect: Rect): Rect {
  const x = Math.max(0, Math.min(image.width - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(image.height - 1, Math.round(rect.y)));
  const right = Math.max(x + 1, Math.min(image.width, Math.round(rect.x + rect.width)));
  const bottom = Math.max(y + 1, Math.min(image.height, Math.round(rect.y + rect.height)));
  return { x, y, width: right - x, height: bottom - y };
}

export function cropRaster(image: Raster, rect: Rect): Raster {
  const box = clampRect(image, rect);
  const data = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const src = ((box.y + y) * image.width + box.x) * 4;
    const dst = y * box.width * 4;
    data.set(image.data.subarray(src, src + box.width * 4), dst);
  }
  return { width: box.width, height: box.height, data };
}

export function pixel(image: Raster, x: number, y: number): [number, number, number] {
  const i = (y * image.width + x) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2]];
}

export function luminance(image: Raster, x: number, y: number): number {
  const [r, g, b] = pixel(image, x, y);
  return (r + g + b) / 3;
}

export function resizeBilinear(image: Raster, width: number, height: number): Raster {
  const out = createRaster(width, height, 0);
  const xRatio = image.width / width;
  const yRatio = image.height / height;
  for (let y = 0; y < height; y++) {
    const srcY = Math.min(image.height - 1, (y + 0.5) * yRatio - 0.5);
    const y0 = Math.max(0, Math.floor(srcY));
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fy = srcY - y0;
    for (let x = 0; x < width; x++) {
      const srcX = Math.min(image.width - 1, (x + 0.5) * xRatio - 0.5);
      const x0 = Math.max(0, Math.floor(srcX));
      const x1 = Math.min(image.width - 1, x0 + 1);
      const fx = srcX - x0;
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const p00 = image.data[(y0 * image.width + x0) * 4 + c];
        const p10 = image.data[(y0 * image.width + x1) * 4 + c];
        const p01 = image.data[(y1 * image.width + x0) * 4 + c];
        const p11 = image.data[(y1 * image.width + x1) * 4 + c];
        const top = p00 + (p10 - p00) * fx;
        const bot = p01 + (p11 - p01) * fx;
        out.data[dst + c] = Math.round(top + (bot - top) * fy);
      }
      out.data[dst + 3] = 255;
    }
  }
  return out;
}

/** Scale a crop so its height is near targetHeight, then raise contrast for OCR. */
export function prepareOcrImage(crop: Raster, targetHeight = 68): Raster {
  const scale = Math.max(1, Math.round(targetHeight / Math.max(1, crop.height)));
  const scaled = resizeBilinear(crop, crop.width * scale, crop.height * scale);
  const contrasted = createRaster(scaled.width, scaled.height, 255);
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    const boosted = Math.max(0, Math.min(255, (lum - 128) * 1.75 + 128));
    contrasted.data[i] = boosted;
    contrasted.data[i + 1] = boosted;
    contrasted.data[i + 2] = boosted;
    contrasted.data[i + 3] = 255;
  }
  const pad = 16;
  const padded = createRaster(contrasted.width + pad * 2, contrasted.height + pad * 2, 255);
  for (let y = 0; y < contrasted.height; y++) {
    const src = y * contrasted.width * 4;
    const dst = ((y + pad) * padded.width + pad) * 4;
    padded.data.set(contrasted.data.subarray(src, src + contrasted.width * 4), dst);
  }
  return padded;
}

/** Stretch a dark crop using its own luminance range, then pad it for OCR. */
export function prepareDarkOcrImage(crop: Raster, targetHeight = 68): Raster {
  const scale = Math.max(1, Math.round(targetHeight / Math.max(1, crop.height)));
  const scaled = resizeBilinear(crop, crop.width * scale, crop.height * scale);
  const samples: number[] = [];
  for (let i = 0; i < scaled.data.length; i += 16) {
    samples.push((scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3);
  }
  samples.sort((a, b) => a - b);
  const low = samples[Math.floor(samples.length * 0.08)] ?? 0;
  const high = samples[Math.floor(samples.length * 0.92)] ?? 255;
  const span = Math.max(24, high - low);
  const contrasted = createRaster(scaled.width, scaled.height, 255);
  for (let i = 0; i < scaled.data.length; i += 4) {
    const lum = (scaled.data[i] + scaled.data[i + 1] + scaled.data[i + 2]) / 3;
    const boosted = Math.max(0, Math.min(255, ((lum - low) / span) * 255));
    contrasted.data[i] = boosted;
    contrasted.data[i + 1] = boosted;
    contrasted.data[i + 2] = boosted;
    contrasted.data[i + 3] = 255;
  }
  const pad = 16;
  const padded = createRaster(contrasted.width + pad * 2, contrasted.height + pad * 2, 255);
  for (let y = 0; y < contrasted.height; y++) {
    const src = y * contrasted.width * 4;
    const dst = ((y + pad) * padded.width + pad) * 4;
    padded.data.set(contrasted.data.subarray(src, src + contrasted.width * 4), dst);
  }
  return padded;
}

export function blit(dest: Raster, src: Raster, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dest.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dest.width) continue;
      const s = (y * src.width + x) * 4;
      const d = (ty * dest.width + tx) * 4;
      dest.data[d] = src.data[s];
      dest.data[d + 1] = src.data[s + 1];
      dest.data[d + 2] = src.data[s + 2];
      dest.data[d + 3] = 255;
    }
  }
}

export function fillRect(image: Raster, rect: Rect, color: [number, number, number], alpha = 1): void {
  const box = clampRect(image, rect);
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const i = (y * image.width + x) * 4;
      image.data[i] = Math.round(image.data[i] * (1 - alpha) + color[0] * alpha);
      image.data[i + 1] = Math.round(image.data[i + 1] * (1 - alpha) + color[1] * alpha);
      image.data[i + 2] = Math.round(image.data[i + 2] * (1 - alpha) + color[2] * alpha);
    }
  }
}

export function strokeRect(image: Raster, rect: Rect, color: [number, number, number], thickness = 2): void {
  fillRect(image, { x: rect.x, y: rect.y, width: rect.width, height: thickness }, color);
  fillRect(image, { x: rect.x, y: rect.y + rect.height - thickness, width: rect.width, height: thickness }, color);
  fillRect(image, { x: rect.x, y: rect.y, width: thickness, height: rect.height }, color);
  fillRect(image, { x: rect.x + rect.width - thickness, y: rect.y, width: thickness, height: rect.height }, color);
}
