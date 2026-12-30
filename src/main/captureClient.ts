import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Raster } from "../core/recognition/image.js";
import { captureFault, CaptureFault } from "../core/captureFault.js";

export interface CaptureInfo {
  method: string;
  width: number;
  height: number;
  x: number;
  y: number;
  dpiScale: number;
  captureMs: number;
  gapMs: number;
}

export interface CaptureRectPixels extends CaptureInfo {
  rectX: number;
  rectY: number;
  image: Raster;
}

export function captureHelperPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "exile-capture.exe");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "exile-capture.exe");
}

export interface CaptureClientOptions {
  logPath?: string;
  log?: (line: string) => void;
  timeoutMs?: number;
  /** Test hook. Production spawns the helper executable directly. */
  spawnHelper?: (exePath: string, logPath: string | undefined) => ChildProcessWithoutNullStreams;
  duplicationOnly?: boolean;
}

interface PendingRead {
  cancel: (error: Error) => void;
}

/** One persistent capture helper. Frames stay in the helper; callers read rectangles. */
export class CaptureClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private chunks: Buffer[] = [];
  private chunkBytes = 0;
  private waiters: Array<() => void> = [];
  private pending: PendingRead | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private attached = "";
  private generation = 0;
  private stopping = false;
  lastInfo: CaptureInfo | null = null;
  lastStep = "idle";
  duplicationOnly = false;
  lastExitCode: number | null = null;
  private unexpectedExit = false;
  private wgcActive = false;

  constructor(private readonly exePath: string, private readonly options: CaptureClientOptions = {}) {}

  start(): void {
    if (this.child || this.stopping) return;
    if (!this.options.spawnHelper && !existsSync(this.exePath)) {
      this.note(`helper missing at ${this.exePath}`);
      return;
    }
    const generation = ++this.generation;
    this.lastStep = "spawn";
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.options.spawnHelper
        ? this.options.spawnHelper(this.exePath, this.options.logPath)
        : spawn(
          process.platform === "win32" ? this.exePath : "wine",
          [
            ...(process.platform === "win32" ? [] : [this.exePath]),
            ...(this.duplicationOnly || this.options.duplicationOnly ? ["--duplication"] : []),
          ],
          {
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            ...process.env,
            ...(this.options.logPath ? { EXILE_CAPTURE_LOG: this.options.logPath } : {}),
          },
        });
    } catch (error) {
      this.note(`helper spawn failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.child = child;
    child.stdin.on("error", () => {
      // A helper that already exited can raise EPIPE on the next write.
    });
    this.chunks = [];
    this.chunkBytes = 0;
    this.duplicationOnly = this.options.duplicationOnly === true || this.duplicationOnly;
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.generation !== generation) return;
      this.chunks.push(chunk);
      this.chunkBytes += chunk.length;
      for (const waiter of this.waiters.splice(0)) waiter();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) this.note(`helper stderr: ${text}`);
    });
    child.on("error", (error) => {
      if (this.generation !== generation) return;
      this.note(`helper spawn error: ${error.message}`);
      this.failPending(captureFault(`The capture helper failed to start: ${error.message}`));
      if (this.child === child) this.child = null;
      this.attached = "";
    });
    child.on("exit", (code, signal) => {
      if (this.generation !== generation) return;
      this.lastExitCode = code;
      this.unexpectedExit = !this.stopping;
      this.note(`helper exit code ${code ?? "none"} signal ${signal ?? "none"}`);
      if (this.child === child) this.child = null;
      this.attached = "";
      this.lastInfo = null;
      this.failPending(captureFault(`The capture helper exited with code ${code ?? "none"}.`));
    });
    void this.command("PING").catch((error) => {
      this.note(`helper ping failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  stop(): void {
    this.stopping = true;
    this.restartHelper("stop");
    this.stopping = false;
  }

  /** Restart in desktop-duplication mode after a WGC crash. */
  restartDuplicationOnly(reason: string): void {
    this.duplicationOnly = true;
    this.stopping = false;
    this.restartHelper(reason);
    this.start();
  }

  crashed(): boolean {
    const code = this.lastExitCode;
    if (code === 3221225477 || code === -1073741819) return true;
    // Any unexpected helper exit during WGC is a crash, including RECT and FRAME.
    return this.unexpectedExit && this.wgcActive && !this.duplicationOnly;
  }

  /** Drop a hung or dead helper so the next command starts a fresh process. */
  restartHelper(reason: string): void {
    this.generation += 1;
    const child = this.child;
    this.child = null;
    this.attached = "";
    this.lastInfo = null;
    this.chunks = [];
    this.chunkBytes = 0;
    this.failPending(captureFault(`The capture helper was reset (${reason}).`));
    if (!child) return;
    try { child.stdin.write("QUIT\n"); } catch { /* The helper may already be gone. */ }
    child.kill();
  }

  async attach(title: string): Promise<CaptureInfo> {
    this.lastStep = "attach";
    try {
      if (this.attached === title && this.lastInfo) {
        const info = await this.info();
        if (info.width === this.lastInfo.width && info.height === this.lastInfo.height) return info;
      }
      const reply = await this.command(`ATTACH ${title}`);
      this.attached = title;
      this.lastInfo = reply.info;
      this.wgcActive = reply.info.method === "wgc";
      this.unexpectedExit = false;
      return reply.info;
    } catch (error) {
      if (this.crashed() && !this.duplicationOnly) {
        this.note("WGC helper crashed; restarting in duplication-only mode");
        this.restartDuplicationOnly("wgc-crash");
        const reply = await this.command(`ATTACH ${title}`);
        this.attached = title;
        this.lastInfo = reply.info;
        this.wgcActive = false;
        return reply.info;
      }
      throw error instanceof CaptureFault ? error : captureFault(error instanceof Error ? error.message : String(error));
    }
  }

  info(): Promise<CaptureInfo> {
    this.lastStep = "info";
    return this.command("INFO").then((reply) => {
      this.lastInfo = reply.info;
      return reply.info;
    });
  }

  async sample(points: Array<{ x: number; y: number }>): Promise<Uint8Array> {
    this.lastStep = "sample";
    const args = points.map((point) => `${Math.round(point.x)},${Math.round(point.y)}`).join(" ");
    const reply = await this.command(`SAMPLE ${args}`);
    return new Uint8Array(reply.bytes);
  }

  async rect(x: number, y: number, width: number, height: number): Promise<CaptureRectPixels> {
    this.lastStep = "rect";
    const reply = await this.command(`RECT ${Math.round(x)} ${Math.round(y)} ${Math.round(width)} ${Math.round(height)}`);
    const rectW = Number(reply.info.rectW ?? width);
    const rectH = Number(reply.info.rectH ?? height);
    const image = { width: rectW, height: rectH, data: new Uint8Array(reply.bytes) };
    if (image.data.length !== rectW * rectH * 4) throw captureFault("The capture helper returned an invalid frame.");
    return {
      ...reply.info,
      rectX: Number(reply.info.rectX ?? x),
      rectY: Number(reply.info.rectY ?? y),
      image,
    };
  }

  frame(): Promise<CaptureRectPixels> {
    this.lastStep = "frame";
    return this.command("FRAME").then((reply) => {
      const image = { width: reply.info.width, height: reply.info.height, data: new Uint8Array(reply.bytes) };
      if (!image.width || !image.height || image.data.length !== image.width * image.height * 4) {
        throw captureFault("The capture helper returned an invalid frame.");
      }
      return {
        ...reply.info,
        rectX: 0,
        rectY: 0,
        image,
      };
    });
  }

  /** Protocol probe used by tests. The payload includes 0x0A, 0x0D, and 0x1A. */
  binTest(size?: number): Promise<Buffer> {
    this.lastStep = "bintest";
    const command = size && size > 8 ? `BINTEST ${Math.round(size)}` : "BINTEST";
    return this.command(command).then((reply) => reply.bytes);
  }

  mask(rects: Array<{ x: number; y: number; width: number; height: number }>): Promise<void> {
    this.lastStep = "mask";
    const args = rects.flatMap((rect) => [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]);
    return this.command(`MASK ${args.join(" ")}`).then(() => undefined);
  }

  setTopmost(hwnd: string): Promise<void> {
    this.lastStep = "topmost";
    return this.command(`TOPMOST ${hwnd}`).then(() => undefined);
  }

  async aboveGame(hwnd: string): Promise<boolean> {
    this.lastStep = "above";
    const reply = await this.command(`ABOVE ${hwnd}`);
    return reply.raw.above === true;
  }

  private command(line: string): Promise<{ info: CaptureInfo & Record<string, unknown>; bytes: Buffer; raw: Record<string, unknown> }> {
    const run = this.queue.then(() => this.send(line));
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async send(line: string): Promise<{ info: CaptureInfo & Record<string, unknown>; bytes: Buffer; raw: Record<string, unknown> }> {
    this.start();
    const child = this.child;
    if (!child) throw captureFault("The capture helper is not running.");
    const generation = this.generation;
    try {
      child.stdin.write(`${line}\n`);
    } catch (error) {
      this.restartHelper("stdin");
      throw captureFault(error instanceof Error ? error.message : String(error));
    }
    const header = await this.readLine(generation);
    if (header.startsWith("ERR ")) throw captureFault(header.slice(4));
    const match = /^OK (\d+) (\{.*\})$/.exec(header);
    if (!match) throw captureFault("The capture helper returned an unreadable reply.");
    const count = Number(match[1]);
    const raw = JSON.parse(match[2]) as Record<string, unknown>;
    const bytes = count > 0 ? await this.readBytes(count, generation) : Buffer.alloc(0);
    const info = {
      method: String(raw.method ?? "none"),
      width: Number(raw.width ?? 0),
      height: Number(raw.height ?? 0),
      x: Number(raw.x ?? 0),
      y: Number(raw.y ?? 0),
      dpiScale: Number(raw.dpiScale ?? 1),
      captureMs: Number(raw.captureMs ?? 0),
      gapMs: Number(raw.gapMs ?? 0),
      ...raw,
    };
    return { info, bytes, raw };
  }

  private readLine(generation: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? 8000;
      const timer = setTimeout(() => {
        this.dropWaiter(tryRead);
        this.pending = null;
        this.note(`helper timeout during ${this.lastStep}`);
        this.restartHelper("timeout");
        reject(captureFault("The capture helper timed out."));
      }, timeoutMs);
      const tryRead = () => {
        if (this.generation !== generation) {
          clearTimeout(timer);
          reject(captureFault("The capture helper stopped."));
          return;
        }
        const buffer = this.compact();
        const newline = buffer.indexOf(0x0a);
        if (newline < 0) {
          this.waiters.push(tryRead);
          return;
        }
        clearTimeout(timer);
        this.pending = null;
        const line = buffer.subarray(0, newline).toString("utf8").replace(/\r$/, "");
        this.consume(newline + 1);
        resolve(line);
      };
      this.pending = {
        cancel: (error) => {
          clearTimeout(timer);
          this.dropWaiter(tryRead);
          reject(error);
        },
      };
      tryRead();
    });
  }

  private readBytes(count: number, generation: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? 8000;
      const timer = setTimeout(() => {
        this.dropWaiter(tryRead);
        this.pending = null;
        this.note(`helper pixel timeout during ${this.lastStep}`);
        this.restartHelper("pixel-timeout");
        reject(captureFault("The capture helper timed out while reading pixels."));
      }, timeoutMs);
      const tryRead = () => {
        if (this.generation !== generation) {
          clearTimeout(timer);
          reject(captureFault("The capture helper stopped."));
          return;
        }
        if (this.chunkBytes < count) {
          this.waiters.push(tryRead);
          return;
        }
        clearTimeout(timer);
        this.pending = null;
        const buffer = this.compact();
        const bytes = Buffer.from(buffer.subarray(0, count));
        this.consume(count);
        resolve(bytes);
      };
      this.pending = {
        cancel: (error) => {
          clearTimeout(timer);
          this.dropWaiter(tryRead);
          reject(error);
        },
      };
      tryRead();
    });
  }

  private compact(): Buffer {
    if (this.chunks.length === 0) return Buffer.alloc(0);
    if (this.chunks.length === 1) return this.chunks[0];
    const joined = Buffer.concat(this.chunks, this.chunkBytes);
    this.chunks = [joined];
    return joined;
  }

  private consume(count: number): void {
    const buffer = this.compact();
    const rest = buffer.subarray(count);
    this.chunks = rest.length ? [Buffer.from(rest)] : [];
    this.chunkBytes = rest.length;
  }

  private dropWaiter(waiter: () => void): void {
    this.waiters = this.waiters.filter((item) => item !== waiter);
  }

  private failPending(error: Error): void {
    const pending = this.pending;
    this.pending = null;
    this.waiters = [];
    pending?.cancel(error);
  }

  private note(line: string): void {
    this.options.log?.(line);
  }
}
