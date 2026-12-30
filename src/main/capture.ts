import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface WindowCapture {
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  path: string;
  dpiScale?: number;
}

export interface KeyPoll {
  escape: boolean;
  left: boolean;
  leftPressed: boolean;
  x: number;
  y: number;
}

export function captureScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "capture.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "capture.ps1");
}

export function escapeScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "escape.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "escape.ps1");
}

export function hostScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "host.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "host.ps1");
}

/** Keep one PowerShell process for capture and passive key polling. */
export class WindowsHost {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private buffer = "";
  private pending: ((line: string) => void) | null = null;
  private pendingReject: ((error: Error) => void) | null = null;
  private generation = 0;

  constructor(private readonly scriptPath: string) {}

  start(): void {
    void this.ensure().catch(() => {
      // A helper that fails to start must not become an unhandled rejection.
    });
  }

  capture(title: string, outPath: string): Promise<WindowCapture> {
    return this.request({ cmd: "capture", title, path: outPath }).then((parsed) => {
      const result = parsed as WindowCapture & { ok?: boolean; error?: string };
      if (!result.ok) throw new Error(result.error || "The game window could not be captured.");
      return result;
    });
  }

  poll(): Promise<KeyPoll> {
    return this.request({ cmd: "poll" }).then((parsed) => {
      const result = parsed as { escape?: boolean; left?: boolean; leftPressed?: boolean; x?: number; y?: number };
      return {
        escape: Boolean(result.escape),
        left: Boolean(result.left),
        leftPressed: Boolean(result.leftPressed),
        x: Number(result.x ?? 0),
        y: Number(result.y ?? 0),
      };
    });
  }

  region(title: string, outPath: string, rect: { x: number; y: number; width: number; height: number }): Promise<WindowCapture> {
    return this.request({
      cmd: "region",
      title,
      path: outPath,
      x: String(Math.round(rect.x)),
      y: String(Math.round(rect.y)),
      width: String(Math.round(rect.width)),
      height: String(Math.round(rect.height)),
    }).then((parsed) => {
      const result = parsed as WindowCapture & { ok?: boolean; error?: string };
      if (!result.ok) throw new Error(result.error || "The saved region could not be captured.");
      return result;
    });
  }

  probe(title: string, outPath: string, maxWidth = 640): Promise<WindowCapture> {
    return this.request({ cmd: "probe", title, path: outPath, maxWidth: String(maxWidth) }).then((parsed) => {
      const result = parsed as WindowCapture & { ok?: boolean; error?: string };
      if (!result.ok) throw new Error(result.error || "The game window could not be checked.");
      return result;
    });
  }

  stop(): void {
    this.resetHelper();
  }

  private request(command: Record<string, string>): Promise<unknown> {
    const run = this.queue.then(() => this.send(command));
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async send(command: Record<string, string>): Promise<unknown> {
    await this.ensure();
    const child = this.child;
    const generation = this.generation;
    if (!child) throw new Error("The Windows helper is not running.");
    const line = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.generation !== generation) return;
        this.pending = null;
        this.pendingReject = null;
        this.resetHelper();
        reject(new Error("The Windows helper timed out."));
      }, 8000);
      this.pending = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      this.pendingReject = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      child.stdin.write(`${JSON.stringify(command)}\n`);
    });
    return JSON.parse(line) as unknown;
  }

  private ensure(): Promise<void> {
    if (this.ready) return this.ready;
    const generation = ++this.generation;
    const started = new Promise<void>((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", this.scriptPath],
        { windowsHide: true },
      );
      this.child = child;
      this.buffer = "";
      let settled = false;
      const finish = (error?: Error) => {
        if (settled || this.generation !== generation) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        finish(new Error("The Windows helper did not start."));
        this.resetHelper();
      }, 8000);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", () => {
        // Drain stderr so a noisy helper cannot block on a full pipe.
      });
      child.stdout.on("data", (chunk: string) => {
        if (this.generation !== generation) return;
        this.buffer += chunk;
        let newline = this.buffer.indexOf("\n");
        while (newline >= 0) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) this.onLine(line, () => finish());
          newline = this.buffer.indexOf("\n");
        }
      });
      child.on("error", (error) => {
        finish(error);
        this.fail(error);
      });
      child.on("exit", () => {
        if (this.generation !== generation) return;
        this.child = null;
        this.ready = null;
        const error = new Error("The Windows helper stopped.");
        finish(error);
        this.fail(error);
      });
    });
    const pendingReady = started.catch((error) => {
      if (this.ready === pendingReady) this.ready = null;
      throw error;
    });
    this.ready = pendingReady;
    return pendingReady;
  }

  private onLine(line: string, onReady: () => void): void {
    if (this.pending) {
      const resolve = this.pending;
      this.pending = null;
      this.pendingReject = null;
      resolve(line);
      return;
    }
    try {
      const parsed = JSON.parse(line) as { ready?: boolean };
      if (parsed.ready) onReady();
    } catch {
      // Ignore helper banners that are not JSON.
    }
  }

  private fail(error: Error): void {
    if (this.pendingReject) {
      const reject = this.pendingReject;
      this.pending = null;
      this.pendingReject = null;
      reject(error);
    }
  }

  private resetHelper(): void {
    this.generation += 1;
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.buffer = "";
    this.fail(new Error("The Windows helper was reset."));
    if (!child) return;
    try {
      child.stdin.write(`${JSON.stringify({ cmd: "quit" })}\n`);
    } catch {
      // The process may already have exited.
    }
    child.kill();
  }
}

/** One capture of the focused game window. */
export function captureGameWindow(scriptPath: string, title: string, outPath: string): Promise<WindowCapture> {
  return runPowerShell(scriptPath, [title, outPath]).then((stdout) => {
    const parsed = JSON.parse(stdout) as WindowCapture & { ok?: boolean; error?: string };
    if (!parsed.ok) throw new Error(parsed.error || "The game window could not be captured.");
    return parsed;
  });
}

export function escapeIsDown(scriptPath: string): Promise<boolean> {
  return runPowerShell(scriptPath, []).then((stdout) => {
    const parsed = JSON.parse(stdout) as { escape?: boolean };
    return Boolean(parsed.escape);
  });
}

function runPowerShell(scriptPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...args],
      { windowsHide: true },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("The window capture timed out."));
    }, 8000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
      if (!line) {
        reject(new Error(stderr.trim() || `Capture exited with code ${code}.`));
        return;
      }
      resolve(line);
    });
  });
}
