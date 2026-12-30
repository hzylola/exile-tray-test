import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ScanResult } from "../core/recognition/scan.js";

export const FAILED_CAPTURE_NAME = "last-failed-scan.png";

export function failedCapturePath(userDataDir: string): string {
  return join(userDataDir, FAILED_CAPTURE_NAME);
}

/** Keep one local copy of the latest failed capture. The file is overwritten and never uploaded. */
export function saveFailedCapture(userDataDir: string, imagePath: string): string | null {
  if (!existsSync(imagePath)) return null;
  mkdirSync(userDataDir, { recursive: true });
  const dest = failedCapturePath(userDataDir);
  copyFileSync(imagePath, dest);
  return dest;
}

export function formatScanLog(scan: ScanResult): string {
  const rows = scan.rows.map((row) => row.raw || row.cleaned || "").join(" | ");
  const unpriced = scan.rows
    .filter((row) => row.unpricedReason)
    .map((row) => `${row.raw || row.cleaned || "?"} (${row.unpricedReason})`)
    .join(" | ");
  const timings = scan.timings
    ? `decode=${scan.timings.decodeMs}ms detect=${scan.timings.detectMs}ms header=${scan.timings.headerMs}ms ocr=${scan.timings.rowOcrMs}ms match=${scan.timings.matchMs}ms`
    : "";
  return [
    "scan",
    `size=${scan.imageWidth}x${scan.imageHeight}`,
    `found=${scan.found}`,
    `stage=${scan.failureStage ?? "ok"}`,
    `method=${scan.detectionMethod ?? "none"}`,
    `rows=${scan.rows.length}`,
    `badges=${scan.badges.length}`,
    `elapsed=${scan.elapsedMs}ms`,
    timings,
    `ocr=${rows || "-"}`,
    unpriced ? `unpriced=${unpriced}` : "",
  ].filter(Boolean).join(" ");
}
