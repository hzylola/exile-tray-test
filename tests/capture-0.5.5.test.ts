import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateLoadedSettings, sanitizeSettings } from "../src/core/settings.js";
import { draftFromSettings } from "../src/core/optionsDraft.js";
import { formatStateShotError } from "../src/core/stateShot.js";
import { APP_NAME } from "../src/core/flavor.js";
import { cropTick, frameIsBlank, frameIsInvalid } from "../src/core/tickCapture.js";
import { isTransientCaptureError, noteBlankFrame } from "../src/core/capturePolicy.js";
import { cheapTargetFromImage } from "../src/core/cheapTarget.js";
import { createRaster, decodeImage, resizeBilinear } from "../src/core/recognition/image.js";

const root = join(import.meta.dirname, "..");

describe("0.5.5 safe capture", () => {
  it("ignores an old Experimental capture setting and keeps the safe path", () => {
    expect("experimentalCapture" in sanitizeSettings(null)).toBe(false);
    expect("experimentalCapture" in sanitizeSettings({ debugShot: true })).toBe(false);
    expect("experimentalCapture" in sanitizeSettings({ experimentalCapture: true })).toBe(false);
    const upgraded = migrateLoadedSettings({ displayCurrency: "ecd", displayCurrencyMigrated: true, debugShot: false, experimentalCapture: true });
    expect("experimentalCapture" in upgraded.settings).toBe(false);
    expect("experimentalCapture" in draftFromSettings(upgraded.settings)).toBe(false);
    const source = readFileSync(join(root, "src/main/index.ts"), "utf8");
    expect(source).toContain("windowsHost.probe(title, path, 640)");
    expect(source).toContain("windowsHost.region(title, path, check.rect)");
    expect(source).toContain("captureFullPng");
    expect(source).not.toContain("experimentalCapture");
    expect(source).not.toContain("captureClient");
    expect(source).not.toContain("exile-capture");
    expect(source).not.toContain("Experimental version");
    expect(source).toContain("focus game gained");
    expect(source).toContain("focus game lost");
    expect(source).not.toContain("focus ${lastFocusTitle");
    expect(source).not.toContain("decodeImage");
    expect(source).not.toContain("grabSafeFrame");
    expect(source).not.toContain("grabWatchFrame");
    const idle = source.slice(source.indexOf("async function safeProbe"), source.indexOf("async function watchGameScreen"));
    expect(idle).toContain("windowsHost.probe");
    expect(idle).not.toContain("captureGameWindow");
    expect(idle).not.toContain("windowsHost.capture");
    const watch = source.slice(source.indexOf("async function watchGameScreen"), source.indexOf("function saveCalibration"));
    expect(watch).not.toContain("captureGameWindow");
    expect(watch).toContain("cheapWatchCheck");
    expect(source).toContain("windowsHost.region(title, path, rect)");
    const confirmed = source.slice(source.indexOf("async function runConfirmedTarget"), source.indexOf("function saveCalibration"));
    expect(confirmed).toContain("captureFullPng");
    expect(confirmed).toContain("windowsHost.region");
    const options = readFileSync(join(root, "src/renderer/app.js"), "utf8");
    expect(options).not.toContain("Experimental version");
    expect(options).not.toContain("experimental-capture");
    expect(existsSync(join(root, "src/main/captureClient.ts"))).toBe(false);
    expect(existsSync(join(root, "resources/exile-capture.exe"))).toBe(false);
    expect(existsSync(join(root, "parked/experimental-capture/README.md"))).toBe(true);
    expect(readFileSync(join(root, "package.json"), "utf8")).not.toContain("build-capture");
  });
});

describe("0.5.5 safe capture reuse", () => {
  it("reads the map band and both panel regions from one frame", () => {
    const image = createRaster(200, 100, 0);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = 40;
      image.data[i + 1] = 80;
      image.data[i + 2] = 120;
      image.data[i + 3] = 255;
    }
    const frame = {
      method: "printwindow",
      width: 200,
      height: 100,
      x: 0,
      y: 0,
      dpiScale: 1,
      captureMs: 1,
      gapMs: 0,
      image,
    };
    const top = cropTick(frame, { x: 0, y: 0, width: 200, height: 12 });
    const runes = cropTick(frame, { x: 0, y: 0, width: 84, height: 100 });
    const altars = cropTick(frame, { x: 0, y: 0, width: 184, height: 82 });
    expect(top.image.width).toBe(200);
    expect(top.image.height).toBe(12);
    expect(runes.image.width).toBe(84);
    expect(altars.image.height).toBe(82);
    expect(frameIsInvalid(image)).toBe(false);
    expect(frameIsBlank(image)).toBe(false);
    expect(frameIsBlank(createRaster(32, 32, 0))).toBe(true);
  });
});

describe("0.5.5 state shot error report", () => {
  it("writes the capture error into the text report", () => {
    const report = formatStateShotError("0.5.5", "The game window is not focused.");
    expect(report).toContain(`${APP_NAME} 0.5.5`);
    expect(report).toContain("State shot failed.");
    expect(report).toContain("The game window is not focused.");
  });
});

describe("0.5.5 capture regressions", () => {
  it("treats focus loss and minimize as skips, and waits before a blank frame fails", () => {
    expect(isTransientCaptureError("The game window is not focused.")).toBe(true);
    expect(isTransientCaptureError("The game window is minimized.")).toBe(true);
    expect(isTransientCaptureError("The capture helper timed out.")).toBe(false);
    const first = noteBlankFrame({ since: null }, true, 1000);
    expect(first.skip).toBe(true);
    expect(first.fail).toBe(false);
    const later = noteBlankFrame(first.state, true, 2500);
    expect(later.skip).toBe(true);
    expect(later.fail).toBe(false);
    const persisted = noteBlankFrame(later.state, true, 4000);
    expect(persisted.fail).toBe(true);
    expect(noteBlankFrame(persisted.state, false, 4100).state.since).toBeNull();
  });

  it("runs the cheap gates on a probe without a full-frame decode on the main thread", () => {
    const image = createRaster(640, 360, 20);
    const checked = cheapTargetFromImage(image, { width: 640, height: 360 }, { runeshapeAuto: true, altarsAuto: true, logbookAuto: true }, { expedition: null, altars: null });
    expect(checked.kind).toBe("none");
    const source = readFileSync(join(root, "src/main/index.ts"), "utf8");
    expect(source).toContain('watchInWorker(info.path, "cheap"');
    expect(source).toContain("windowsHost.probe");
    const worker = readFileSync(join(root, "src/main/watchWorker.ts"), "utf8");
    expect(worker).toContain('message.type === "cheap"');
    expect(worker).toContain("decodeImage");
  });

  it("routes home and work probes with the cheap gates", () => {
    const flags = { runeshapeAuto: true, altarsAuto: true, logbookAuto: true };
    const shots: Array<[string, "map" | "expedition" | "altars" | null]> = [
      ["/cursor/stores/self/inputs-0.5/ritual-home-1.png", "altars"],
      ["/cursor/stores/self/inputs-0.5/logbook-1.png", "map"],
      ["/cursor/stores/self/inputs-0.5/expedition-bug5-misrouted-1.png", "expedition"],
      ["/cursor/stores/self/inputs-0.5/auto-bug8-false-trigger-map.png", null],
      ["/tmp/ritual-full/ritual-3.png", "altars"],
      ["/cursor/stores/self/inputs-0.5/logbook-work-1.png", "map"],
      ["/cursor/stores/self/inputs-0.5/debug-052/a2/state-2026-12-30T06-11-02-351Z.png", "expedition"],
      ["/cursor/stores/self/inputs-0.5/debug-052/a4/state-2026-12-30T06-17-35-957Z.png", null],
    ];
    for (const [path, target] of shots) {
      expect(existsSync(path), path).toBe(true);
      const image = decodeImage(readFileSync(path));
      const probe = image.width <= 640 ? image : resizeBilinear(image, 640, Math.max(1, Math.round(image.height * 640 / image.width)));
      const checked = cheapTargetFromImage(probe, { width: image.width, height: image.height }, flags, { expedition: null, altars: null });
      expect(checked.target, path).toBe(target);
    }
  });
});
