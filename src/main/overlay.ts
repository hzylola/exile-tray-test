import { BrowserWindow, ipcMain, screen } from "electron";
import { join } from "node:path";
import { OverlayPaintGate } from "../core/overlayPaint.js";
import { badgeFraction } from "../core/overlayPlace.js";
import { ScanResult } from "../core/recognition/scan.js";
import { logEvent } from "./appLog.js";

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type OverlayBadge = {
  x: number;
  y: number;
  priceText: string;
  detail?: string | null;
  tier?: string | null;
  placeholder?: boolean;
  low?: { text: string; tier: string } | null;
  high?: { text: string; tier: string } | null;
  trend?: string | null;
  sizePx?: number | null;
  label?: string | null;
  placement?: string | null;
  fitWidth?: number | null;
  recommended?: boolean;
  rumour?: boolean;
};

export class PriceOverlay {
  private window: BrowserWindow | null = null;
  private hideTimer: NodeJS.Timeout | null = null;
  private noticeTimer: NodeJS.Timeout | null = null;
  private hiddenHandler: (() => void) | null = null;
  private suppressHidden = false;
  private shown = false;
  private nativeReady = false;
  private topmostAsserts = 0;
  private gameWasFocused = false;
  private pendingTopmost = false;
  private placed: CaptureRect | null = null;
  private gameWindow: CaptureRect | null = null;
  private hintText: string | null = null;
  private noticeText: string | null = null;
  private badgeContent = false;
  lastDrawBlockMs = 0;
  private sessionSource: () => number | null = () => null;
  private readonly paint = new OverlayPaintGate();
  private listening = false;

  setSessionSource(source: () => number | null): void {
    this.sessionSource = source;
  }

  /** Keep the overlay on the game window. Region badges are offset into it. */
  setGameWindow(rect: CaptureRect | null): void {
    this.gameWindow = rect;
  }

  /** Logical overlay content. The native window stays shown while empty. */
  visible(): boolean {
    return this.shown;
  }

  hide(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.noticeTimer) {
      clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    const wasVisible = this.shown;
    this.shown = false;
    this.badgeContent = false;
    this.hintText = null;
    this.noticeText = null;
    this.paint.cancel();
    this.clearContent();
    this.log("hide");
    if (wasVisible && !this.suppressHidden) this.hiddenHandler?.();
  }

  async hideForCapture(): Promise<void> {
    // Capture reads the game window, so the overlay can stay shown. Clear the
    // badges only when a caller still asks for a clean frame.
    this.suppressHidden = true;
    const hadContent = this.shown;
    this.hide();
    this.suppressHidden = false;
    if (!hadContent) return;
    await this.waitForClearPaint();
  }

  prepare(): void {
    const window = this.ensureWindow();
    this.keepNativeShown(window);
  }

  showScanning(capture?: CaptureRect | null): void {
    const window = this.ensureWindow();
    this.placeOverlay(window, capture ?? null);
    this.present(window, {
      scanning: true,
      found: true,
      status: null,
      badges: [],
    }, "scanning");
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  showProgress(
    capture: CaptureRect,
    imageWidth: number,
    imageHeight: number,
    badges: OverlayBadge[],
  ): void {
    const window = this.ensureWindow();
    const placed = this.placeOverlay(window, capture);
    const host = this.gameWindow ?? placed;
    this.present(window, {
      scanning: true,
      imageWidth: host.width,
      imageHeight: host.height,
      found: true,
      status: null,
      badges: badges.map((badge) => {
        const anchor = badgeFraction(
          { x: badge.x * imageWidth, y: badge.y * imageHeight },
          capture,
          host,
        );
        return { ...badge, x: anchor.x, y: anchor.y, detail: null };
      }),
    }, "progress");
  }

  onHidden(handler: () => void): void {
    this.hiddenHandler = handler;
  }

  show(capture: CaptureRect, scan: ScanResult, timeoutSeconds: number): void {
    this.showBadges(
      capture,
      scan.imageWidth,
      scan.imageHeight,
      scan.found,
      scan.status,
      scan.badges.map((badge) => ({
        x: badge.anchor.x / scan.imageWidth,
        y: badge.anchor.y / scan.imageHeight,
        priceText: badge.priceText,
        detail: null,
        tier: badge.tier,
        low: badge.low,
        high: badge.high,
        trend: badge.trend,
        sizePx: badge.sizePx,
        label: badge.label,
        placement: "placement" in badge ? (badge as { placement?: string | null }).placement ?? null : null,
        fitWidth: "fitWidth" in badge ? (badge as { fitWidth?: number | null }).fitWidth ?? null : null,
        recommended: "recommended" in badge ? Boolean((badge as { recommended?: boolean }).recommended) : false,
        rumour: "rumour" in badge ? Boolean((badge as { rumour?: boolean }).rumour) : false,
      })),
      timeoutSeconds,
    );
  }

  showBadges(
    capture: CaptureRect,
    imageWidth: number,
    imageHeight: number,
    found: boolean,
    status: string | null,
    badges: OverlayBadge[],
    timeoutSeconds: number,
  ): void {
    const window = this.ensureWindow();
    const placed = this.placeOverlay(window, capture);
    const host = this.gameWindow ?? placed;
    this.present(window, {
      scanning: false,
      imageWidth: host.width,
      imageHeight: host.height,
      found,
      status,
      badges: badges.map((badge) => {
        const anchor = badgeFraction(
          { x: badge.x * imageWidth, y: badge.y * imageHeight },
          capture,
          host,
        );
        return { ...badge, x: anchor.x, y: anchor.y, detail: null };
      }),
    }, "badges");
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    // Automatic mode keeps the badges up until the window closes or changes.
    if (timeoutSeconds > 0) this.hideTimer = setTimeout(() => this.hide(), Math.max(3, timeoutSeconds) * 1000);
  }

  /** Small target name. Existing badges stay on screen. */
  showTarget(capture: CaptureRect | null, name: string): void {
    const window = this.ensureWindow();
    this.placeOverlay(window, capture);
    this.hintText = name;
    this.shown = true;
    this.keepNativeShown(window);
    this.reassertTopmost();
    const paintId = this.paint.nextFrame();
    window.webContents.send("overlay:update", { hint: name, notice: this.noticeText, keepBadges: true, paintId });
    this.log(`hint ${name}`);
  }

  clearTarget(): void {
    if (!this.window || this.window.isDestroyed() || !this.shown) return;
    this.hintText = null;
    const paintId = this.paint.nextFrame();
    this.window.webContents.send("overlay:update", { hint: null, notice: this.noticeText, keepBadges: true, paintId });
    this.settleShown();
  }

  /** Status text only. Badges stay, and the overlay stays on the game window. */
  showStatus(message: string, timeoutSeconds: number): void {
    this.showNotice(message, timeoutSeconds);
  }

  showNotice(message: string, timeoutSeconds = 3): void {
    const window = this.ensureWindow();
    this.placeOverlay(window, this.gameWindow);
    this.noticeText = message;
    this.shown = true;
    this.keepNativeShown(window);
    this.reassertTopmost();
    const paintId = this.paint.nextFrame();
    window.webContents.send("overlay:update", { hint: this.hintText, notice: message, keepBadges: true, paintId });
    this.log(`notice ${message}`);
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      this.noticeText = null;
      if (!this.window || this.window.isDestroyed()) return;
      const clearId = this.paint.nextFrame();
      this.window.webContents.send("overlay:update", { hint: this.hintText, notice: null, keepBadges: true, paintId: clearId });
      this.settleShown();
    }, Math.max(2, timeoutSeconds) * 1000);
  }

  /** A notice or hint alone must not leave the overlay marked shown after it clears. */
  private settleShown(): void {
    if (this.badgeContent || this.hintText || this.noticeText) return;
    this.shown = false;
  }

  destroy(): void {
    this.hide();
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  private present(window: BrowserWindow, payload: Record<string, unknown>, kind: string): void {
    const started = performance.now();
    this.shown = true;
    this.badgeContent = payload.clear !== true && (payload.scanning === true || (Array.isArray(payload.badges) && payload.badges.length > 0) || payload.found === true);
    this.keepNativeShown(window);
    this.reassertTopmost();
    const paintId = this.paint.nextFrame();
    window.webContents.send("overlay:update", { ...payload, hint: this.hintText, notice: this.noticeText, paintId });
    this.lastDrawBlockMs = performance.now() - started;
    this.log(`show ${kind}`);
  }

  private clearContent(): void {
    if (!this.window || this.window.isDestroyed()) return;
    const paintId = this.paint.nextFrame();
    this.window.webContents.send("overlay:update", {
      clear: true,
      scanning: false,
      found: false,
      status: null,
      badges: [],
      paintId,
    });
    this.keepNativeShown(this.window);
  }

  private async waitForClearPaint(): Promise<void> {
    const paintId = this.paint.nextFrame();
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send("overlay:update", {
        clear: true,
        scanning: false,
        found: false,
        status: null,
        badges: [],
        paintId,
      });
    }
    await this.paint.waitFor(paintId);
    this.log("capture-clear painted");
  }

  private keepNativeShown(window: BrowserWindow): void {
    if (window.isDestroyed()) return;
    if (!this.nativeReady) {
      // Configure the overlay once. Later draws only send content over IPC.
      window.setIgnoreMouseEvents(true, { forward: true });
      window.setAlwaysOnTop(true, "screen-saver");
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      window.setFocusable(false);
      if (!window.isVisible()) window.showInactive();
      this.nativeReady = true;
      this.topmostAsserts = 1;
    }
  }

  /** Re-assert topmost without activating the overlay. Never calls focus(). */
  reassertTopmost(): void {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    window.setAlwaysOnTop(true, "screen-saver");
    window.moveTop();
    if (!window.isVisible()) window.showInactive();
    this.topmostAsserts += 1;
    this.log("topmost reasserted");
  }

  noteGameFocus(focused: boolean): void {
    if (focused && !this.gameWasFocused) {
      this.log("game focus regained");
      this.reassertTopmost();
      this.pendingTopmost = true;
    } else if (!focused && this.gameWasFocused) {
      this.log("game focus lost");
    }
    this.gameWasFocused = focused;
  }

  /** Reassert topmost only after the game comes back or the overlay fell behind. */
  ensureAboveGame(above: boolean): void {
    if (above && !this.pendingTopmost) return;
    if (!above || this.pendingTopmost) this.reassertTopmost();
    this.pendingTopmost = false;
  }

  nativeHandle(): string | null {
    const window = this.window;
    if (!window || window.isDestroyed()) return null;
    const handle = window.getNativeWindowHandle();
    if (handle.length >= 8) return handle.readBigUInt64LE(0).toString();
    return handle.readUInt32LE(0).toString();
  }

  private ensureWindow(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) return this.window;
    this.window = new BrowserWindow({
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      fullscreenable: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: join(__dirname, "overlayPreload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    this.window.webContents.setBackgroundThrottling(false);
    this.window.setAlwaysOnTop(true, "screen-saver");
    this.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    this.window.setIgnoreMouseEvents(true, { forward: true });
    this.window.loadFile(join(__dirname, "..", "renderer", "overlay.html"));
    this.window.webContents.once("did-finish-load", () => {
      if (this.window && !this.window.isDestroyed()) this.keepNativeShown(this.window);
    });
    if (!this.listening) {
      this.listening = true;
      ipcMain.on("overlay:painted", (event, paintId: unknown) => {
        if (!this.window || event.sender !== this.window.webContents) return;
        if (typeof paintId === "number") this.paint.ack(paintId);
      });
    }
    return this.window;
  }

  private placeOverlay(window: BrowserWindow, capture: CaptureRect | null): CaptureRect {
    const target = this.gameWindow ?? capture;
    if (target) {
      this.placeOnCapture(window, target);
      return target;
    }
    return this.placeOnCursorDisplay(window);
  }

  private placeOnCapture(window: BrowserWindow, capture: CaptureRect): void {
    // Capture coordinates are physical pixels. Electron window bounds are DIP.
    const dip = screen.screenToDipRect(null, {
      x: capture.x,
      y: capture.y,
      width: capture.width,
      height: capture.height,
    });
    const next = {
      x: Math.round(dip.x),
      y: Math.round(dip.y),
      width: Math.round(dip.width),
      height: Math.round(dip.height),
    };
    if (this.placed && this.placed.x === next.x && this.placed.y === next.y && this.placed.width === next.width && this.placed.height === next.height) {
      return;
    }
    this.placed = next;
    window.setBounds(next);
  }

  private placeOnCursorDisplay(window: BrowserWindow): CaptureRect {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const next = {
      x: Math.round(display.bounds.x),
      y: Math.round(display.bounds.y),
      width: Math.round(display.bounds.width),
      height: Math.round(display.bounds.height),
    };
    this.placed = next;
    window.setBounds(next);
    return next;
  }

  private log(event: string): void {
    const session = this.sessionSource();
    logEvent(`overlay ${event} session ${session ?? "-"}`);
  }
}
