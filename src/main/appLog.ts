import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_BYTES = 1_000_000;

let logPath: string | null = null;

export function initAppLog(userDataDir: string): string {
  mkdirSync(userDataDir, { recursive: true });
  logPath = join(userDataDir, "exile-tray.log");
  return logPath;
}

export function appLogPath(): string | null {
  return logPath;
}

export function logEvent(message: string): void {
  if (!logPath) return;
  try {
    try {
      if (statSync(logPath).size > MAX_BYTES) writeFileSync(logPath, "", "utf8");
    } catch {
      // The log file is created on the first write.
    }
    appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch {
    // Logging must never stop the tray.
  }
}
