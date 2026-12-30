import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SystemSnapshot } from "../core/types.js";

export class WindowsAdapter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private latest: SystemSnapshot = emptySnapshot();
  private buffer = "";

  constructor(private readonly scriptPath: string) {}

  start(): void {
    if (process.platform !== "win32") return;
    if (this.child) return;
    this.child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", this.scriptPath],
      { windowsHide: true },
    );
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.on("exit", () => {
      this.child = null;
    });
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
  }

  snapshot(): SystemSnapshot {
    return this.latest;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let index = this.buffer.indexOf("\n");
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.applyLine(line);
      index = this.buffer.indexOf("\n");
    }
  }

  private applyLine(line: string): void {
    try {
      const parsed = JSON.parse(line) as {
        foregroundTitle?: string | null;
        windows?: Array<{ title?: string; visible?: boolean }>;
        processes?: Array<string | { name?: string; path?: string | null }>;
      };
      this.latest = {
        foregroundTitle: parsed.foregroundTitle ?? null,
        windows: (parsed.windows ?? [])
          .filter((window) => typeof window.title === "string")
          .map((window) => ({ title: window.title as string, visible: window.visible !== false })),
        processes: (parsed.processes ?? []).map((entry) => {
          if (typeof entry === "string") return { name: entry };
          return {
            name: entry.name ?? "",
            path: entry.path || undefined,
          };
        }).filter((entry) => entry.name),
      };
    } catch {
      // Keep the previous snapshot if one PowerShell line is incomplete.
    }
  }
}

export function emptySnapshot(): SystemSnapshot {
  return { windows: [], processes: [], foregroundTitle: null };
}

export function watcherScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "watcher.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "watcher.ps1");
}
