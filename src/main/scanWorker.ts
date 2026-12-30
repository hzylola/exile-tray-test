import { readFileSync } from "node:fs";
import os from "node:os";

os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DisplayCurrency, sanitizeDisplayCurrency } from "../core/prices/displayCurrency.js";
import { PriceLine } from "../core/prices/types.js";
import { shouldUsePluginScan } from "../core/plugins/scanLib.js";
import { createOcrPool, createTesseractEngine, resolveTesseract, warmupOcr } from "../core/recognition/ocr.js";
import { ritualPanelPresent, scanRitualImage } from "../core/recognition/altars/scan.js";
import { scanLogbookImage } from "../core/recognition/logbook.js";
import { RumourEntry } from "../core/rumours.js";
import { ScanProgress, scanRuneshapeImage } from "../core/recognition/scan.js";

interface ScanMessage {
  type?: string;
  requestId?: number;
  imagePath?: string;
  prices?: PriceLine[];
  appRoot?: string;
  displayCurrency?: DisplayCurrency;
  pluginRoot?: string;
  hostVersion?: string;
  iconDir?: string;
  rumours?: RumourEntry[];
  tooltip?: { x: number; y: number; width: number; height: number } | null;
  grid?: { x: number; y: number; cell: number; columns: number; rows: number; score: number } | null;
  badges?: Array<{ anchor: { x: number; y: number }; priceText?: string; sizePx?: number; recommended?: boolean }>;
}

function send(message: unknown): void {
  if (process.send) process.send(message);
}

const ocr = createOcrPool(3, createTesseractEngine());
void warmupOcr(ocr);
let loadedPluginKey = "";

process.on("message", async (message: ScanMessage) => {
  if (message.type === "warmup") {
    await warmupOcr(ocr);
    send({ type: "warm" });
    return;
  }
  if (message.type === "ocr-text" && message.imagePath) {
    try {
      if (message.appRoot) process.env.EXILE_APP_ROOT = message.appRoot;
      const bytes = await readFile(message.imagePath);
      const { decodeImage } = await import("../core/recognition/image.js");
      const text = await ocr.recognize(decodeImage(bytes), "6");
      send({ type: "ocr-text-result", requestId: message.requestId, text });
    } catch (error) {
      send({ type: "scan-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (message.type === "overlay-shot" && message.imagePath) {
    try {
      const { decodeImage, encodePng } = await import("../core/recognition/image.js");
      const { compositeOverlayBadges } = await import("../core/overlayShot.js");
      const image = decodeImage(await readFile(message.imagePath));
      compositeOverlayBadges(image, (message as { badges?: Array<{ anchor: { x: number; y: number }; priceText?: string; sizePx?: number; recommended?: boolean }> }).badges ?? []);
      send({ type: "overlay-shot-result", requestId: message.requestId, png: encodePng(image).toString("base64") });
    } catch (error) {
      send({ type: "scan-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if ((message.type !== "scan" && message.type !== "scan-ritual" && message.type !== "ritual-present" && message.type !== "scan-logbook") || !message.imagePath) return;
  try {
    if (message.appRoot) process.env.EXILE_APP_ROOT = message.appRoot;
    const location = resolveTesseract(message.appRoot);
    process.env.EXILE_TESSERACT = location.command;
    if (location.tessdataDir) process.env.EXILE_TESSDATA = location.tessdataDir;
    const bytes = await readFile(message.imagePath);
    if (message.type === "ritual-present") {
      send({ type: "ritual-present-result", requestId: message.requestId, present: ritualPanelPresent(bytes) });
      return;
    }
    if (message.type === "scan-logbook") {
      const scan = await scanLogbookImage(bytes, ocr, message.rumours, message.tooltip ?? null);
      send({ type: "scan-result", requestId: message.requestId, scan });
      return;
    }
    if (message.type === "scan-ritual") {
      const scan = await scanRitualImage(bytes, {
        prices: message.prices ?? [],
        iconDir: message.iconDir ?? "",
        displayCurrency: sanitizeDisplayCurrency(message.displayCurrency ?? "ecd"),
        ocr: null,
        grid: message.grid ?? null,
      });
      send({ type: "scan-result", requestId: message.requestId, scan });
      return;
    }
    const scan = withoutQuantityBreakdown(await scanWithPluginOrHost(bytes, message));
    send({ type: "scan-result", requestId: message.requestId, scan });
  } catch (error) {
    send({ type: "scan-error", requestId: message.requestId, message: error instanceof Error ? error.message : String(error) });
  }
});

async function scanWithPluginOrHost(bytes: Buffer, message: ScanMessage) {
  const options = {
    prices: message.prices ?? [],
    displayCurrency: sanitizeDisplayCurrency(message.displayCurrency ?? "ecd"),
    ocr,
    onProgress: (progress: ScanProgress) => send({ type: "scan-progress", requestId: message.requestId, progress: withoutProgressBreakdown(progress) }),
  };
  if (message.pluginRoot) {
    const require = createRequire(join(message.pluginRoot, "index.cjs"));
    const modulePath = join(message.pluginRoot, "lib", "core", "recognition", "scan.js");
    try {
      const pluginVersion = readPluginVersion(message.pluginRoot);
      const displaySource = readOptional(join(message.pluginRoot, "lib", "core", "prices", "displayCurrency.js"));
      if (shouldUsePluginScan(pluginVersion, message.hostVersion ?? "", displaySource)) {
        forgetPluginModules(message.pluginRoot);
        const pluginScan = require(modulePath) as { scanRuneshapeImage?: typeof scanRuneshapeImage };
        if (typeof pluginScan.scanRuneshapeImage === "function") {
          return pluginScan.scanRuneshapeImage(bytes, options);
        }
      }
    } catch {
      // Fall back to the scan code shipped with the host.
    }
  }
  return scanRuneshapeImage(bytes, options);
}

/** Drop cached plugin modules when the installed plugin version changes. */
function forgetPluginModules(pluginRoot: string): void {
  const key = `${pluginRoot}@${readPluginVersion(pluginRoot)}`;
  if (key === loadedPluginKey) return;
  for (const cached of Object.keys(require.cache)) {
    if (cached.startsWith(pluginRoot)) delete require.cache[cached];
  }
  loadedPluginKey = key;
}

function readOptional(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function readPluginVersion(pluginRoot: string): string {
  try {
    const manifest = JSON.parse(readFileSync(join(pluginRoot, "plugin.json"), "utf8")) as { version?: string };
    return manifest.version?.trim() || "";
  } catch {
    return "";
  }
}

/** Older plugin scan libraries still attach a per-unit breakdown such as "2× 0.06 chaos". */
function withoutQuantityBreakdown<T extends { badges?: Array<{ detail?: string | null }>; rows?: Array<{ detail?: string | null }> }>(scan: T): T {
  return {
    ...scan,
    badges: (scan.badges ?? []).map((badge) => ({ ...badge, detail: null })),
    rows: (scan.rows ?? []).map((row) => ({ ...row, detail: null })),
  };
}

function withoutProgressBreakdown(progress: ScanProgress): ScanProgress {
  if (progress.type !== "row" || !progress.badge) return progress;
  return { ...progress, badge: { ...progress.badge, detail: null } };
}

send({ type: "hello" });
