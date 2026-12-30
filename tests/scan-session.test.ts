import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OverlayPaintGate } from "../src/core/overlayPaint.js";
import { ScanSessionGate, workerMessageMatches } from "../src/core/scanSession.js";

describe("overlapping scan sessions", () => {
  it("ignores the previous scan after a dismiss and a new hotkey press", async () => {
    const sessions = new ScanSessionGate();
    const drawn: string[] = [];

    const first = sessions.begin();
    const firstHandler = sessions.storage.run(first, async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (sessions.canDraw(sessions.callerSession())) drawn.push("old");
      return sessions.finish(first);
    });

    sessions.dismiss();
    const second = sessions.begin();
    const secondDrew = await sessions.storage.run(second, async () => {
      if (sessions.canDraw(sessions.callerSession())) drawn.push("new");
      return true;
    });

    expect(await firstHandler).toBe(false);
    expect(secondDrew).toBe(true);
    expect(sessions.isCurrent(second)).toBe(true);
    expect(sessions.isLive()).toBe(true);
    expect(drawn).toEqual(["new"]);
    expect(workerMessageMatches(1, 2)).toBe(false);
    expect(workerMessageMatches(2, 2)).toBe(true);
  });
});

describe("overlay paint", () => {
  it("waits for a cleared frame to paint, and treats a newer clear as stale", async () => {
    const gate = new OverlayPaintGate();
    const hidden = new Promise<void>(() => undefined);

    const first = gate.nextFrame();
    const firstReady = gate.waitFor(first, () => hidden);
    gate.ack(first);
    expect(await firstReady).toBe("painted");

    const stale = gate.nextFrame();
    const staleReady = gate.waitFor(stale, () => hidden);
    gate.cancel();
    expect(await staleReady).toBe("stale");
  });

  it("finishes the clear wait after the fallback when the renderer does not ack", async () => {
    const gate = new OverlayPaintGate();
    const id = gate.nextFrame();
    const decision = await gate.waitFor(id, (ms) => new Promise((resolve) => setTimeout(resolve, ms)), 20);
    expect(decision).toBe("painted");
  });

  it("keeps the native overlay window shown and clears content on hide", () => {
    const overlay = readFileSync(new URL("../src/main/overlay.ts", import.meta.url), "utf8");
    const renderer = readFileSync(new URL("../src/renderer/overlay.js", import.meta.url), "utf8");
    const preload = readFileSync(new URL("../src/main/overlayPreload.ts", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(overlay).toContain("clear: true");
    expect(overlay).toContain("backgroundThrottling: false");
    expect(overlay).toContain("setBackgroundThrottling(false)");
    expect(overlay).toContain("return this.shown");
    expect(overlay).not.toContain("this.window.hide()");
    expect(overlay).not.toContain("whenReady");
    expect(overlay).toContain("hideForCapture");
    expect(overlay).toContain("waitForClearPaint");
    expect(overlay).toContain("setIgnoreMouseEvents(true, { forward: true })");
    expect(overlay).toContain("focusable: false");
    expect(overlay).toContain("overlay ${event} session");
    expect(main).toContain("await overlay?.hideForCapture()");
    expect(main).toContain("${APP_NAME} ${VERSION}");
    expect(renderer).toContain("requestAnimationFrame");
    expect(renderer).toContain("exileOverlay.painted");
    expect(preload).toContain("overlay:painted");
  });
});
