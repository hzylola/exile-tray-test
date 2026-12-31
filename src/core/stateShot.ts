import { StallRecord } from "./eventLoopLag.js";
import { APP_NAME } from "./flavor.js";

export interface ShotBadge {
  anchor: { x: number; y: number };
  priceText?: string;
  sizePx?: number;
  recommended?: boolean;
}

export interface TriggeredScan {
  at: string;
  frame: Buffer;
  route: string;
  reason: string;
  trigger?: string;
  changeDistance: number | null;
  rows: string[];
  recommendation: string | null;
  decision: string;
  overlayVisible: boolean;
  timings: Record<string, number>;
  stalls: StallRecord[];
  badges: ShotBadge[];
  imageWidth: number;
  imageHeight: number;
}

export interface CheckedFrame {
  at: string;
  frame: Buffer;
  route: string;
  decision: string;
  reason: string;
  imageWidth: number;
  imageHeight: number;
}

const LIMIT = 1;

/** Last triggered scans, kept in memory until the state-shot key is pressed. */
export class StateShotBuffer {
  private readonly items: TriggeredScan[] = [];
  private latest: CheckedFrame | null = null;

  push(scan: TriggeredScan): void {
    this.items.push(scan);
    while (this.items.length > LIMIT) this.items.shift();
  }

  updateLast(patch: Partial<TriggeredScan>): void {
    const last = this.items[this.items.length - 1];
    if (!last) return;
    Object.assign(last, patch);
  }

  snapshot(): TriggeredScan[] {
    return this.items.map((item) => ({ ...item, frame: Buffer.from(item.frame), badges: item.badges.map((badge) => ({ ...badge, anchor: { ...badge.anchor } })) }));
  }

  /** Latest cheap check, including a rejection or a tick that never scanned. */
  rememberCheck(check: CheckedFrame): void {
    this.latest = { ...check, frame: Buffer.from(check.frame) };
  }

  latestCheck(): CheckedFrame | null {
    if (!this.latest) return null;
    return { ...this.latest, frame: Buffer.from(this.latest.frame) };
  }

  clear(): void {
    this.items.length = 0;
    this.latest = null;
  }

  get size(): number {
    return this.items.length;
  }
}

export function formatStateShotError(version: string, message: string): string {
  return [
    `${APP_NAME} ${version}`,
    "State shot failed.",
    `error: ${message}`,
  ].join("\n") + "\n";
}

export function formatCurrentShot(version: string, shot: {
  at: string;
  width: number;
  height: number;
  route: string;
  decision: string;
  reason: string;
}): string {
  return [
    `${APP_NAME} ${version}`,
    "shot: current",
    `time: ${shot.at}`,
    "capture: fresh full-resolution capture at the key press",
    `size: ${shot.width}x${shot.height}`,
    `route: ${shot.route}`,
    `decision: ${shot.decision}`,
    `reason: ${shot.reason}`,
  ].join("\n") + "\n";
}

export function formatLastScan(scan: TriggeredScan, version: string): string {
  return [
    `${APP_NAME} ${version}`,
    "shot: last-scan",
    `time: ${scan.at}`,
    "capture: frame already used by the most recent scan",
    `size: ${scan.imageWidth}x${scan.imageHeight}`,
    `route: ${scan.route}`,
    `reason: ${scan.reason}`,
    `trigger: ${scan.trigger ?? scan.route}`,
    `ocrMs: ${scan.timings.ocrMs ?? "none"}`,
    `scanMs: ${scan.timings.scanMs ?? scan.timings.totalMs ?? "none"}`,
    `changeDistance: ${scan.changeDistance == null ? "none" : scan.changeDistance.toFixed(3)}`,
    `rows: ${scan.rows.join(" | ") || "none"}`,
    `recommendation: ${scan.recommendation ?? "none"}`,
    `decision: ${scan.decision}`,
    `overlayVisible: ${scan.overlayVisible ? "yes" : "no"}`,
    ...Object.entries(scan.timings).map(([key, value]) => `${key}: ${value}`),
    "stalls:",
    ...(scan.stalls.length ? scan.stalls.map((stall) => `${stall.at} ${stall.durationMs}ms ${stall.activity}`) : ["none"]),
  ].join("\n") + "\n";
}

export function formatTriggeredScan(scan: TriggeredScan, index: number, version: string, fallback: boolean): string {
  void index;
  void fallback;
  return formatLastScan(scan, version);
}
