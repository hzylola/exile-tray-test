import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyImageBytes, classifyRaster, ritualSignature } from "../src/core/router.js";
import { cropRaster, decodeImage, resizeBilinear } from "../src/core/recognition/image.js";
import { detectRuneshapePanelDetailed } from "../src/core/recognition/panel.js";
import { findLogbookTooltip } from "../src/core/recognition/logbook.js";
import { locateFavoursGrid } from "../src/core/recognition/altars/grid.js";
import { scanLogbookImage } from "../src/core/recognition/logbook.js";
import { createTesseractEngine } from "../src/core/recognition/ocr.js";
import { scanRuneshapeImage } from "../src/core/recognition/scan.js";
import { sampleFrame, signatureDistance, signaturesClose } from "../src/core/frameSignature.js";
import { emptyWatchLoop, stepWatchLoop } from "../src/core/watchLoop.js";
import { regionStillMatches } from "../src/core/regionMatch.js";
import { expeditionWorthDrawing } from "../src/core/expeditionDraw.js";
import { sameDrawnResult, expeditionDrawn } from "../src/core/scanDraw.js";
import { StateShotBuffer } from "../src/core/stateShot.js";
import { DebugRecorder } from "../src/core/debugRecord.js";
import { PriceLine } from "../src/core/prices/types.js";
import { mkdtempSync, readFileSync as read } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEBUG = "/cursor/stores/self/inputs-0.5/debug-052";
const INPUTS = "/cursor/stores/self/inputs-0.5";
const PRICES = "/tmp/ninja-live/poe2-prices.json";
const A1 = `${DEBUG}/a1/state-2026-12-30T06-19-52-797Z.png`;
const A2 = `${DEBUG}/a2/state-2026-12-30T06-11-02-351Z.png`;
const A3 = `${DEBUG}/a3/state-2026-12-30T05-56-51-960Z.png`;
const A4 = `${DEBUG}/a4/state-2026-12-30T06-17-35-957Z.png`;
const A4_PROBE = `${A4}.probe.png`;
const A5 = `${DEBUG}/a5/logbook-no-badges-overlay.png`;

function prices(): PriceLine[] {
  return (JSON.parse(readFileSync(PRICES, "utf8")) as { lines: PriceLine[] }).lines;
}

function areaResize(image: { width: number; height: number; data: Uint8Array }, width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * image.height / height);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * image.height / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * image.width / width);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * image.width / width));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * image.width + xx) * 4;
          r += image.data[i];
          g += image.data[i + 1];
          b += image.data[i + 2];
          n += 1;
        }
      }
      const o = (y * width + x) * 4;
      data[o] = Math.round(r / n);
      data[o + 1] = Math.round(g / n);
      data[o + 2] = Math.round(b / n);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function noisy(path: string) {
  const image = decodeImage(readFileSync(path));
  const data = Uint8Array.from(image.data);
  for (let i = 0; i < data.length; i += 4) data[i] = Math.min(255, data[i] + 1);
  return { width: image.width, height: image.height, data };
}

describe("0.5.3 live regressions", () => {
  it.skipIf(!existsSync(A1))("routes the live Ritual Favours shot, including a smoothed Windows-style probe", () => {
    expect(classifyImageBytes(readFileSync(A1)).kind).toBe("altars");
    const image = decodeImage(readFileSync(A1));
    const grid = locateFavoursGrid(image);
    expect(grid).toBeTruthy();
    expect(grid!.x).toBeLessThan(image.width * 0.45);
    const probe = resizeBilinear(image, 640, Math.round(image.height * 640 / image.width));
    expect(classifyRaster(probe).kind).toBe("altars");
    expect(ritualSignature(probe)).toBe(true);
    const smoothed = areaResize(image, 640, Math.round(image.height * 640 / image.width));
    expect(classifyRaster(smoothed).kind).toBe("altars");
    expect(ritualSignature(smoothed)).toBe(true);
  }, 15000);

  it.skipIf(!existsSync(A4) || !existsSync(A4_PROBE))("does not route the combat map or its Windows probe to Ritual", () => {
    expect(classifyImageBytes(readFileSync(A4)).kind).toBe("none");
    expect(classifyRaster(decodeImage(readFileSync(A4_PROBE))).kind).toBe("none");
    expect(ritualSignature(decodeImage(readFileSync(A4_PROBE)))).toBe(false);
  });

  it.skipIf(!existsSync(`${INPUTS}/logbook-051-bug5-misrouted-ritual.png`))("keeps Uncharted Waters off the Ritual route", () => {
    const path = `${INPUTS}/logbook-051-bug5-misrouted-ritual.png`;
    expect(classifyImageBytes(readFileSync(path)).kind).toBe("logbook");
  });

  it.skipIf(!existsSync(A2))("treats one-level noise on the Expedition shot as the same window", () => {
    const first = sampleFrame(decodeImage(readFileSync(A2)));
    const second = sampleFrame(noisy(A2));
    expect(signatureDistance(first, second)).toBeLessThan(0.85);
    expect(signaturesClose(first, second)).toBe(true);
  });

  it.skipIf(!existsSync(A2))("draws the Expedition result once across repeated noisy watch frames", () => {
    let state = emptyWatchLoop();
    const base = sampleFrame(decodeImage(readFileSync(A2)));
    state = stepWatchLoop(state, { kind: "expedition", samples: base, matches: true, found: true, overlayVisible: false });
    for (let i = 0; i < 6; i++) {
      const samples = sampleFrame(noisy(A2));
      state = stepWatchLoop(state, { kind: "expedition", samples, matches: true, found: true, overlayVisible: true });
    }
    expect(state.scans).toBe(1);
    expect(state.draws).toBe(1);
  });

  it("redraws when the remembered result matches but the overlay is hidden", () => {
    const drawn = expeditionDrawn([{ cleaned: "1x Chaos Orb" }], [{ priceText: "1.2 ex", recommended: true }]);
    expect(sameDrawnResult(drawn, drawn)).toBe(true);
    let state = emptyWatchLoop();
    const samples = { samples: [1, 2, 3] };
    state = stepWatchLoop(state, { kind: "expedition", samples, matches: true, found: true, overlayVisible: true });
    state = stepWatchLoop(state, { kind: "expedition", samples, matches: true, found: true, overlayVisible: false });
    expect(state.draws).toBe(2);
  });

  it("keeps the recommendation in the drawn Expedition result", () => {
    const plain = expeditionDrawn([{ cleaned: "1x Chaos Orb" }], [{ priceText: "1.2 ex", recommended: false }]);
    const starred = expeditionDrawn([{ cleaned: "1x Chaos Orb" }], [{ priceText: "1.2 ex", recommended: true }]);
    expect(sameDrawnResult(plain, starred)).toBe(false);
  });

  it("does not draw an automatic Expedition panel whose rows are only unmatched text", () => {
    expect(expeditionWorthDrawing(
      [{ raw: "???", cleaned: "???", priceText: "No poe.ninja data" }],
      [{ priceText: "No poe.ninja data", label: null }],
    )).toBe(false);
    expect(expeditionWorthDrawing(
      [{ cleaned: "1x Chaos Orb", matchedName: "Chaos Orb", priceText: "1.1 ex" }],
      [{ priceText: "1.1 ex" }],
    )).toBe(true);
    expect(expeditionWorthDrawing(
      [{ cleaned: "Verisium Pile", priceText: "Not tradeable", tradeable: false }],
      [{ priceText: "Not tradeable", label: "not-tradeable" }],
    )).toBe(true);
  });

  it.skipIf(!existsSync(A2) || !existsSync(A3) || !existsSync(`${INPUTS}/auto-051-bug2-false-trigger-map.png`))("accepts a real reward region and rejects the combat map", () => {
    const expedition = decodeImage(readFileSync(A2));
    const panel = detectRuneshapePanelDetailed(expedition).detection?.panel;
    expect(panel).toBeTruthy();
    expect(regionStillMatches(cropRaster(expedition, panel!), "expedition")).toBe(true);
    const logbook = decodeImage(readFileSync(A3));
    const tooltip = findLogbookTooltip(logbook);
    expect(tooltip).toBeTruthy();
    expect(regionStillMatches(cropRaster(logbook, tooltip!), "logbook")).toBe(true);
    const map = decodeImage(readFileSync(`${INPUTS}/auto-051-bug2-false-trigger-map.png`));
    expect(regionStillMatches(map, "expedition")).toBe(false);
    expect(regionStillMatches(map, "logbook")).toBe(false);
    expect(regionStillMatches(map, "altars")).toBe(false);
  });

  it.skipIf(!existsSync(A3) || !existsSync(PRICES))("reads the third rumour on the live Logbook shot", async () => {
    expect(classifyImageBytes(readFileSync(A3)).kind).toBe("logbook");
    const scan = await scanLogbookImage(readFileSync(A3), createTesseractEngine());
    expect(scan.rows.map((row) => row.name)).toEqual(["Endless cliffs", "Reflective waters", "It's dry at least"]);
  });

  it.skipIf(!existsSync(A5))("still reads the three rumours from the Logbook shot whose live badges were missing", async () => {
    const scan = await scanLogbookImage(readFileSync(A5), createTesseractEngine());
    expect(scan.rows.map((row) => row.name)).toEqual(["Somethin' fishy", "Nothin' to drink", "Cold as ice"]);
    const image = decodeImage(readFileSync(A5));
    for (const badge of scan.badges) {
      expect(badge.anchor.x).toBeGreaterThan(image.width * 0.3);
      expect(badge.anchor.x).toBeLessThan(image.width * 0.7);
    }
  });

  it.skipIf(!existsSync(A2) || !existsSync(PRICES))("still reads the live Expedition rewards", async () => {
    const scan = await scanRuneshapeImage(readFileSync(A2), { prices: prices(), displayCurrency: "ecd", ocr: createTesseractEngine() });
    expect(scan.rows.map((row) => row.cleaned)).toEqual([
      "6x Blacksmith's Whetstone",
      "1x Protective Alloy",
      "1x Chaos orb",
    ]);
    expect(expeditionWorthDrawing(scan.rows, scan.badges)).toBe(true);
  });

  it("keeps only the last five triggered scans in memory", () => {
    const buffer = new StateShotBuffer();
    for (let i = 0; i < 6; i++) {
      buffer.push({
        at: `t${i}`,
        frame: Buffer.from([i]),
        route: "expedition",
        reason: "Runeshape panel",
        changeDistance: 1,
        rows: [],
        recommendation: null,
        decision: "drew",
        overlayVisible: true,
        timings: {},
        stalls: [],
        badges: [],
        imageWidth: 1,
        imageHeight: 1,
      });
    }
    expect(buffer.snapshot().map((shot) => shot.at)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
  });

  it("writes a debug recording off the caller and caps picture growth", async () => {
    const folder = mkdtempSync(join(tmpdir(), "exile-debug-"));
    const recorder = new DebugRecorder();
    recorder.start(folder);
    recorder.noteCheck({ at: "now", pixel: "pixel-pass", route: "expedition", changeDistance: 0.1, decision: "scan", stalls: "none" });
    recorder.notePicture("one.png", Buffer.alloc(16, 1));
    const zip = await recorder.finish();
    expect(zip).toBeTruthy();
    expect(existsSync(zip!)).toBe(true);
    expect(read(zip!).includes(Buffer.from("checks.log"))).toBe(true);
  });

  it("captures only the saved region in the Windows host", () => {
    const host = readFileSync(new URL("../resources/host.ps1", import.meta.url), "utf8");
    const region = host.slice(host.indexOf("function Capture-Region"), host.indexOf("function Probe-Window"));
    expect(region).toContain("BitBlt");
    expect(region).not.toContain("Bitmap $clientWidth, $clientHeight");
    expect(region).not.toContain("DrawImage($full");
  });
});
