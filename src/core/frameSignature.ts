import { Raster, Rect } from "./recognition/image.js";

export interface FrameSignature {
  samples: number[];
}

const COLS = 24;
const ROWS = 16;

/** Quantized samples of one window. Probe frames and region crops use this same sampler. */
export function sampleFrame(image: Raster, region?: Rect | null): FrameSignature {
  const box = region && region.width > 2 && region.height > 2
    ? region
    : { x: 0, y: 0, width: image.width, height: image.height };
  const samples: number[] = [];
  for (let row = 0; row < ROWS; row++) {
    const y = Math.min(image.height - 1, Math.max(0, box.y + Math.floor((row + 0.5) * box.height / ROWS)));
    for (let col = 0; col < COLS; col++) {
      const x = Math.min(image.width - 1, Math.max(0, box.x + Math.floor((col + 0.5) * box.width / COLS)));
      const i = (y * image.width + x) * 4;
      samples.push(image.data[i] >> 3, image.data[i + 1] >> 3, image.data[i + 2] >> 3);
    }
  }
  return { samples };
}

/** Mean absolute difference of the quantized samples. One-level capture noise stays near zero. */
export function signatureDistance(previous: FrameSignature | null, next: FrameSignature | null): number {
  if (!previous || !next || previous.samples.length === 0 || previous.samples.length !== next.samples.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < previous.samples.length; i++) sum += Math.abs(previous.samples[i] - next.samples[i]);
  return sum / previous.samples.length;
}

export function signaturesClose(previous: FrameSignature | null, next: FrameSignature | null, tolerance = 0.85): boolean {
  return signatureDistance(previous, next) <= tolerance;
}

export function encodeSignature(signature: FrameSignature): string {
  return signature.samples.join(",");
}

export function decodeSignature(text: string | null | undefined): FrameSignature | null {
  if (!text) return null;
  const samples = text.split(",").map((part) => Number(part));
  if (!samples.length || samples.some((value) => !Number.isFinite(value))) return null;
  return { samples };
}
