import { appendFile, mkdir, writeFile, readdir, stat, rm } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";

export const DEBUG_RECORD_MS = 5 * 60 * 1000;
export const DEBUG_RECORD_CAP_BYTES = 48 * 1024 * 1024;

export interface DebugCheckLine {
  at: string;
  pixel: string;
  route: string;
  changeDistance: number | null;
  decision: string;
  stalls: string;
  captureMethod?: string;
  captureMs?: number;
  scanMs?: number;
  gapMs?: number;
  cues?: string;
  firstCheck?: string;
  secondCheck?: string;
  trigger?: string;
  hideReason?: string;
  focus?: string;
  ocrRows?: string;
  ocrRaw?: string;
}

/** Five-minute recorder. Disk writes stay off the caller once a line is queued. */
export class DebugRecorder {
  private folder: string | null = null;
  private startedAt = 0;
  private bytes = 0;
  private queue: Promise<void> = Promise.resolve();
  private lines: string[] = [];
  active = false;

  start(folder: string, now = Date.now()): void {
    this.folder = folder;
    this.startedAt = now;
    this.bytes = 0;
    this.lines = [];
    this.active = true;
    this.queue = this.queue.then(() => mkdir(folder, { recursive: true })).then(() => undefined);
  }

  expired(now = Date.now()): boolean {
    return this.active && now - this.startedAt >= DEBUG_RECORD_MS;
  }

  noteCheck(line: DebugCheckLine): void {
    if (!this.active) return;
    const text = [
      line.at,
      `pixel=${line.pixel}`,
      `route=${line.route}`,
      `change=${line.changeDistance == null ? "-" : line.changeDistance.toFixed(3)}`,
      `decision=${line.decision}`,
      `capture=${line.captureMethod ?? "-"}`,
      `captureMs=${line.captureMs ?? "-"}`,
      `scanMs=${line.scanMs ?? "-"}`,
      `gapMs=${line.gapMs ?? "-"}`,
      `cues=${line.cues || "-"}`,
      `first=${line.firstCheck || "-"}`,
      `second=${line.secondCheck || "-"}`,
      `trigger=${line.trigger || "-"}`,
      `hide=${line.hideReason || "-"}`,
      `focus=${line.focus || "-"}`,
      `ocr=${line.ocrRows || "-"}`,
      `raw=${line.ocrRaw || "-"}`,
      `stalls=${line.stalls || "none"}`,
    ].join(" ");
    this.lines.push(text);
    this.enqueue(async () => {
      if (!this.folder) return;
      await appendFile(join(this.folder, "checks.log"), `${text}\n`, "utf8");
    });
  }

  notePicture(name: string, bytes: Buffer): void {
    if (!this.active || !this.folder) return;
    if (this.bytes + bytes.length > DEBUG_RECORD_CAP_BYTES) return;
    this.bytes += bytes.length;
    const folder = this.folder;
    this.enqueue(async () => {
      await writeFile(join(folder, name), bytes);
    });
  }

  async finish(): Promise<string | null> {
    if (!this.folder) return null;
    const folder = this.folder;
    this.active = false;
    await this.queue;
    const zipPath = `${folder}.zip`;
    await writeStoredZip(folder, zipPath);
    this.folder = null;
    return zipPath;
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch(() => undefined);
  }
}

async function writeStoredZip(folder: string, zipPath: string): Promise<void> {
  const names = await readdir(folder);
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const path = join(folder, name);
    const info = await stat(path);
    if (!info.isFile()) continue;
    const data = await import("node:fs/promises").then((fs) => fs.readFile(path));
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  await writeFile(zipPath, Buffer.concat([...parts, ...centrals, end]));
  await rm(folder, { recursive: true, force: true });
}
