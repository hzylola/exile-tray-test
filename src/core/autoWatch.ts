import { SavedArea, CalibrationState, migrateCalibration } from "./calibration.js";
import { decideKeep } from "./autoOrchestrate.js";
import { emptyConfirm, noteCheapCheck, noteFalseTrigger, ConfirmState } from "./confirmTarget.js";
import { FrameSignature, sampleFrame, signatureDistance } from "./frameSignature.js";
import { FavoursGrid } from "./recognition/altars/grid.js";
import { cropRaster, Raster, Rect } from "./recognition/image.js";
import { findLogbookTooltip } from "./recognition/logbook.js";
import { altarsCaptureForFrame, savedAltarsFitsWindow } from "./altarsRegion.js";
import { savedGridStillPresent } from "./regionMatch.js";
import { gridInRegion, pointInRect, rerollButtonRect } from "./rerollButton.js";
import { emptyTooltipMemory, sameTooltip, TooltipMemory } from "./tooltipWatch.js";

export type AutoKind = "altars" | "logbook" | "expedition";

export interface CaptureHints {
  tooltip: Rect | null;
  grid: FavoursGrid | null;
}

export interface AutoWatchState {
  showing: AutoKind | null;
  tooltip: TooltipMemory;
  hints: CaptureHints | null;
  confirm: ConfirmState;
  openedAt: number;
  leftDown: boolean;
  rerollBusy: boolean;
  rerollQueued: boolean;
  backoffUntil: number;
  altarsMisses: number;
  lastDecision: string;
  lastReason: string;
}

export function emptyAutoWatch(): AutoWatchState {
  return {
    showing: null,
    tooltip: emptyTooltipMemory(),
    hints: null,
    confirm: emptyConfirm(),
    openedAt: 0,
    leftDown: false,
    rerollBusy: false,
    rerollQueued: false,
    backoffUntil: 0,
    altarsMisses: 0,
    lastDecision: "idle",
    lastReason: "",
  };
}

/** Hide clears every auto field. A later tooltip or panel can scan again. */
export function hideAutoWatch(state: AutoWatchState, reason: string): AutoWatchState {
  return {
    ...emptyAutoWatch(),
    leftDown: state.leftDown,
    lastDecision: "hide",
    lastReason: reason,
  };
}

export function beginAutoCapture(state: AutoWatchState, hints: CaptureHints): AutoWatchState {
  return { ...state, hints };
}

export function endAutoCapture(state: AutoWatchState): AutoWatchState {
  return { ...state, hints: null };
}

/** Manual scans never reuse a region-relative grid or a tooltip from an earlier auto capture. */
export function hintsForScan(state: AutoWatchState, source: "auto" | "manual"): CaptureHints {
  if (source !== "auto" || !state.hints) return { tooltip: null, grid: null };
  return state.hints;
}

export function loadAutoCalibration(parsed: Parameters<typeof migrateCalibration>[0]): CalibrationState {
  return migrateCalibration(parsed).state;
}

export interface ProbeView {
  tooltip: Rect | null;
  signature: FrameSignature | null;
  mapOpen: boolean;
  altarsOpen: boolean;
}

export function probeTooltip(probe: Raster, windowSize: { width: number; height: number }): { tooltip: Rect | null; signature: FrameSignature | null } {
  const found = findLogbookTooltip(probe);
  if (!found) return { tooltip: null, signature: null };
  const sx = windowSize.width / Math.max(1, probe.width);
  const sy = windowSize.height / Math.max(1, probe.height);
  return {
    tooltip: {
      x: Math.round(found.x * sx),
      y: Math.round(found.y * sy),
      width: Math.round(found.width * sx),
      height: Math.round(found.height * sy),
    },
    signature: sampleFrame(probe, found),
  };
}

export type AutoAction = "keep" | "hide" | "scan" | "ignore" | "idle" | "confirm";

export function decideAutoAction(state: AutoWatchState, view: ProbeView, now: number): { state: AutoWatchState; action: AutoAction; reason: string } {
  if (now < state.backoffUntil) {
    return { state: { ...state, lastDecision: "idle", lastReason: "backoff" }, action: "idle", reason: "backoff" };
  }
  if (state.showing === "logbook") {
    const action = decideKeep({
      showing: "logbook",
      target: view.mapOpen ? "map" : null,
      kind: view.mapOpen ? "logbook" : "none",
      pixelsClose: true,
      mapOpen: view.mapOpen,
      tooltip: view.tooltip,
      tooltipMemory: state.tooltip,
      tooltipSignature: view.signature,
    });
    if (action === "keep" || action === "ignore") {
      return { state: { ...state, lastDecision: action, lastReason: action === "ignore" ? "failed tooltip unchanged" : "keep" }, action, reason: action };
    }
    if (action === "hide") {
      return { state: hideAutoWatch(state, view.mapOpen ? "tooltip closed" : "map closed"), action: "hide", reason: view.mapOpen ? "no tooltip" : "hide" };
    }
    return { state: { ...state, lastDecision: "scan", lastReason: "tooltip changed" }, action: "scan", reason: "tooltip changed" };
  }
  if (state.showing === "altars") {
    if (view.altarsOpen) return { state: { ...state, altarsMisses: 0, lastDecision: "keep", lastReason: "keep" }, action: "keep", reason: "keep" };
    const misses = state.altarsMisses + 1;
    if (misses < 2) return { state: { ...state, altarsMisses: misses, lastDecision: "keep", lastReason: "altars miss" }, action: "keep", reason: "keep" };
    return { state: hideAutoWatch(state, "altars closed"), action: "hide", reason: "hide" };
  }
  const target = view.mapOpen && view.tooltip ? "map" : view.altarsOpen ? "altars" : null;
  if (view.mapOpen && !view.tooltip) {
    return { state: { ...state, lastDecision: "idle", lastReason: "no tooltip" }, action: "idle", reason: "no tooltip" };
  }
  const noted = noteCheapCheck(state.confirm, target, now);
  if (noted.action === "idle") return { state: { ...state, confirm: noted.state, lastDecision: "idle", lastReason: "idle" }, action: "idle", reason: "idle" };
  if (noted.action === "confirm") return { state: { ...state, confirm: noted.state, lastDecision: "unconfirmed", lastReason: "unconfirmed" }, action: "confirm", reason: "unconfirmed" };
  return { state: { ...state, confirm: noted.state, lastDecision: "scan", lastReason: "scan" }, action: "scan", reason: "scan" };
}

export function noteAutoScanResult(
  state: AutoWatchState,
  kind: AutoKind,
  found: boolean,
  now: number,
  tooltip: Rect | null,
  signature: FrameSignature | null,
): AutoWatchState {
  if (found) {
    return {
      ...state,
      showing: kind,
      openedAt: now,
      tooltip: kind === "logbook" ? { rect: tooltip, failed: false, signature } : state.tooltip,
      hints: null,
      lastDecision: "scan",
      lastReason: "drew",
    };
  }
  if (kind === "logbook") {
    return {
      ...state,
      showing: "logbook",
      openedAt: state.openedAt || now,
      tooltip: { rect: tooltip, failed: true, signature },
      hints: null,
      lastDecision: "hide",
      lastReason: "failed tooltip",
    };
  }
  const reset = hideAutoWatch(state, "altars scan failed");
  return {
    ...reset,
    confirm: noteFalseTrigger(reset.confirm, "altars", now),
    backoffUntil: now + 1500,
    lastDecision: "hide",
    lastReason: "region failure",
  };
}

export interface ClickSample {
  left: boolean;
  leftPressed?: boolean;
  x: number;
  y: number;
  focused: boolean;
  now: number;
}

/** One reroll per press. A click held from before the panel opened, or while unfocused, is ignored. */
export function noteAltarsPress(
  state: AutoWatchState,
  sample: ClickSample,
  grid: FavoursGrid | null,
  windowOrigin: { x: number; y: number },
): { state: AutoWatchState; reroll: boolean } {
  const leftPressed = sample.leftPressed === true;
  const pressed = (leftPressed && !state.leftDown) || (sample.left && !state.leftDown);
  // A quick click can report leftPressed on one poll and left on the next. Hold the edge until the button is up.
  const next = { ...state, leftDown: sample.left || leftPressed };
  if (!pressed || !sample.focused || !grid || state.showing !== "altars") return { state: next, reroll: false };
  if (sample.now < state.openedAt) return { state: next, reroll: false };
  const button = rerollButtonRect(grid);
  if (!pointInRect(sample.x - windowOrigin.x, sample.y - windowOrigin.y, button)) return { state: next, reroll: false };
  if (state.rerollBusy) return { state: { ...next, rerollQueued: true }, reroll: false };
  return { state: { ...next, rerollBusy: true }, reroll: true };
}

export function finishReroll(state: AutoWatchState): { state: AutoWatchState; again: boolean } {
  if (state.rerollQueued) return { state: { ...state, rerollBusy: true, rerollQueued: false }, again: true };
  return { state: { ...state, rerollBusy: false, rerollQueued: false }, again: false };
}

export interface AutoPorts {
  now(): number;
  focused(): boolean;
  full(): Promise<Raster>;
  scanLogbook(image: Raster, tooltip: Rect | null): Promise<boolean>;
  scanAltars(image: Raster, grid: FavoursGrid | null): Promise<boolean>;
  show(kind: AutoKind): void;
  hide(): void;
}

export interface AutoFrame {
  probe: Raster;
  window: { width: number; height: number };
  mapOpen: boolean;
  altarsOpen: boolean;
}

/**
 * One automatic Altars or Logbook step. Capture, scan, and overlay are injected
 * so the live tray and the sequence tests run the same decisions.
 */
export async function advanceAutoWatch(
  state: AutoWatchState,
  frame: AutoFrame,
  ports: AutoPorts,
  calibration: { altars: SavedArea | null },
): Promise<{ state: AutoWatchState; calibration: { altars: SavedArea | null }; fullCaptures: number }> {
  const seen = probeTooltip(frame.probe, frame.window);
  const view: ProbeView = {
    tooltip: seen.tooltip,
    signature: seen.signature,
    mapOpen: frame.mapOpen,
    altarsOpen: frame.altarsOpen,
  };
  let fullCaptures = 0;
  const decided = decideAutoAction(state, view, ports.now());
  if (decided.action === "keep" || decided.action === "ignore" || decided.action === "idle" || decided.action === "confirm") {
    return { state: decided.state, calibration, fullCaptures };
  }
  if (decided.action === "hide") {
    ports.hide();
    return { state: decided.state, calibration, fullCaptures };
  }

  const image = await ports.full();
  fullCaptures += 1;
  if (view.mapOpen || state.showing === "logbook" || decided.reason === "tooltip changed") {
    const tooltip = findLogbookTooltip(image);
    if (!tooltip) {
      const next = hideAutoWatch(decided.state, "no tooltip");
      ports.hide();
      return { state: { ...next, lastReason: "no tooltip", confirm: noteFalseTrigger(next.confirm, "map", ports.now()) }, calibration, fullCaptures };
    }
    let next = beginAutoCapture(decided.state, { tooltip, grid: null });
    const hints = hintsForScan(next, "auto");
    const found = await ports.scanLogbook(image, hints.tooltip);
    next = endAutoCapture(next);
    next = noteAutoScanResult(next, "logbook", found, ports.now(), tooltip, seen.signature);
    if (found) ports.show("logbook");
    else ports.hide();
    return { state: next, calibration, fullCaptures };
  }

  let area = calibration.altars;
  if (area && !savedAltarsFitsWindow(image, area)) {
    const recovered = altarsCaptureForFrame(image, null);
    area = recovered
      ? { rect: recovered.rect, grid: recovered.grid, windowWidth: image.width, windowHeight: image.height, dpiScale: area.dpiScale }
      : null;
    calibration = { altars: area };
  }
  const cropped = area ? cropRaster(image, area.rect) : image;
  const grid = area?.grid ? gridInRegion(area.grid, area.rect) : null;
  if (area?.grid && grid && !savedGridStillPresent(cropped, grid)) {
    const next = noteAutoScanResult(hideAutoWatch(decided.state, "region failure"), "altars", false, ports.now(), null, null);
    ports.hide();
    return { state: next, calibration, fullCaptures };
  }
  let next = beginAutoCapture(decided.state, { tooltip: null, grid });
  const hints = hintsForScan(next, "auto");
  let found = await ports.scanAltars(cropped, hints.grid);
  if (!found) found = await ports.scanAltars(cropped, hints.grid);
  next = endAutoCapture(next);
  next = noteAutoScanResult(next, "altars", found, ports.now(), null, null);
  if (found) ports.show("altars");
  else ports.hide();
  return { state: next, calibration, fullCaptures };
}

export async function rerollAutoWatch(
  state: AutoWatchState,
  ports: AutoPorts,
  calibration: { altars: SavedArea | null },
): Promise<{ state: AutoWatchState; fullCaptures: number }> {
  let area = calibration.altars;
  if (!area?.grid) {
    const next = hideAutoWatch(state, "altars scan failed");
    ports.hide();
    return { state: finishReroll(next).state, fullCaptures: 0 };
  }
  let fullCaptures = 0;
  let found = false;
  for (let attempt = 0; attempt < 2 && !found; attempt++) {
    const image = await ports.full();
    fullCaptures += 1;
    if (!savedAltarsFitsWindow(image, area)) {
      const recovered = altarsCaptureForFrame(image, null);
      if (!recovered) continue;
      area = { rect: recovered.rect, grid: recovered.grid, windowWidth: image.width, windowHeight: image.height, dpiScale: area.dpiScale };
    }
    const cropped = cropRaster(image, area.rect);
    const grid = area.grid ? gridInRegion(area.grid, area.rect) : null;
    if (!grid || !savedGridStillPresent(cropped, grid)) continue;
    let next = beginAutoCapture(state, { tooltip: null, grid });
    found = await ports.scanAltars(cropped, hintsForScan(next, "auto").grid);
    state = endAutoCapture(next);
  }
  let next = noteAutoScanResult(state, "altars", found, ports.now(), null, null);
  if (found) ports.show("altars");
  else ports.hide();
  const finished = finishReroll(next);
  if (finished.again) return rerollAutoWatch(finished.state, ports, calibration);
  return { state: finished.state, fullCaptures };
}

export function tooltipMoved(previous: Rect | null, next: Rect | null): boolean {
  return Boolean(previous && next && !sameTooltip(previous, next));
}

export function signatureGap(previous: FrameSignature | null, next: FrameSignature | null): number {
  return signatureDistance(previous, next);
}
