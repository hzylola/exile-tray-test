export interface PlaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RumourRowBox {
  y: number;
  height: number;
}

export type BadgeSide = "left" | "right" | "above" | "below";

export interface PlacedRumourBadge {
  x: number;
  y: number;
  side: BadgeSide;
  width: number;
  height: number;
}

const GAP = 8;

/** Prefer the side of the tooltip with more room. Fall back to above or below. */
export function chooseRumourSide(tooltip: PlaceRect, screen: { width: number; height: number }, badgeWidth: number): BadgeSide {
  const rightRoom = screen.width - (tooltip.x + tooltip.width);
  const leftRoom = tooltip.x;
  if (rightRoom >= badgeWidth + GAP && rightRoom >= leftRoom) return "right";
  if (leftRoom >= badgeWidth + GAP) return "left";
  if (rightRoom >= badgeWidth + GAP) return "right";
  const belowRoom = screen.height - (tooltip.y + tooltip.height);
  const aboveRoom = tooltip.y;
  if (belowRoom >= 28 && belowRoom >= aboveRoom) return "below";
  if (aboveRoom >= 28) return "above";
  return rightRoom >= leftRoom ? "right" : "left";
}

export function placeRumourBadges(
  tooltip: PlaceRect,
  rows: RumourRowBox[],
  screen: { width: number; height: number },
  badgeWidth: number,
  badgeHeight = 22,
): PlacedRumourBadge[] {
  const side = chooseRumourSide(tooltip, screen, badgeWidth);
  return rows.map((row, index) => {
    const width = Math.min(badgeWidth, Math.max(40, screen.width - 8));
    const height = badgeHeight;
    let x = tooltip.x + tooltip.width + GAP;
    let y = row.y + row.height / 2;
    if (side === "left") x = tooltip.x - GAP - width;
    if (side === "above") {
      x = tooltip.x;
      y = tooltip.y - GAP - height / 2 - (rows.length - 1 - index) * (height + 4);
    }
    if (side === "below") {
      x = tooltip.x;
      y = tooltip.y + tooltip.height + GAP + height / 2 + index * (height + 4);
    }
    x = clamp(x, 4, Math.max(4, screen.width - width - 4));
    y = clamp(y, height / 2 + 4, Math.max(height / 2 + 4, screen.height - height / 2 - 4));
    return { x, y, side, width, height };
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
