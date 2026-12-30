export interface PlaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Keep the overlay on the game window. Region badges are offset into that window. */
export function badgeFraction(
  anchor: { x: number; y: number },
  capture: PlaceRect,
  windowRect: PlaceRect,
): { x: number; y: number } {
  const width = Math.max(1, windowRect.width);
  const height = Math.max(1, windowRect.height);
  return {
    x: (capture.x - windowRect.x + anchor.x) / width,
    y: (capture.y - windowRect.y + anchor.y) / height,
  };
}

export function samePlace(a: PlaceRect | null, b: PlaceRect): boolean {
  return Boolean(a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}
