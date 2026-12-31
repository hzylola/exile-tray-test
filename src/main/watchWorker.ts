import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";

os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
import { classifyRaster, RouteDecision, runeshapePresent } from "../core/router.js";
import { favoursCues } from "../core/windowCues.js";
import { cropRaster, decodeImage, encodePng, Raster } from "../core/recognition/image.js";
import { detectRuneshapePanelDetailed, expectedPanelRect } from "../core/recognition/panel.js";
import { findLogbookTooltip } from "../core/recognition/logbook.js";
import { probeTooltip } from "../core/autoWatch.js";
import { altarsRectForGrid, savedAltarsFitsWindow } from "../core/altarsRegion.js";
import { gridAgreesWithChrome, gridFromFavoursChrome } from "../core/recognition/altars/favoursChrome.js";
import { locateFavoursGrid } from "../core/recognition/altars/grid.js";
import { Rect } from "../core/recognition/image.js";
import { sampleFrame } from "../core/frameSignature.js";
import { regionStillMatches, savedGridStillPresent } from "../core/regionMatch.js";
import { FavoursGrid } from "../core/recognition/altars/grid.js";
import { cheapTargetFromImage } from "../core/cheapTarget.js";
import { SavedArea } from "../core/calibration.js";

interface WatchMessage {
  type?: string;
  requestId?: number;
  imagePath?: string;
  outPath?: string;
  kind?: string;
  windowWidth?: number;
  windowHeight?: number;
  runeshapeAuto?: boolean;
  altarsAuto?: boolean;
  logbookAuto?: boolean;
  expedition?: SavedArea | null;
  altars?: SavedArea | null;
  rect?: Rect;
  grid?: FavoursGrid | null;
}

function send(message: unknown): void {
  if (process.send) process.send(message);
}

process.on("message", (message: WatchMessage) => {
  if (message.type === "cheap" && message.imagePath) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const checked = cheapTargetFromImage(
        image,
        { width: message.windowWidth ?? image.width, height: message.windowHeight ?? image.height },
        {
          runeshapeAuto: message.runeshapeAuto !== false,
          altarsAuto: message.altarsAuto !== false,
          logbookAuto: message.logbookAuto !== false,
        },
        { expedition: message.expedition ?? null, altars: message.altars ?? null },
      );
      const signature = sampleFrame(image);
      const seen = checked.target === "map"
        ? probeTooltip(image, { width: message.windowWidth ?? image.width, height: message.windowHeight ?? image.height })
        : { tooltip: null, signature: null };
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: checked.kind, atlas: checked.kind === "logbook", elapsedMs: 0, reason: checked.cues },
        hash: signature.samples.join(","),
        samples: signature.samples,
        region: checked.rect,
        width: image.width,
        height: image.height,
        matches: Boolean(checked.target),
        target: checked.target,
        cues: checked.cues,
        tooltip: seen.tooltip,
        tooltipSamples: seen.signature?.samples ?? [],
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "tooltip" && message.imagePath) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const region = findLogbookTooltip(image);
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: region ? "logbook" : "none", atlas: Boolean(region), elapsedMs: 0, reason: region ? "tooltip" : "no tooltip" },
        hash: "",
        samples: [],
        region,
        grid: null,
        width: image.width,
        height: image.height,
        matches: Boolean(region),
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "crop" && message.imagePath && message.outPath && message.rect) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const cropped = cropRaster(image, message.rect);
      writeFileSync(message.outPath, encodePng(cropped));
      const signature = sampleFrame(cropped);
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: "none", atlas: false, elapsedMs: 0, reason: "crop" },
        hash: signature.samples.join(","),
        samples: signature.samples,
        region: message.rect,
        width: cropped.width,
        height: cropped.height,
        matches: true,
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "locate" && message.imagePath) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const kind = message.kind ?? "none";
      let region: Rect | null = null;
      let grid = null as ReturnType<typeof locateFavoursGrid>;
      if (kind === "expedition" && runeshapePresent(image)) {
        const panel = detectRuneshapePanelDetailed(image).detection?.panel ?? expectedPanelRect(image);
        // The reward reader scales the book with window height, so the scan crop
        // keeps the full window height and only the left panel strip.
        const badgeRoom = Math.round(image.height * 0.18);
        region = {
          x: 0,
          y: 0,
          width: Math.min(image.width, panel.x + panel.width + badgeRoom),
          height: image.height,
        };
      }
      if (kind === "altars" && favoursCues(image).open) {
        grid = locateFavoursGrid(image);
        const chrome = gridFromFavoursChrome(image);
        // Save a region only when the grid sits on the Favours chrome.
        // A line lock on a shifted crop can miss the close button and cut the window off.
        if (grid && chrome && gridAgreesWithChrome(grid, chrome)) region = altarsRectForGrid(grid, image);
        else grid = null;
      }
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: region ? kind : "none", atlas: false, elapsedMs: 0, reason: region ? "located" : "not located" },
        hash: "",
        samples: [],
        region,
        grid,
        width: image.width,
        height: image.height,
        matches: Boolean(region),
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "altars-fit" && message.imagePath && message.rect && message.grid) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const matches = savedAltarsFitsWindow(image, {
        rect: message.rect,
        grid: message.grid,
        windowWidth: image.width,
        windowHeight: image.height,
        dpiScale: 1,
      });
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: matches ? "altars" : "none", atlas: false, elapsedMs: 0, reason: matches ? "saved altars" : "altars region mismatch" },
        hash: "",
        samples: [],
        region: message.rect,
        grid: message.grid,
        width: image.width,
        height: image.height,
        matches,
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "grid" && message.imagePath && message.grid) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const matches = savedGridStillPresent(image, message.grid);
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind: matches ? "altars" : "none", atlas: false, elapsedMs: 0, reason: matches ? "saved grid" : "region failure" },
        hash: "",
        samples: [],
        region: null,
        grid: message.grid,
        width: image.width,
        height: image.height,
        matches,
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "region" && message.imagePath) {
    try {
      const image = decodeImage(readFileSync(message.imagePath));
      const kind = message.kind ?? "none";
      const signature = sampleFrame(image);
      send({
        type: "watch-result",
        requestId: message.requestId,
        decision: { kind, atlas: false, elapsedMs: 0, reason: "region" },
        hash: signature.samples.join(","),
        samples: signature.samples,
        region: { x: 0, y: 0, width: image.width, height: image.height },
        width: image.width,
        height: image.height,
        matches: regionStillMatches(image, kind),
        elapsedMs: 0,
      });
    } catch (error) {
      send({ type: "watch-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type !== "watch" || !message.imagePath) return;
  const started = Date.now();
  try {
    const image = decodeImage(readFileSync(message.imagePath));
    const decision = classifyRaster(image);
    const region = regionFor(image, decision);
    const signature = sampleFrame(image, region);
    send({
      type: "watch-result",
      requestId: message.requestId,
      decision,
      hash: signature.samples.join(","),
      samples: signature.samples,
      region,
      width: image.width,
      height: image.height,
      elapsedMs: Date.now() - started,
    });
  } catch (error) {
    send({
      type: "watch-error",
      requestId: message.requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

function regionFor(image: Raster, decision: RouteDecision): Rect | null {
  if (decision.kind === "expedition") {
    const detected = detectRuneshapePanelDetailed(image).detection;
    return detected?.panel ?? expectedPanelRect(image);
  }
  if (decision.kind === "logbook") return findLogbookTooltip(image);
  if (decision.kind === "altars") {
    const grid = locateFavoursGrid(image);
    const chrome = gridFromFavoursChrome(image);
    if (grid && chrome && gridAgreesWithChrome(grid, chrome)) {
      return {
        x: Math.round(grid.x),
        y: Math.round(grid.y),
        width: Math.round(grid.columns * grid.cell),
        height: Math.round(grid.rows * grid.cell),
      };
    }
    if (grid) return null;
    // A smoothed probe can classify Favours before the cell grid locks.
    return {
      x: Math.round(image.width * 0.18),
      y: Math.round(image.height * 0.16),
      width: Math.round(image.width * 0.36),
      height: Math.round(image.height * 0.62),
    };
  }
  return null;
}

send({ type: "hello" });
