import { cropRaster, Raster, Rect } from "./recognition/image.js";

export interface TickFrame {
  method: string;
  width: number;
  height: number;
  x: number;
  y: number;
  dpiScale: number;
  captureMs: number;
  gapMs: number;
  image: Raster;
}

/** One PrintWindow (or helper) frame supplies every cheap check and region read for this tick. */
export function cropTick(frame: TickFrame, rect: Rect): { image: Raster; rectX: number; rectY: number } {
  const image = cropRaster(frame.image, rect);
  const x = Math.max(0, Math.min(frame.image.width - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(frame.image.height - 1, Math.round(rect.y)));
  return { image, rectX: x, rectY: y };
}

export function frameIsBlank(image: Raster): boolean {
  if (image.width < 8 || image.height < 8 || image.data.length < image.width * image.height * 4) return true;
  let lit = 0;
  let samples = 0;
  const stepX = Math.max(1, Math.floor(image.width / 8));
  const stepY = Math.max(1, Math.floor(image.height / 8));
  for (let y = 0; y < image.height; y += stepY) {
    for (let x = 0; x < image.width; x += stepX) {
      const i = (y * image.width + x) * 4;
      samples += 1;
      if (image.data[i] + image.data[i + 1] + image.data[i + 2] > 12) lit += 1;
    }
  }
  return samples > 0 && lit === 0;
}

export function frameIsInvalid(image: Raster): boolean {
  return image.width < 8 || image.height < 8 || image.data.length !== image.width * image.height * 4;
}
