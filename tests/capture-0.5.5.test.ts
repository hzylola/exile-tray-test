import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
import { CaptureClient } from "../src/main/captureClient.js";

const root = join(import.meta.dirname, "..");

describe("0.5.5 experimental capture default", () => {
  it("stays off for fresh settings and for upgrades that never saved the field", () => {
    expect(sanitizeSettings(null).experimentalCapture).toBe(false);
    expect(sanitizeSettings({ debugShot: true }).experimentalCapture).toBe(false);
    expect(sanitizeSettings({ experimentalCapture: true }).experimentalCapture).toBe(true);
    expect(sanitizeSettings({ experimentalCapture: false }).experimentalCapture).toBe(false);
    const upgraded = migrateLoadedSettings({ displayCurrency: "ecd", displayCurrencyMigrated: true, debugShot: false });
    expect(upgraded.settings.experimentalCapture).toBe(false);
    expect(draftFromSettings(upgraded.settings).experimentalCapture).toBe(false);
  });

  it("does not start the helper unless Experimental version is on", () => {
    const source = readFileSync(join(root, "src/main/index.ts"), "utf8");
    expect(source).toContain("if (settings.experimentalCapture) startExperimentalHelper();");
    expect(source).toContain("windowsHost.probe(title, path, 640)");
    expect(source).toContain("windowsHost.region(title, path, check.rect)");
    expect(source).toContain("captureFullPng");
    expect(source).toContain("Experimental version hit an error");
    expect(source).toContain("Switched to the safe version.");
    expect(source).toContain("overlay?.showStatus(lastNotice, 3)");
    expect(source).toContain("focus game gained");
    expect(source).toContain("focus game lost");
    expect(source).not.toContain("focus ${lastFocusTitle");
    expect(source).not.toContain("decodeImage");
    expect(source).not.toContain("grabSafeFrame");
    expect(source).not.toContain("grabWatchFrame");
    const idle = source.slice(source.indexOf("async function safeProbe"), source.indexOf("async function watchGameScreen"));
    expect(idle).toContain("windowsHost.probe");
    expect(idle).toContain("captureClient.rect");
    expect(idle).not.toContain("captureClient.frame()");
    expect(idle).not.toContain("captureGameWindow");
    expect(idle).not.toContain("windowsHost.capture");
    const watch = source.slice(source.indexOf("async function watchGameScreen"), source.indexOf("function saveCalibration"));
    expect(watch).not.toContain("captureGameWindow");
    expect(watch).toContain("cheapWatchCheck");
    expect(source).toContain("windowsHost.region(title, path, rect)");
    const confirmed = source.slice(source.indexOf("async function runConfirmedTarget"), source.indexOf("function saveCalibration"));
    expect(confirmed).toContain("captureFullPng");
    expect(confirmed).toContain("windowsHost.region");
    const client = readFileSync(join(root, "src/main/captureClient.ts"), "utf8");
    expect(client).not.toContain("Buffer.concat([this.buffer, chunk])");
    expect(client).toContain("this.chunks.push(chunk)");
    const overlay = readFileSync(join(root, "src/main/overlay.ts"), "utf8");
    const status = overlay.slice(overlay.indexOf("showStatus("), overlay.indexOf("destroy("));
    expect(status).toContain("showNotice");
    const options = readFileSync(join(root, "src/renderer/app.js"), "utf8");
    expect(options).toContain("Experimental version");
    expect(options).toContain("experimental-capture");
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
    const report = formatStateShotError("0.5.5", "The capture helper timed out.");
    expect(report).toContain(`${APP_NAME} 0.5.5`);
    expect(report).toContain("State shot failed.");
    expect(report).toContain("The capture helper timed out.");
  });
});

describe("0.5.5 capture client protocol", () => {
  it("reads a binary payload that contains 0x0A, 0x0D, and 0x1A", async () => {
    const client = new CaptureClient("fake", {
      timeoutMs: 2000,
      spawnHelper: () => spawn(process.execPath, [join(root, "tests/helpers/fake-capture.mjs"), "ok"], { stdio: ["pipe", "pipe", "pipe"] }),
    });
    client.start();
    const payload = await client.binTest();
    expect([...payload]).toEqual([0x0a, 0x0d, 0x1a, 0x00, 0xff, 0x0a, 0x0d, 0x1a]);
    client.stop();
  });

  it("times out, drops the waiter, and starts a new helper", async () => {
    let launches = 0;
    const client = new CaptureClient("fake", {
      timeoutMs: 250,
      spawnHelper: () => {
        launches += 1;
        const mode = launches === 1 ? "hang" : "ok";
        return spawn(process.execPath, [join(root, "tests/helpers/fake-capture.mjs"), mode], { stdio: ["pipe", "pipe", "pipe"] });
      },
    });
    client.start();
    await expect(client.binTest()).rejects.toThrow(/timed out|reset|stopped|exited/);
    const payload = await client.binTest();
    expect(payload.length).toBe(8);
    expect(launches).toBeGreaterThanOrEqual(2);
    client.stop();
  });

  it("notices helper exit instead of waiting for the timeout", async () => {
    const client = new CaptureClient("fake", {
      timeoutMs: 4000,
      spawnHelper: () => spawn(process.execPath, [join(root, "tests/helpers/fake-capture.mjs"), "exit"], { stdio: ["pipe", "pipe", "pipe"] }),
    });
    const started = Date.now();
    client.start();
    await expect(client.binTest()).rejects.toThrow(/exited|not running|stopped|reset/);
    expect(Date.now() - started).toBeLessThan(3000);
    client.stop();
  });
});

describe("0.5.5 capture regressions", () => {
  it("treats focus loss and minimize as skips, and waits before a blank frame disables experimental capture", () => {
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

  it("assembles a large binary reply from many small chunks", async () => {
    const client = new CaptureClient("fake", {
      timeoutMs: 4000,
      spawnHelper: () => spawn(process.execPath, [join(root, "tests/helpers/fake-capture.mjs"), "chunked-large"], { stdio: ["pipe", "pipe", "pipe"] }),
    });
    client.start();
    const size = 240_000;
    const payload = await client.binTest(size);
    expect(payload.length).toBe(size);
    const seed = [0x0a, 0x0d, 0x1a, 0x00, 0xff, 0x0a, 0x0d, 0x1a];
    expect(payload[0]).toBe(seed[0] ^ 0);
    expect(payload[1]).toBe(seed[1] ^ 1);
    expect(payload[size - 1]).toBe(seed[(size - 1) % seed.length] ^ ((size - 1) & 0xff));
    client.stop();
  });
});

describe("0.5.5 helper under Wine", () => {
  it("answers PING and returns binary bytes through the real helper", async () => {
    const exe = join(root, "resources/exile-capture.exe");
    if (!existsSync(exe) || !existsSync("/usr/bin/wine")) return;
    const logDir = mkdtempSync(join(tmpdir(), "exile-capture-"));
    const logPath = join(logDir, "exile-capture.log");
    const client = new CaptureClient(exe, { logPath, timeoutMs: 15000 });
    client.start();
    const payload = await client.binTest();
    expect([...payload]).toEqual([0x0a, 0x0d, 0x1a, 0x00, 0xff, 0x0a, 0x0d, 0x1a]);
    client.stop();
  }, 20000);
});
