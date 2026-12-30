import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planAutoScan, autoDrawKind } from "../src/core/autoScanPath.js";
import { classifyAutoResult, decideKeep } from "../src/core/autoOrchestrate.js";
import { badgeFraction } from "../src/core/overlayPlace.js";
import { CaptureFault, isCaptureFault, shortCaptureReason } from "../src/core/captureFault.js";
import { migrateCalibration } from "../src/core/calibration.js";
import {
  advanceAutoWatch,
  emptyAutoWatch,
  endAutoCapture,
  hintsForScan,
  noteAltarsPress,
  rerollAutoWatch,
  AutoPorts,
} from "../src/core/autoWatch.js";
import { resizeBilinear } from "../src/core/recognition/image.js";
import { rerollButtonRect, pointInRect, gridInRegion } from "../src/core/rerollButton.js";
import { decideTooltipAction, emptyTooltipMemory, sameTooltip } from "../src/core/tooltipWatch.js";
import { StateShotBuffer } from "../src/core/stateShot.js";
import { cropRaster, decodeImage, encodePng } from "../src/core/recognition/image.js";
import { findLogbookTooltip, scanLogbookImage } from "../src/core/recognition/logbook.js";
import { locateFavoursGrid } from "../src/core/recognition/altars/grid.js";
import { scanRitualImage } from "../src/core/recognition/altars/scan.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { PriceLine } from "../src/core/prices/types.js";
import { regionStillMatches } from "../src/core/regionMatch.js";

const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const ICONS = "/tmp/ritual-cache/png";

const home = {
  logbook: `${INPUTS}/logbook-1.png`,
  ritual: `${INPUTS}/ritual-home-1.png`,
  ritualLater: `${INPUTS}/ritual-home-2.png`,
  runes: `${INPUTS}/expedition-bug5-misrouted-1.png`,
};
const work = {
  logbook: `${INPUTS}/logbook-work-1.png`,
  ritual: "/tmp/ritual-full/ritual-3.png",
  ritualLater: "/tmp/ritual-full/ritual-4.png",
  runes: `${INPUTS}/debug-052/a2/state-2026-12-30T06-11-02-351Z.png`,
};

const logbookFixtures = [
  `${INPUTS}/logbook-1.png`,
  `${INPUTS}/logbook-2.png`,
  `${INPUTS}/logbook-3.png`,
  `${INPUTS}/logbook-bug2-world-covered.png`,
  `${INPUTS}/src-logbook-1-left.png`,
  `${INPUTS}/src-logbook-2-left.png`,
  `${INPUTS}/src-logbook-3-left.png`,
  `${INPUTS}/logbook-051-stateshot-1.png`,
  `${INPUTS}/logbook-051-stateshot-2.png`,
  `${INPUTS}/logbook-051-stateshot-5.png`,
  `${INPUTS}/logbook-work-1.png`,
  `${INPUTS}/logbook-work-2.png`,
  `${INPUTS}/logbook-work-3.png`,
  `${INPUTS}/logbook-work-4.png`,
  `${INPUTS}/logbook-work-5.png`,
  `${INPUTS}/debug-052/a3/state-2026-12-30T05-56-51-960Z.png`,
  `${INPUTS}/debug-053/logbook-missed-sulphite-overlay.png`,
  `${INPUTS}/debug-053/rec/2026-12-30T07-47-13-740Z-scan.png`,
];

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

describe("0.5.6 logbook auto path", () => {
  it("finds every fixture tooltip on the full frame and rejects the old crop", () => {
    for (const path of logbookFixtures) {
      expect(existsSync(path), path).toBe(true);
      const image = decodeImage(readFileSync(path));
      const plan = planAutoScan(image);
      expect(plan.route, path).toBe("logbook");
      expect(plan.capture, path).toBe("full");
      expect(plan.tooltip, path).toBeTruthy();
      expect(plan.scanImage.width, path).toBe(image.width);
      const crop = cropRaster(image, plan.tooltip!);
      expect(findLogbookTooltip(crop), path).toBeNull();
    }
  }, 30000);

  it.skipIf(!existsSync(home.logbook))("reads home rumours from the full frame and draws in window coordinates", async () => {
    const image = decodeImage(readFileSync(home.logbook));
    const plan = planAutoScan(image);
    const ocr = createTesseractEngine();
    const scan = await scanLogbookImage(encodePng(plan.scanImage), ocr, undefined, plan.tooltip);
    await ocr.close?.();
    expect(autoDrawKind("logbook", scan)).toBe("logbook");
    expect(classifyAutoResult("logbook")).toBe("logbook");
    expect(scan.found).toBe(true);
    expect(scan.badges.length).toBeGreaterThan(0);
    expect(scan.imageWidth).toBe(image.width);
    const badge = scan.badges[0];
    expect(badge.anchor.x).toBeGreaterThan(plan.tooltip!.x);
    const placed = badgeFraction(badge.anchor, { x: 0, y: 0, width: image.width, height: image.height }, { x: 0, y: 0, width: image.width, height: image.height });
    expect(placed.x).toBeGreaterThan(0.1);
    expect(placed.x).toBeLessThan(0.9);
  }, 30000);

  it.skipIf(!existsSync(work.logbook))("reads work rumours from the full frame", async () => {
    const image = decodeImage(readFileSync(work.logbook));
    const plan = planAutoScan(image);
    const ocr = createTesseractEngine();
    const scan = await scanLogbookImage(encodePng(plan.scanImage), ocr, undefined, plan.tooltip);
    await ocr.close?.();
    expect(scan.found).toBe(true);
    expect(scan.badges.length).toBeGreaterThan(0);
    expect(scan.tooltip?.x).toBe(plan.tooltip?.x);
  }, 30000);

  it("keeps the same tooltip, hides when it closes, and does not retry a failed read", () => {
    const rect = { x: 100, y: 80, width: 200, height: 140 };
    expect(sameTooltip(rect, { ...rect, x: 108 })).toBe(true);
    expect(decideTooltipAction({ rect, failed: false }, true, rect)).toBe("keep");
    expect(decideTooltipAction({ rect, failed: true }, true, rect)).toBe("ignore-failed");
    expect(decideTooltipAction({ rect, failed: false, signature: null }, true, null)).toBe("hide");
    expect(decideTooltipAction({ rect, failed: false, signature: null }, false, rect)).toBe("hide");
    expect(decideTooltipAction(emptyTooltipMemory(), true, null)).toBe("hide");
    expect(decideKeep({
      showing: "logbook",
      target: "map",
      kind: "logbook",
      pixelsClose: false,
      mapOpen: true,
      tooltip: rect,
      tooltipMemory: { rect, failed: false, signature: null },
    })).toBe("keep");
    expect(emptyTooltipMemory().failed).toBe(false);
  });
});

describe("0.5.6 Altars auto path", () => {
  it("puts the reroll button on the home and work Favours grids", () => {
    const shots = [home.ritual, home.ritualLater, `${INPUTS}/ritual-home-3.png`, work.ritual, work.ritualLater, "/tmp/ritual-full/ritual-5.png", "/tmp/ritual-full/ritual-6.png"];
    for (const path of shots) {
      expect(existsSync(path), path).toBe(true);
      const image = decodeImage(readFileSync(path));
      const grid = locateFavoursGrid(image);
      expect(grid, path).toBeTruthy();
      const button = rerollButtonRect(grid!);
      const measured = path.includes("ritual-home")
        ? { x: 384, y: 218 }
        : { x: 952, y: 290 };
      const wrong = path.includes("ritual-home") ? { x: 338, y: 212 } : { x: 891, y: 284 };
      expect(pointInRect(measured.x, measured.y, button), path).toBe(true);
      expect(pointInRect(wrong.x, wrong.y, button), path).toBe(false);
      expect(button.x, path).toBeGreaterThan(grid!.x + grid!.cell * 0.7);
      expect(button.x + button.width, path).toBeLessThan(grid!.x + grid!.cell * 2.3);
      expect(pointInRect(grid!.x + grid!.columns * grid!.cell + grid!.cell * 0.6, button.y + button.height / 2, button), path).toBe(false);
    }
  }, 60000);

  it("keeps Altars while the window stays open and does not rescan on pixel changes", () => {
    expect(decideKeep({
      showing: "altars",
      target: "altars",
      kind: "altars",
      pixelsClose: false,
      mapOpen: false,
      tooltip: null,
      tooltipMemory: emptyTooltipMemory(),
    })).toBe("keep");
    expect(decideKeep({
      showing: "altars",
      target: null,
      kind: "none",
      pixelsClose: false,
      mapOpen: false,
      tooltip: null,
      tooltipMemory: emptyTooltipMemory(),
    })).toBe("hide");
  });

  it.skipIf(!existsSync(home.ritual) || !existsSync(PRICES) || !existsSync(ICONS))("scans home Altars, then a later region with the saved grid", async () => {
    await altarsPath(home.ritual, home.ritualLater);
  }, 120000);

  it.skipIf(!existsSync(work.ritual) || !existsSync(PRICES) || !existsSync(ICONS))("scans work Altars, then a later region with the saved grid", async () => {
    await altarsPath(work.ritual, work.ritualLater);
  }, 120000);
});

async function altarsPath(firstPath: string, laterPath: string): Promise<void> {
  const first = decodeImage(readFileSync(firstPath));
  const planned = planAutoScan(first);
  expect(planned.route).toBe("altars");
  expect(planned.capture).toBe("full");
  expect(planned.grid).toBeTruthy();
  const firstScan = await scanRitualImage(encodePng(planned.scanImage), {
    prices: prices(),
    iconDir: ICONS,
    displayCurrency: "ecd",
    grid: planned.grid,
  });
  expect(firstScan.found).toBe(true);
  expect(firstScan.items.length).toBeGreaterThan(0);
  expect(autoDrawKind("altars", firstScan)).toBe("altars");

  const later = decodeImage(readFileSync(laterPath));
  const grid = locateFavoursGrid(first)!;
  const saved = {
    rect: planned.rect!,
    windowWidth: first.width,
    windowHeight: first.height,
    dpiScale: 1,
    grid,
  };
  const laterPlan = planAutoScan(later, { expedition: null, altars: saved });
  expect(laterPlan.capture).toBe("region");
  expect(regionStillMatches(laterPlan.scanImage, "altars")).toBe(true);
  const laterScan = await scanRitualImage(encodePng(laterPlan.scanImage), {
    prices: prices(),
    iconDir: ICONS,
    displayCurrency: "ecd",
    grid: laterPlan.grid,
  });
  expect(laterScan.found).toBe(true);
  expect(laterScan.items.length).toBeGreaterThan(0);
  const button = rerollButtonRect(grid);
  expect(pointInRect(button.x + 4, button.y + 4, button)).toBe(true);
  expect(gridInRegion(grid, laterPlan.rect!).x).toBeCloseTo(laterPlan.grid!.x, 5);
}

describe("0.5.6 Runes auto path", () => {
  it.skipIf(!existsSync(home.runes) || !existsSync(PRICES))("detects, crops, scans, and draws the home Runes panel", async () => {
    await runesPath(home.runes);
  }, 40000);

  it.skipIf(!existsSync(work.runes) || !existsSync(PRICES))("detects, crops, scans, and draws the work Runes panel", async () => {
    await runesPath(work.runes);
  }, 40000);
});

async function runesPath(path: string): Promise<void> {
  const image = decodeImage(readFileSync(path));
  const plan = planAutoScan(image);
  expect(plan.route).toBe("expedition");
  expect(plan.rect).toBeTruthy();
  expect(plan.scanImage.width).toBeLessThan(image.width);
  const ocr = createTesseractEngine();
  const scan = await scanRuneshapeImage(encodePng(plan.scanImage), { prices: prices(), displayCurrency: "ecd", ocr });
  await ocr.close?.();
  expect(scan.found).toBe(true);
  expect(scan.badges.length).toBeGreaterThan(0);
  expect(autoDrawKind("expedition", scan)).toBe("expedition");
  const windowRect = { x: 40, y: 20, width: image.width, height: image.height };
  const capture = { x: 40 + plan.origin.x, y: 20 + plan.origin.y, width: plan.scanImage.width, height: plan.scanImage.height };
  const placed = badgeFraction(scan.badges[0].anchor, capture, windowRect);
  expect(placed.x).toBeGreaterThan(0);
  expect(placed.x).toBeLessThan(0.7);
}

describe("0.5.6 overlay, capture faults, and state shot", () => {
  it("offsets a region badge into the full game window", () => {
    const placed = badgeFraction({ x: 10, y: 20 }, { x: 100, y: 50, width: 400, height: 300 }, { x: 0, y: 0, width: 1000, height: 500 });
    expect(placed.x).toBeCloseTo(0.11, 5);
    expect(placed.y).toBeCloseTo(0.14, 5);
  });

  it("treats helper crashes as capture faults and keeps the short reason", () => {
    expect(isCaptureFault(new CaptureFault("CreateFreeThreaded failed"))).toBe(true);
    expect(isCaptureFault(new CaptureFault("The requested rectangle could not be read"))).toBe(true);
    expect(isCaptureFault(new CaptureFault("D3D11 device failed"))).toBe(true);
    expect(isCaptureFault(new Error("The reward reader could not start."))).toBe(false);
    expect(isCaptureFault("The capture helper exited with code 3221225477.")).toBe(false);
    expect(shortCaptureReason("The capture helper exited with code 3221225477.")).toBe("helper crashed");
  });

  it("keeps the latest checked frame even when the check did not scan", () => {
    const shots = new StateShotBuffer();
    shots.rememberCheck({
      at: "2026-12-30T12:00:00.000Z",
      frame: Buffer.from("probe"),
      route: "none",
      decision: "pixel-miss",
      reason: "no target",
      imageWidth: 640,
      imageHeight: 360,
    });
    expect(shots.size).toBe(0);
    expect(shots.latestCheck()?.decision).toBe("pixel-miss");
    expect(shots.latestCheck()?.reason).toBe("no target");
    shots.clear();
    expect(shots.latestCheck()).toBeNull();
  });

  it("drops a v2 Altars calibration that has no grid and keeps Runes", () => {
    const migrated = migrateCalibration({
      version: 2,
      expedition: { rect: { x: 0, y: 0, width: 800, height: 1080 }, windowWidth: 1920, windowHeight: 1080, dpiScale: 1 },
      altars: { rect: { x: 200, y: 80, width: 700, height: 700 }, windowWidth: 1920, windowHeight: 1080, dpiScale: 1 },
    });
    expect(migrated.droppedAltars).toBe(true);
    expect(migrated.state.expedition?.rect.width).toBe(800);
    expect(migrated.state.altars).toBeNull();
  });
});

function probeOf(path: string) {
  const image = decodeImage(readFileSync(path));
  const probe = image.width <= 640 ? image : resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
  return { image, probe };
}

async function settle(
  state: ReturnType<typeof emptyAutoWatch>,
  frame: { probe: ReturnType<typeof decodeImage>; window: { width: number; height: number }; mapOpen: boolean; altarsOpen: boolean },
  ports: AutoPorts,
  calibration: { altars: { rect: { x: number; y: number; width: number; height: number }; windowWidth: number; windowHeight: number; dpiScale: number; grid?: ReturnType<typeof locateFavoursGrid> } | null },
) {
  let current = state;
  let fullCaptures = 0;
  let saved = calibration;
  for (let i = 0; i < 3; i++) {
    const stepped = await advanceAutoWatch(current, frame, ports, saved);
    current = stepped.state;
    saved = stepped.calibration;
    fullCaptures += stepped.fullCaptures;
    if (current.lastDecision !== "unconfirmed") break;
  }
  return { state: current, calibration: saved, fullCaptures };
}

describe("0.5.6 auto watch sequences", () => {
  it.skipIf(!existsSync(home.logbook) || !existsSync(`${INPUTS}/logbook-2.png`))("scans tooltip A, hides when it closes, then scans tooltip B", async () => {
    const a = probeOf(home.logbook);
    const b = probeOf(`${INPUTS}/logbook-2.png`);
    const closed = probeOf(home.runes);
    let scans = 0;
    const ports: AutoPorts = {
      now: () => 1000,
      focused: () => true,
      full: async () => (scans === 0 ? a.image : b.image),
      scanLogbook: async () => { scans += 1; return true; },
      scanAltars: async () => false,
      show: () => undefined,
      hide: () => undefined,
    };
    let state = emptyAutoWatch();
    const first = await settle(state, { probe: a.probe, window: { width: a.image.width, height: a.image.height }, mapOpen: true, altarsOpen: false }, ports, { altars: null });
    expect(first.state.showing).toBe("logbook");
    expect(scans).toBe(1);
    const kept = await advanceAutoWatch(first.state, { probe: a.probe, window: { width: a.image.width, height: a.image.height }, mapOpen: true, altarsOpen: false }, ports, { altars: null });
    expect(kept.state.lastDecision).toBe("keep");
    expect(kept.fullCaptures).toBe(0);
    const hidden = await advanceAutoWatch(kept.state, { probe: closed.probe, window: { width: closed.image.width, height: closed.image.height }, mapOpen: false, altarsOpen: false }, ports, { altars: null });
    expect(hidden.state.showing).toBeNull();
    expect(hidden.state.tooltip.rect).toBeNull();
    const second = await settle(hidden.state, { probe: b.probe, window: { width: b.image.width, height: b.image.height }, mapOpen: true, altarsOpen: false }, ports, { altars: null });
    expect(second.state.showing).toBe("logbook");
    expect(scans).toBe(2);
  }, 30000);

  it.skipIf(!existsSync(home.logbook))("does not rescan a tooltip that failed to read", async () => {
    const shot = probeOf(home.logbook);
    let scans = 0;
    const ports: AutoPorts = {
      now: () => 2000,
      focused: () => true,
      full: async () => shot.image,
      scanLogbook: async () => { scans += 1; return false; },
      scanAltars: async () => false,
      show: () => undefined,
      hide: () => undefined,
    };
    const opened = await settle(emptyAutoWatch(), { probe: shot.probe, window: { width: shot.image.width, height: shot.image.height }, mapOpen: true, altarsOpen: false }, ports, { altars: null });
    expect(scans).toBe(1);
    expect(opened.state.tooltip.failed).toBe(true);
    const again = await advanceAutoWatch(opened.state, { probe: shot.probe, window: { width: shot.image.width, height: shot.image.height }, mapOpen: true, altarsOpen: false }, ports, { altars: null });
    expect(again.state.lastDecision).toBe("ignore");
    expect(again.fullCaptures).toBe(0);
    expect(scans).toBe(1);
  }, 20000);

  it.skipIf(!existsSync(work.ritual) || !existsSync(work.ritualLater))("opens Altars, rescans a reroll, and recovers from a failed reroll", async () => {
    const first = probeOf(work.ritual);
    const later = probeOf(work.ritualLater);
    const grid = locateFavoursGrid(first.image)!;
    const rect = {
      x: Math.max(0, Math.round(grid.x) - 80),
      y: Math.max(0, Math.round(grid.y) - 140),
      width: Math.min(first.image.width, Math.round(grid.columns * grid.cell) + 220),
      height: Math.min(first.image.height, Math.round(grid.rows * grid.cell) + 280),
    };
    const calibration = { altars: { rect, windowWidth: first.image.width, windowHeight: first.image.height, dpiScale: 1, grid } };
    let scans = 0;
    let fail = false;
    const ports: AutoPorts = {
      now: () => 5000,
      focused: () => true,
      full: async () => later.image,
      scanLogbook: async () => false,
      scanAltars: async () => { scans += 1; return !fail; },
      show: () => undefined,
      hide: () => undefined,
    };
    const opened = await settle(emptyAutoWatch(), { probe: first.probe, window: { width: first.image.width, height: first.image.height }, mapOpen: false, altarsOpen: true }, ports, calibration);
    expect(opened.state.showing).toBe("altars");
    expect(scans).toBe(1);
    const button = { x: Math.round(grid.x + grid.cell * 1.4), y: Math.round(grid.y - grid.cell * 0.9) };
    const pressed = noteAltarsPress(opened.state, { left: true, x: button.x, y: button.y, focused: true, now: 5100 }, grid, { x: 0, y: 0 });
    expect(pressed.reroll).toBe(true);
    const held = noteAltarsPress(pressed.state, { left: true, x: button.x, y: button.y, focused: true, now: 5180 }, grid, { x: 0, y: 0 });
    expect(held.reroll).toBe(false);
    const rerolled = await rerollAutoWatch(pressed.state, ports, calibration);
    expect(rerolled.state.showing).toBe("altars");
    expect(scans).toBe(2);
    fail = true;
    const failedPress = noteAltarsPress({ ...rerolled.state, leftDown: false }, { left: true, x: button.x, y: button.y, focused: true, now: 5300 }, grid, { x: 0, y: 0 });
    const failed = await rerollAutoWatch(failedPress.state, ports, calibration);
    expect(failed.state.showing).toBeNull();
    expect(failed.state.lastReason).toBe("region failure");
    expect(scans).toBe(4);
  }, 40000);

  it.skipIf(!existsSync(work.ritual))("does not give a manual scan the auto capture grid", async () => {
    const shot = probeOf(work.ritual);
    const grid = locateFavoursGrid(shot.image)!;
    let seen: unknown = "unset";
    const ports: AutoPorts = {
      now: () => 8000,
      focused: () => true,
      full: async () => shot.image,
      scanLogbook: async () => false,
      scanAltars: async (_image, used) => { seen = used; return true; },
      show: () => undefined,
      hide: () => undefined,
    };
    const rect = {
      x: Math.max(0, Math.round(grid.x) - 80),
      y: Math.max(0, Math.round(grid.y) - 140),
      width: Math.round(grid.columns * grid.cell) + 220,
      height: Math.round(grid.rows * grid.cell) + 280,
    };
    const opened = await settle(emptyAutoWatch(), { probe: shot.probe, window: { width: shot.image.width, height: shot.image.height }, mapOpen: false, altarsOpen: true }, ports, {
      altars: { rect, windowWidth: shot.image.width, windowHeight: shot.image.height, dpiScale: 1, grid },
    });
    expect(seen).toBeTruthy();
    expect(hintsForScan(opened.state, "manual").grid).toBeNull();
    expect(hintsForScan(endAutoCapture(opened.state), "auto").grid).toBeNull();
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(source).toContain("hintsForScan(autoWatch, autoOverlay ? \"auto\" : \"manual\")");
    expect(source).toContain("decideAutoAction");
  }, 30000);

  it("records a successful auto scan before the experimental z-order await", () => {
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const showScan = source.slice(source.indexOf("async showScan(capture, scan)"));
    const awaitAt = showScan.indexOf("await captureClient.aboveGame");
    const drawAt = showScan.indexOf("Record the result before the experimental z-order check yields.");
    expect(awaitAt).toBeGreaterThan(-1);
    expect(drawAt).toBeGreaterThan(-1);
    expect(drawAt).toBeLessThan(awaitAt);
    expect(showScan.slice(drawAt, awaitAt)).toContain("autoScanFound = true");
    expect(showScan.slice(awaitAt)).not.toContain("autoScanFound = true");
    const plugin = readFileSync(new URL("../plugins/z-trade-altars/index.cjs", import.meta.url), "utf8");
    expect(plugin).toContain("host.overlay.showScan(capture, scan)");
    expect(plugin).not.toContain("await host.overlay.showScan");
  });

  it("counts one reroll when leftPressed and left arrive on consecutive polls", () => {
    const grid = { x: 849, y: 356, cell: 70, columns: 12, rows: 10, score: 1 };
    const button = { x: Math.round(grid.x + grid.cell * 1.4), y: Math.round(grid.y - grid.cell * 0.9) };
    let state = { ...emptyAutoWatch(), showing: "altars" as const, openedAt: 1000 };
    const quick = noteAltarsPress(state, { left: false, leftPressed: true, x: button.x, y: button.y, focused: true, now: 1100 }, grid, { x: 0, y: 0 });
    expect(quick.reroll).toBe(true);
    state = { ...quick.state, rerollBusy: false };
    const held = noteAltarsPress(state, { left: true, leftPressed: false, x: button.x, y: button.y, focused: true, now: 1125 }, grid, { x: 0, y: 0 });
    expect(held.reroll).toBe(false);
    const released = noteAltarsPress(held.state, { left: false, leftPressed: false, x: button.x, y: button.y, focused: true, now: 1150 }, grid, { x: 0, y: 0 });
    expect(released.reroll).toBe(false);
    const again = noteAltarsPress(released.state, { left: true, leftPressed: true, x: button.x, y: button.y, focused: true, now: 1200 }, grid, { x: 0, y: 0 });
    expect(again.reroll).toBe(true);
  });
});
