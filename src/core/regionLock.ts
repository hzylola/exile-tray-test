import { Rect } from "./recognition/image.js";

export type LockKind = "expedition" | "altars" | "logbook";

export interface RegionLock {
  kind: LockKind;
  rect: Rect;
  captureWidth: number;
  captureHeight: number;
  windowWidth: number;
  windowHeight: number;
  dpiScale: number;
}

export interface WindowMetrics {
  windowWidth: number;
  windowHeight: number;
  dpiScale: number;
}

export function lockMatchesWindow(lock: RegionLock | null, metrics: WindowMetrics): boolean {
  if (!lock) return false;
  if (lock.windowWidth !== metrics.windowWidth || lock.windowHeight !== metrics.windowHeight) return false;
  return Math.abs(lock.dpiScale - metrics.dpiScale) < 0.01;
}

export function regionInsideCapture(lock: RegionLock, captureWidth: number, captureHeight: number): boolean {
  const rect = lock.rect;
  return rect.x >= 0 && rect.y >= 0 && rect.width >= 8 && rect.height >= 8
    && rect.x + rect.width <= captureWidth + 1
    && rect.y + rect.height <= captureHeight + 1;
}

/** Map a rectangle found on a probe back onto the full capture. */
export function scaleRect(rect: Rect, from: { width: number; height: number }, to: { width: number; height: number }): Rect {
  const sx = to.width / Math.max(1, from.width);
  const sy = to.height / Math.max(1, from.height);
  return {
    x: Math.max(0, Math.round(rect.x * sx)),
    y: Math.max(0, Math.round(rect.y * sy)),
    width: Math.max(1, Math.round(rect.width * sx)),
    height: Math.max(1, Math.round(rect.height * sy)),
  };
}
