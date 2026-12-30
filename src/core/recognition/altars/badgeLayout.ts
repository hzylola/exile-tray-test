import { badgeFontPx } from "../../prices/displayCurrency.js";
import { Rect } from "../image.js";

export interface RitualBadgeLayoutInput {
  priceText: string;
  sizePx: number;
  box: Rect;
  anchor: { x: number; y: number };
  trend?: string | null;
  low?: { text: string } | null;
  high?: { text: string } | null;
}

export interface PlacedRitualBadge {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Same size steps as Expedition price badges. Ritual never goes below 13px. */
export function ritualBadgeSizePx(chaos: number | null, divine: number | null, chaosPerDivine: number | null): number {
  return Math.max(13, badgeFontPx(chaos, divine, chaosPerDivine));
}

/** Width of a normal badge: 13px text, 0.54em side padding, border, and an optional trend mark. */
export function estimateRitualBadgeWidth(badge: RitualBadgeLayoutInput): number {
  const size = Math.max(13, badge.sizePx || 13);
  const text = badge.low && badge.high
    ? `${badge.low.text} – ${badge.high.text}`
    : badge.priceText;
  const glyphs = Math.max(1, text.length);
  const padding = size * 0.54 * 2 + 2;
  const trend = badge.trend ? size * 1.3 : 0;
  return Math.ceil(glyphs * size * 0.62 + padding + trend);
}

export function ritualBadgeHeight(sizePx: number): number {
  const size = Math.max(13, sizePx || 13);
  return Math.ceil(size * 1.25 + size * 0.15 * 2 + 2);
}

/**
 * Keep each badge centred on its item's bottom edge, then nudge neighbours
 * apart and clamp the row so every badge stays on screen. A badge may be
 * wider than the item.
 */
export function layoutRitualBadges(
  badges: RitualBadgeLayoutInput[],
  screen: { width: number; height: number },
): PlacedRitualBadge[] {
  const placed = badges.map((badge) => {
    const width = estimateRitualBadgeWidth(badge);
    const height = ritualBadgeHeight(badge.sizePx);
    return {
      x: badge.anchor.x,
      y: badge.anchor.y,
      width,
      height,
    };
  });
  const order = placed.map((_, index) => index).sort((a, b) => placed[a].y - placed[b].y || placed[a].x - placed[b].x);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < order.length; i++) {
      const prev = placed[order[i - 1]];
      const current = placed[order[i]];
      if (Math.abs(prev.y - current.y) > Math.max(prev.height, current.height)) continue;
      const prevRight = prev.x + prev.width / 2;
      const currentLeft = current.x - current.width / 2;
      const gap = 4;
      if (currentLeft >= prevRight + gap) continue;
      const overlap = prevRight + gap - currentLeft;
      prev.x -= overlap / 2;
      current.x += overlap / 2;
    }
    for (const badge of placed) {
      const half = badge.width / 2;
      badge.x = Math.min(screen.width - half - 2, Math.max(half + 2, badge.x));
      badge.y = Math.min(screen.height - 2, Math.max(badge.height + 2, badge.y));
    }
  }
  return placed;
}
