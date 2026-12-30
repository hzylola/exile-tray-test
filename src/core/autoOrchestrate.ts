import { SavedArea } from "./calibration.js";
import { decideTooltipAction, emptyTooltipMemory, TooltipMemory } from "./tooltipWatch.js";
import { Rect } from "./recognition/image.js";
import { FrameSignature } from "./frameSignature.js";

export type AutoRoute = "expedition" | "altars" | "logbook";

export interface AutoMemory {
  showing: AutoRoute | null;
  tooltip: TooltipMemory;
  altarsGridSaved: boolean;
}

export function emptyAutoMemory(): AutoMemory {
  return { showing: null, tooltip: emptyTooltipMemory(), altarsGridSaved: false };
}

export type KeepAction = "keep" | "hide" | "scan" | "ignore";

/** While a panel stays open, Runes may rescan on pixel change. Altars and logbook do not. */
export function decideKeep(input: {
  showing: AutoRoute | null;
  target: "map" | "expedition" | "altars" | "logbook" | null;
  kind: AutoRoute | "none";
  pixelsClose: boolean;
  mapOpen: boolean;
  tooltip: Rect | null;
  tooltipMemory: TooltipMemory;
  tooltipSignature?: FrameSignature | null;
}): KeepAction {
  if (!input.showing) return "scan";
  if (input.showing === "altars") {
    if (input.target === "altars") return "keep";
    return "hide";
  }
  if (input.showing === "logbook") {
    const action = decideTooltipAction(input.tooltipMemory, input.mapOpen, input.tooltip, input.tooltipSignature ?? null);
    if (action === "keep" || action === "ignore-failed") return action === "keep" ? "keep" : "ignore";
    if (action === "hide") return "hide";
    return "scan";
  }
  if (input.showing === "expedition" && input.target === "expedition" && input.pixelsClose) return "keep";
  if (input.showing === "expedition" && input.target !== "expedition") return "hide";
  return "scan";
}

export function logbookScanUsesFullFrame(): boolean {
  return true;
}

export function altarsLaterUsesSavedGrid(area: SavedArea | null): boolean {
  return Boolean(area?.rect && area.grid);
}

export function classifyAutoResult(route: string | null): "logbook" | "altars" | "expedition" {
  if (route === "logbook") return "logbook";
  if (route === "altars") return "altars";
  return "expedition";
}
