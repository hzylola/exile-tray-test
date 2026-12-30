import { Rect } from "./recognition/image.js";
import { FrameSignature, signatureDistance } from "./frameSignature.js";

export interface TooltipMemory {
  rect: Rect | null;
  failed: boolean;
  signature: FrameSignature | null;
}

export function emptyTooltipMemory(): TooltipMemory {
  return { rect: null, failed: false, signature: null };
}

/** Same tooltip if the boxes overlap and neither edge moved by more than a small margin. */
export function sameTooltip(a: Rect | null, b: Rect | null, slack = 18): boolean {
  if (!a || !b) return false;
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (overlapX <= 0 || overlapY <= 0) return false;
  return Math.abs(a.x - b.x) <= slack
    && Math.abs(a.y - b.y) <= slack
    && Math.abs(a.width - b.width) <= slack * 2
    && Math.abs(a.height - b.height) <= slack * 2;
}

/** A different rumour box in the same place changes the sampled pixels. */
export function tooltipContentChanged(previous: FrameSignature | null, next: FrameSignature | null, tolerance = 1.15): boolean {
  if (!previous || !next) return false;
  return signatureDistance(previous, next) > tolerance;
}

export type TooltipAction = "keep" | "hide" | "scan" | "ignore-failed";

export function decideTooltipAction(
  memory: TooltipMemory,
  mapOpen: boolean,
  tooltip: Rect | null,
  signature: FrameSignature | null = null,
): TooltipAction {
  if (!mapOpen || !tooltip) return "hide";
  if (memory.rect && sameTooltip(memory.rect, tooltip) && !tooltipContentChanged(memory.signature, signature)) {
    return memory.failed ? "ignore-failed" : "keep";
  }
  return "scan";
}
