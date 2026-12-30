import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  ipcMain,
  dialog,
  globalShortcut,
  shell,
  Notification,
} from "electron";
import { fork, spawn, ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream, unlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { decideCheckerActions } from "../core/checkerManager.js";
import { detectGames } from "../core/games.js";
import { checkerRestartBusy, quitChecker, restartChecker, CheckerRuntime } from "../core/checkers/restart.js";
import { CHECKERS, pickOfficialSetup, ReleaseAsset } from "../core/checkers.js";
import { settingsLeagueMessage } from "../core/checkers/trayActions.js";
import { parseHotkey, shouldRegisterHotkey, validateHotkey } from "../core/hotkey.js";
import { emptyPluginState } from "../core/plugins/state.js";
import { PluginHost, TrayMenuItem } from "../core/plugins/types.js";
import { bookUpdatedAt, mergePriceSnapshot, normalizeSnapshot } from "../core/prices/snapshot.js";
import { reparseSnapshotFromCache, snapshotNeedsChangeData } from "../core/prices/reparse.js";
import { scanNeedsPriceRefresh } from "../core/prices/refreshPolicy.js";
import { recognizeRewardImage } from "../core/recognition/recognize.js";
import { ScanProgress, ScanResult } from "../core/recognition/scan.js";
import { applyRecommendation, recommendSettingsFrom } from "../core/applyRecommend.js";
import { nextWatchState, RouteDecision, WatchState, runeshapePresent } from "../core/router.js";
import { encodePng, Raster } from "../core/recognition/image.js";
import { favoursCues, probeFromParts, worldMapCues } from "../core/windowCues.js";
import { isTransientCaptureError, noteBlankFrame, BlankWatch } from "../core/capturePolicy.js";
import { calibrationForSize, clearCalibration, migrateCalibration, SavedArea } from "../core/calibration.js";
import { classifyAutoResult } from "../core/autoOrchestrate.js";
import { captureFault, isCaptureFault, shortCaptureReason } from "../core/captureFault.js";
import { emptyTooltipMemory, sameTooltip, TooltipMemory } from "../core/tooltipWatch.js";
import {
  beginAutoCapture,
  decideAutoAction,
  emptyAutoWatch,
  endAutoCapture,
  finishReroll,
  hideAutoWatch,
  hintsForScan,
  noteAltarsPress,
  noteAutoScanResult,
  AutoWatchState,
} from "../core/autoWatch.js";
import { gridInRegion } from "../core/rerollButton.js";
import { FavoursGrid } from "../core/recognition/altars/grid.js";
import { CONFIRM_WAIT_MS, emptyConfirm, noteCheapCheck, noteFalseTrigger, ConfirmState, WatchTarget } from "../core/confirmTarget.js";
import { signaturesClose } from "../core/frameSignature.js";
import { LogbookScanResult } from "../core/recognition/logbook.js";
import { lockMatchesWindow, LockKind, RegionLock, scaleRect } from "../core/regionLock.js";
import { decodeSignature, FrameSignature, signatureDistance } from "../core/frameSignature.js";
import { EventLoopLagMonitor } from "../core/eventLoopLag.js";
import { expeditionWorthDrawing } from "../core/expeditionDraw.js";
import { formatStateShotError, formatTriggeredScan, StateShotBuffer } from "../core/stateShot.js";
import { frameIsBlank, frameIsInvalid } from "../core/tickCapture.js";
import { sampleFrame } from "../core/frameSignature.js";
import { DebugRecorder } from "../core/debugRecord.js";
import { DrawnScan, expeditionDrawn, logbookDrawn, ritualDrawn, sameDrawnResult } from "../core/scanDraw.js";
import { RitualScanResult } from "../core/recognition/altars/scan.js";
import { cacheRitualIcons } from "../core/recognition/altars/iconCache.js";
import { ScanSessionGate, workerMessageMatches } from "../core/scanSession.js";
import { migrateLoadedSettings, sanitizeSettings, userAgent, AppSettings } from "../core/settings.js";
import { clickDismissStart, noteOverlayClick, ClickDismissState } from "../core/overlayDismiss.js";
import { buildTrayMenuModel, TrayMenuNode } from "../core/trayMenu.js";
import { GGG_DISCLAIMER, GameId } from "../core/types.js";
import { PriceLine, PriceSnapshot } from "../core/prices/types.js";
import { createBuiltinPlugins } from "../plugins/builtins.js";
import { AppUpdater } from "./appUpdater.js";
import { PluginCatalogService } from "./pluginCatalog.js";
import { CATALOG_MANIFESTS } from "../core/plugins/state.js";
import { captureGameWindow, captureScriptPath, escapeIsDown, escapeScriptPath, hostScriptPath, WindowsHost } from "./capture.js";
import { CaptureClient, captureHelperPath } from "./captureClient.js";
import { initAppLog, logEvent } from "./appLog.js";
import { formatScanLog, saveFailedCapture } from "./scanDiagnostics.js";
import { checkerPidAlive, findCheckerBrowserUrl, officialConfigDir, officialOverlayKey, readCheckerListenInfo, sendCheckerQuit, terminateCheckerTree, verifiedPortFromListen } from "./checkerBridge.js";
import { CheckerLocator, locateScriptPath } from "./checkerLocate.js";
import { PriceOverlay } from "./overlay.js";
import { loadPluginState, PluginRuntime } from "./pluginRuntime.js";
import { WindowsAdapter, watcherScriptPath } from "./windowsAdapter.js";
import { APP_NAME, FLAVOR } from "../core/flavor.js";
import { applyFlavorIdentity } from "./flavorIdentity.js";

applyFlavorIdentity();

const VERSION = app.getVersion();

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let adapter: WindowsAdapter | null = null;
let worker: ChildProcess | null = null;
let scanWorker: ChildProcess | null = null;
let watchWorker: ChildProcess | null = null;
let watchRequestId = 0;
let overlay: PriceOverlay | null = null;
let plugins: PluginRuntime | null = null;
let catalog: PluginCatalogService | null = null;
let updater: AppUpdater | null = null;
let locator: CheckerLocator | null = null;
let scanBusy = false;
let scanLive = false;
let scanDismissed = false;
let scanJobs = 0;
let scanWorkerRestartPending = false;
const CAPTURE_SETTLE_MS = 80;
let scanEpoch = 0;
let scanRequestId = 0;
const scanSessions = new ScanSessionGate();
const pendingScanRejects = new Set<(error: Error) => void>();
const heldQuit = { poe1: false, poe2: false };
let activeCapture: { x: number; y: number; width: number; height: number; path: string; title: string } | null = null;
const ritualPresentCache = new Map<string, boolean>();
let progressImage = { width: 1, height: 1 };
let progressSlots: Array<{ x: number; y: number; priceText: string; detail?: string | null; tier?: string | null; placeholder?: boolean; low?: { text: string; tier: string } | null; high?: { text: string; tier: string } | null; trend?: string | null; sizePx?: number | null; label?: string | null } | null> = [];
let escapeTimer: NodeJS.Timeout | null = null;
let windowsHost: WindowsHost | null = null;
let captureClient: CaptureClient | null = null;
let confirmState: ConfirmState = emptyConfirm();
let calibration: { expedition: SavedArea | null; altars: SavedArea | null } = { expedition: null, altars: null };
let lastFocusTitle = "";
let lastGameFocused = false;
let blankWatch: BlankWatch = { since: null };
let lastMapRect: { x: number; y: number; width: number; height: number } | null = null;
let tooltipMemory: TooltipMemory = emptyTooltipMemory();
let lastGameWindow: { x: number; y: number; width: number; height: number } | null = null;
let autoWatch: AutoWatchState = emptyAutoWatch();
let lastProbeFrame: Buffer | null = null;
let lastProbeSize = { width: 640, height: 360 };
let lastRejectedFull: { frame: Buffer; width: number; height: number } | null = null;
let autoScanFound = false;
let lastScanPicture: Buffer | null = null;
let pendingAutoCapture: { kind: "expedition" | "altars" | "logbook"; path: string; capture: { x: number; y: number; width: number; height: number; path: string; title: string; dpiScale?: number } } | null = null;
let clickDismiss: ClickDismissState = { ignoreHeld: false };
let dismissPollBusy = false;
let settings: AppSettings;
let prices: PriceSnapshot | null = null;
let priceError: string | null = null;
let priceBusy = false;
let registeredHotkey: string | null = null;
let registeredHotkeys: string[] = [];
let activeRoute: string | null = null;
let watchState: WatchState = { misses: 0, lastHash: null, lastKind: "none", showing: false };
let watchBusy = false;
let watchTimer: NodeJS.Timeout | null = null;
let lastAtlasCheck = 0;
let lastAtlasSeenAt = 0;
let autoOverlay = false;
let lastDebugReport: string[] = [];
let lastPollBlockMs = 0;
let lastDrawBlockMs = 0;
let regionLock: RegionLock | null = null;
const regionLocks: Partial<Record<LockKind, RegionLock>> = {};
let lastDrawn: DrawnScan | null = null;
let lastDrawnCapture: { x: number; y: number; width: number; height: number } | null = null;
let lastDebugBadges: Array<{ anchor: { x: number; y: number }; priceText?: string; sizePx?: number; recommended?: boolean }> = [];
let forceFullDetect = false;
let lastWatchSamples: FrameSignature | null = null;
let lastRegionSamples: FrameSignature | null = null;
let regionBaselinePending = false;
let lastChangeDistance: number | null = null;
const lagMonitor = new EventLoopLagMonitor();
const stateShots = new StateShotBuffer();
const debugRecorder = new DebugRecorder();
let debugRecordTimer: NodeJS.Timeout | null = null;
let scanDecision = "idle";
let pendingShotFrame: Buffer | null = null;
let pendingShotRoute = "none";
let pendingShotReason = "";
let stateShotSaving = false;
let hotkeyError: string | null = null;
let lastNotice = "";
let hotkeyCaptureUsed = false;
let hotkeyActive = false;
const missingNotified = new Set<GameId>();
const downloads: Partial<Record<GameId, string>> = {};
const startedByUs = new Set<GameId>();
const lastStartAt: Partial<Record<GameId, number>> = {};
const hotkeyHandlers: Array<() => void | Promise<void>> = [];
const pluginHotkeyHandlers = new Map<string, Array<() => void | Promise<void>>>();
const priceWaiters: Array<() => void> = [];
let staleTimer: NodeJS.Timeout | null = null;

function dataDir(): string {
  return app.getPath("userData");
}

function settingsPath(): string {
  return join(dataDir(), "settings.json");
}

function pluginStatePath(): string {
  return join(dataDir(), "plugins.json");
}

function ritualIconDir(): string {
  return join(dataDir(), "ritual-icons");
}

function pluginsDir(): string {
  return join(dataDir(), "plugins");
}

function bundledPluginsDir(): string {
  const packaged = join(app.getAppPath(), "dist", "resources", "bundled-plugins");
  if (existsSync(packaged)) return packaged;
  return join(app.getAppPath(), "resources", "bundled-plugins");
}

function catalogCachePath(): string {
  return join(dataDir(), "plugin-catalog.json");
}

function snapshotPath(): string {
  return join(dataDir(), "prices", "snapshot.json");
}

function loadSettings(): AppSettings {
  try {
    const migrated = migrateLoadedSettings(JSON.parse(readFileSync(settingsPath(), "utf8")));
    settings = migrated.settings;
    if (migrated.persist) saveSettingsFile();
    return settings;
  } catch {
    settings = sanitizeSettings(null);
    return settings;
  }
}

function saveSettingsFile(): void {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(settingsPath(), JSON.stringify({ ...settings, displayCurrencyMigrated: true }, null, 2), "utf8");
}

function savePluginState(): void {
  if (!plugins) return;
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(pluginStatePath(), JSON.stringify(plugins.getState(), null, 2), "utf8");
}

function loadSavedPrices(): void {
  try {
    prices = normalizeSnapshot(JSON.parse(readFileSync(snapshotPath(), "utf8")), settings.ninjaBaseUrl);
  } catch {
    prices = null;
  }
  if (prices) notePricesChanged();
  if (!prices || !snapshotNeedsChangeData(prices)) return;
  try {
    const cache = JSON.parse(readFileSync(join(dataDir(), "prices", "ninja-cache.json"), "utf8")) as { entries?: Record<string, { body?: unknown }> };
    prices = reparseSnapshotFromCache(prices, cache, settings.ninjaBaseUrl);
    savePrices();
  } catch {
    // Older snapshots still load. The next successful refresh fills weekly change.
  }
  if (prices) notePricesChanged();
}

function savePrices(): void {
  if (!prices) return;
  mkdirSync(join(dataDir(), "prices"), { recursive: true });
  writeFileSync(snapshotPath(), JSON.stringify(prices), "utf8");
}

function pluginOn(id: string): boolean {
  if (!plugins) return true;
  return plugins.isActive(id);
}

function resolveCheckerPath(game: GameId): string | null {
  const configured = game === "poe1" ? settings.checkerPathPoe1 : settings.checkerPathPoe2;
  if (configured && existsSync(configured)) return configured;
  return locator?.path(game, adapter?.snapshot().processes ?? []) ?? null;
}

function checkerEnabled(): { poe1: boolean; poe2: boolean } {
  return {
    poe1: pluginOn("awakened-poe-trade"),
    poe2: pluginOn("exiled-exchange-2"),
  };
}

function managedPaths(): { poe1: string | null; poe2: string | null } {
  const enabled = checkerEnabled();
  return {
    poe1: enabled.poe1 ? resolveCheckerPath("poe1") : null,
    poe2: enabled.poe2 ? resolveCheckerPath("poe2") : null,
  };
}

let priceRevision = 0;
let lastBroadcastKey = "";
let lastPriceRevisionSent = -1;

function publicState(includePrices = true) {
  const snapshot = adapter?.snapshot() ?? { windows: [], processes: [], foregroundTitle: null };
  const paths = { poe1: resolveCheckerPath("poe1"), poe2: resolveCheckerPath("poe2") };
  const decision = decideCheckerActions(snapshot, managedPaths(), checkerEnabled(), checkerHold());
  return {
    disclaimer: GGG_DISCLAIMER,
    version: VERSION,
    appName: APP_NAME,
    platform: process.platform,
    settings,
    paths,
    downloads,
    decision,
    prices: includePrices ? prices : undefined,
    priceRevision,
    priceError,
    priceBusy,
    notice: lastNotice,
    debugRecording: debugRecorder.active,
    hotkeyError,
    startedByUs: [...startedByUs],
    plugins: pluginRecords(),
    pluginsDir: pluginsDir(),
    catalog: catalog?.status() ?? [],
    catalogError: catalog?.lastError ?? null,
  };
}

function pluginRecords() {
  const records = plugins?.records() ?? [];
  const present = new Set(records.map((record) => record.manifest.id));
  for (const manifest of CATALOG_MANIFESTS) {
    if (present.has(manifest.id)) continue;
    const removed = plugins?.choice(manifest.id).removed ?? false;
    records.push({
      manifest,
      status: "removed",
      source: "catalog",
      error: removed ? null : "Not installed.",
    });
  }
  return records;
}

function broadcast(force = false): void {
  const state = publicState(false);
  const games = [];
  if (state.decision.presence.poe1) games.push("PoE 1");
  if (state.decision.presence.poe2) games.push("PoE 2");
  const versionLabel = `${APP_NAME} ${VERSION}`;
  const recording = debugRecorder.active ? " · recording" : "";
  tray?.setToolTip(games.length ? `${versionLabel}${recording} · ${games.join(" + ")}` : `${versionLabel}${recording}`);
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
  const key = JSON.stringify(state);
  if (force || key !== lastBroadcastKey) {
    lastBroadcastKey = key;
    mainWindow.webContents.send("state:update", state);
  }
  if (force || priceRevision !== lastPriceRevisionSent) {
    lastPriceRevisionSent = priceRevision;
    mainWindow.webContents.send("prices:update", {
      priceRevision,
      prices,
      priceError,
      priceBusy,
    });
  }
}

function notePricesChanged(): void {
  priceRevision += 1;
}

function showWindow(): void {
  if (!mainWindow) createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

function showOptions(): void {
  showWindow();
  mainWindow?.webContents.send("ui:tab", "options");
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(join(__dirname, "..", "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("show", () => broadcast(true));
  mainWindow.on("close", (event) => {
    event.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.on("focus", syncHotkey);
  mainWindow.on("blur", syncHotkey);
}

function createTray(): void {
  const icon = nativeImage.createFromPath(join(__dirname, "..", "resources", "icon.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip(`${APP_NAME} ${VERSION}`);
  tray.on("click", showWindow);
  rebuildTray();
}

function rebuildTray(): void {
  if (!tray) return;
  const model = buildTrayMenuModel(plugins?.records() ?? []);
  const extra = plugins?.extraTrayItems() ?? [];
  const template = [
    { label: `Open ${APP_NAME}`, click: showWindow },
    { type: "separator" as const },
    ...model.filter((item) => item.id !== "quit").map((item) => toElectronItem(item)),
    ...extra.map((item) => trayItemToElectron(item)),
    { type: "separator" as const },
    {
      label: "Quit",
      click: () => {
        app.exit(0);
      },
    },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function toElectronItem(node: TrayMenuNode): Electron.MenuItemConstructorOptions {
  if (node.submenu) {
    return {
      label: node.label,
      enabled: node.enabled !== false,
      submenu: node.submenu.map((child) => toElectronItem(child)),
    };
  }
  return {
    label: node.label,
    enabled: node.enabled !== false,
    click: () => {
      void onTrayAction(node.id);
    },
  };
}

function trayItemToElectron(item: TrayMenuItem): Electron.MenuItemConstructorOptions {
  if (item.submenu) {
    return {
      label: item.label,
      enabled: item.enabled !== false,
      submenu: item.submenu.map((child) => trayItemToElectron(child)),
    };
  }
  return {
    label: item.label,
    enabled: item.enabled !== false,
    click: item.click,
  };
}

async function onTrayAction(id: string): Promise<void> {
  if (id === "options") {
    showOptions();
    return;
  }
  if (id === "update-prices") {
    requestPrices(["poe1", "poe2"], true);
    return;
  }
  if (id === "check-updates") {
    await updater?.check(true);
    return;
  }
  if (id === "z-trade-expedition") {
    lastNotice = pluginOn("z-trade-expedition")
      ? "Open the Runeshape Combinations panel in Path of Exile 2 and press the hotkey."
      : "Z Trade Expedition is turned off.";
    broadcast();
    return;
  }
  if (id === "z-trade-altars") {
    lastNotice = pluginOn("z-trade-altars")
      ? "Open the Ritual Favours window in Path of Exile 2 and press the hotkey."
      : "Z Trade Altars is turned off.";
    broadcast();
    return;
  }
  const [game, action] = id.split(":") as [GameId | string, string | undefined];
  if ((game === "poe1" || game === "poe2") && action) {
    await runCheckerAction(game, action);
  }
}

async function runCheckerAction(game: GameId, action: string): Promise<void> {
  try {
    if (action === "settings-league") {
      await dialog.showMessageBox({
        title: "Settings",
        message: settingsLeagueMessage(game, officialOverlayKey(game)),
      });
      return;
    }
    if (action === "open-config") {
      const folder = officialConfigDir(game);
      mkdirSync(folder, { recursive: true });
      const opened = await shell.openPath(folder);
      if (opened) throw new Error(opened);
      return;
    }
    if (action === "open-browser") {
      const url = await findCheckerBrowserUrl(game, app.getAppPath());
      await shell.openExternal(url);
      return;
    }
    if (action === "restart") {
      heldQuit[game] = true;
      const result = await restartChecker(checkerStopInput(game));
      if (result === "started") heldQuit[game] = false;
      lastNotice = result === "busy"
        ? `${CHECKERS[game].displayName} is already restarting.`
        : result === "failed"
          ? `${CHECKERS[game].displayName} could not be stopped.`
          : `Restarted ${CHECKERS[game].displayName}.`;
      broadcast();
      return;
    }
    if (action === "quit") {
      heldQuit[game] = true;
      const result = await quitChecker(checkerStopInput(game));
      lastNotice = result === "busy"
        ? `${CHECKERS[game].displayName} is already stopping.`
        : result === "failed"
          ? `${CHECKERS[game].displayName} could not be stopped.`
          : `Quit ${CHECKERS[game].displayName}.`;
      broadcast();
    }
  } catch (error) {
    lastNotice = error instanceof Error ? error.message : String(error);
    broadcast();
  }
}

function startWorker(): void {
  if (worker) return;
  const workerPath = join(__dirname, "priceWorker.js");
  worker = fork(workerPath, [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  worker.on("message", (message: { type?: string; snapshot?: PriceSnapshot; message?: string }) => {
    if (message.type === "ready") {
      requestPrices(["poe1", "poe2"], true);
    } else if (message.type === "prices" && message.snapshot) {
      prices = mergePriceSnapshot(prices, message.snapshot);
      notePricesChanged();
      priceBusy = false;
      const failed = [...prices.poe1.errors, ...prices.poe2.errors];
      priceError = failed.length && !prices.poe1.lines.length && !prices.poe2.lines.length
        ? failed[0]
        : null;
      if (failed.length && (prices.poe1.lines.length || prices.poe2.lines.length)) {
        lastNotice = "poe.ninja update failed for part of the download. Saved prices were kept where needed.";
      }
      savePrices();
      void cacheRitualIcons(ritualIconDir(), prices.poe2.lines, userAgent(VERSION, settings.contact)).catch(() => {
        // A missed icon stays absent. The next price refresh tries again.
      });
      finishPriceWaiters();
      broadcast();
    } else if (message.type === "error") {
      priceBusy = false;
      priceError = message.message ?? "Price update failed.";
      lastNotice = prices?.poe1.lines.length || prices?.poe2.lines.length
        ? `poe.ninja update failed. ${APP_NAME} is using the prices already saved on this computer.`
        : priceError;
      finishPriceWaiters();
      broadcast();
    }
  });
  worker.on("exit", () => {
    worker = null;
    priceBusy = false;
    priceError = "The price module stopped. Checkers are unaffected. It will be started again.";
    finishPriceWaiters();
    broadcast();
    setTimeout(startWorker, 5000);
  });
  worker.send({
    type: "configure",
    config: {
      cacheDir: join(dataDir(), "prices"),
      baseUrl: settings.ninjaBaseUrl,
      userAgent: userAgent(VERSION, settings.contact),
    },
  });
}

function requestPrices(games: GameId[], force: boolean): void {
  if (!worker) startWorker();
  priceBusy = true;
  broadcast();
  worker?.send({
    type: "refresh",
    games,
    force,
    leagues: {
      poe1: settings.leaguePoe1,
      poe2: settings.leaguePoe2,
    },
  });
}

function refreshAndWait(games: GameId[], force: boolean): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve();
    }, 120000);
    priceWaiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
    requestPrices(games, force);
  });
}

function finishPriceWaiters(): void {
  const waiting = priceWaiters.splice(0, priceWaiters.length);
  for (const waiter of waiting) waiter();
}

function scheduleStaleCheck(): void {
  if (staleTimer) clearInterval(staleTimer);
  staleTimer = setInterval(() => {
    const stale: GameId[] = [];
    if (scanNeedsPriceRefresh(bookUpdatedAt(prices, "poe1"), new Date(), settings.priceRefreshHours)) stale.push("poe1");
    if (scanNeedsPriceRefresh(bookUpdatedAt(prices, "poe2"), new Date(), settings.priceRefreshHours)) stale.push("poe2");
    if (stale.length) requestPrices(stale, true);
  }, 15 * 60 * 1000);
}

function syncHotkey(): void {
  const snapshot = adapter?.snapshot();
  const focused = snapshot?.foregroundTitle === "Path of Exile" || snapshot?.foregroundTitle === "Path of Exile 2"
    ? (snapshot.foregroundTitle === "Path of Exile 2" ? "poe2" : "poe1")
    : null;
  const appFocused = Boolean(mainWindow?.isFocused());
  const want = shouldRegisterHotkey(focused, appFocused);
  const wanted = hotkeyRegistrations();
  if (!want || wanted.length === 0) {
    unregisterScanHotkeys();
    return;
  }
  const key = wanted.map((item) => item.accelerator).sort().join("|");
  if (registeredHotkey === key) return;
  unregisterScanHotkeys();
  let ok = true;
  for (const item of wanted) {
    const registered = globalShortcut.register(item.accelerator, item.handler);
    if (registered) registeredHotkeys.push(item.accelerator);
    else ok = false;
  }
  registeredHotkey = ok ? key : null;
  reportHotkeyRegistration(ok);
}

function hotkeyRegistrations(): Array<{ accelerator: string; handler: () => void }> {
  const items: Array<{ accelerator: string; handler: () => void }> = [];
  const expedition = pluginOn("z-trade-expedition") ? parseHotkey(settings.hotkey) : null;
  const altars = pluginOn("z-trade-altars") ? parseHotkey(settings.altarsHotkey) : null;
  if (expedition && altars && expedition.accelerator === altars.accelerator) {
    items.push({ accelerator: expedition.accelerator, handler: () => { void handleHotkey("shared"); } });
  } else {
    if (expedition) items.push({ accelerator: expedition.accelerator, handler: () => { void handleHotkey("expedition"); } });
    if (altars) items.push({ accelerator: altars.accelerator, handler: () => { void handleHotkey("altars"); } });
  }
  if (settings.debugShot) {
    const debug = parseHotkey(settings.debugHotkey);
    if (debug) items.push({ accelerator: debug.accelerator, handler: () => { void handleDebugShot(); } });
  }
  return items;
}

function unregisterScanHotkeys(): void {
  for (const accelerator of registeredHotkeys) globalShortcut.unregister(accelerator);
  registeredHotkeys = [];
  registeredHotkey = null;
}

function reportHotkeyRegistration(ok: boolean): void {
  if (!ok) {
    const message = `${settings.hotkey} could not be registered. Another app may already be using it.`;
    if (hotkeyError !== message) logEvent(message);
    hotkeyError = message;
    return;
  }
  hotkeyError = null;
}

/** Check the shortcut while Options is focused, then release it so typing is not swallowed. */
function probeHotkeyAvailability(): void {
  const parsed = parseHotkey(settings.hotkey);
  if (!parsed) {
    hotkeyError = null;
    return;
  }
  if (registeredHotkeys.includes(parsed.accelerator)) {
    hotkeyError = null;
    return;
  }
  const ok = globalShortcut.register(parsed.accelerator, () => { void handleHotkey("expedition"); });
  if (ok) globalShortcut.unregister(parsed.accelerator);
  reportHotkeyRegistration(ok);
}

async function handleHotkey(source: "expedition" | "altars" | "shared" | "auto" = "shared"): Promise<void> {
  autoOverlay = source === "auto";
  if (source !== "auto") autoWatch = endAutoCapture(autoWatch);
  if (source !== "auto" && (overlay?.visible() || scanLive)) {
    dismissScanSession();
    overlay?.hide();
    stopEscapePoll();
    return;
  }
  const session = beginScanSession();
  hotkeyActive = true;
  hotkeyCaptureUsed = false;
  activeRoute = null;
  if (scanJobs > 0) abandonScanWorker();
  try {
    await scanSessions.storage.run(session, async () => {
      if (pluginOn("z-trade-expedition") || pluginOn("z-trade-altars")) {
        const title = adapter?.snapshot().foregroundTitle ?? "";
        if (title === "Path of Exile 2" && scanNeedsPriceRefresh(bookUpdatedAt(prices, "poe2"), new Date(), settings.priceRefreshHours)) {
          lastNotice = "Saved prices are older than the refresh interval. Updating from poe.ninja…";
          overlay?.showScanning(null);
          startEscapePoll();
          broadcast();
          await refreshAndWait(["poe2"], true);
          if (!scanSessions.isCurrent(session)) return;
          await overlay?.hideForCapture();
          await delay(CAPTURE_SETTLE_MS);
        }
      }
      if (!scanSessions.isCurrent(session)) return;
      if (!hotkeyHandlers.length) {
        lastNotice = "No scan plugin is enabled. Install or turn on Z Trade Expedition or Z Trade Altars in Options.";
        showScanStatus(lastNotice);
        broadcast();
      }
      const title = adapter?.snapshot().foregroundTitle ?? "";
      if (title === "Path of Exile 2") {
        const captureStarted = Date.now();
        const imagePath = pendingAutoCapture && source === "auto" ? pendingAutoCapture.path : scanCapturePath(session);
        hotkeyCaptureUsed = true;
        const capture = pendingAutoCapture && source === "auto"
          ? pendingAutoCapture.capture
          : await captureFocusedWindow(title, imagePath);
        if (pendingAutoCapture && source === "auto") activeCapture = capture;
        const captureMs = Date.now() - captureStarted;
        const classifyStarted = Date.now();
        const decision = pendingAutoCapture && source === "auto"
      ? { kind: pendingAutoCapture.kind, atlas: pendingAutoCapture.kind === "logbook", elapsedMs: 0, reason: pendingAutoCapture.kind }
      : await classifyCapture(capture.path);
        const classifyMs = Date.now() - classifyStarted;
        activeRoute = decision.kind === "none" ? (source === "altars" ? "altars" : "expedition") : decision.kind;
        lastDebugReport = [
          `route: ${decision.kind}`,
          `reason: ${decision.reason}`,
          `captureMs: ${captureMs}`,
          `classifyMs: ${classifyMs}`,
          `source: ${source}`,
        ];
        pendingShotRoute = decision.kind;
        pendingShotReason = decision.reason;
        if (settings.debugShot && source === "auto" && pendingAutoCapture) {
          pendingShotFrame = await readFile(pendingAutoCapture.path);
        }
        if (settings.debugShot && pendingShotFrame) {
          stateShots.push({
            at: new Date().toISOString(),
            frame: pendingShotFrame,
            route: decision.kind,
            reason: decision.reason,
            changeDistance: lastChangeDistance,
            rows: [],
            recommendation: null,
            decision: "started",
            overlayVisible: Boolean(overlay?.visible()),
            timings: { captureMs, classifyMs },
            trigger: decision.kind,
            stalls: lagMonitor.recent(),
            badges: [],
            imageWidth: capture.width,
            imageHeight: capture.height,
          });
        }
        if (source === "auto" && decision.kind === "none") {
          stateShots.updateLast({ decision: "suppressed: no target", overlayVisible: Boolean(overlay?.visible()) });
          overlay?.clearTarget();
          return;
        }
        if (source === "auto" && decision.kind === "expedition" && !settings.runeshapeAutomatic) return;
        if (source === "auto" && decision.kind === "logbook" && !settings.logbookAutomatic) return;
        if (source === "auto" && decision.kind === "altars" && !settings.altarsAutomatic) return;
        if (decision.kind === "altars" && source === "expedition") activeRoute = "expedition";
        if ((decision.kind === "expedition" || decision.kind === "logbook") && source === "altars") activeRoute = "altars";
      }
      const handlers = handlersForRoute(activeRoute, source);
      for (const handler of handlers) {
        await handler();
      }
    });
  } catch (error) {
    if (!scanSessions.isCurrent(session)) return;
    const message = error instanceof Error ? error.message : String(error);
    lastNotice = message;
    showScanStatus(message, session);
    broadcast();
  } finally {
    if (scanSessions.finish(session)) {
      scanLive = false;
      hotkeyActive = false;
      hotkeyCaptureUsed = false;
    }
  }
}

function handlersForRoute(route: string | null, source: "expedition" | "altars" | "shared" | "auto"): Array<() => void | Promise<void>> {
  if (route === "altars") return pluginHotkeyHandlers.get("z-trade-altars") ?? [];
  if (route === "expedition" || route === "logbook") return pluginHotkeyHandlers.get("z-trade-expedition") ?? [];
  if (source === "altars") return pluginHotkeyHandlers.get("z-trade-altars") ?? hotkeyHandlers;
  if (source === "expedition") return pluginHotkeyHandlers.get("z-trade-expedition") ?? hotkeyHandlers;
  return hotkeyHandlers;
}

function beginScanSession(): number {
  const session = scanSessions.begin();
  scanLive = true;
  scanDismissed = false;
  scanEpoch = session;
  activeCapture = null;
  ritualPresentCache.clear();
  progressSlots = [];
  return session;
}

function dismissScanSession(): void {
  scanSessions.dismiss();
  scanLive = false;
  scanDismissed = true;
  scanEpoch = scanSessions.id();
  if (scanJobs > 0) abandonScanWorker();
}

function currentScanSession(): number | undefined {
  return scanSessions.callerSession();
}

function scanSessionIsCurrent(session: number | undefined): boolean {
  return session != null && scanSessions.canDraw(session);
}

function showScanStatus(message: string, session = currentScanSession()): void {
  if (!scanSessions.canDraw(session)) return;
  if (autoOverlay) {
    logEvent(`automatic scan stayed silent: ${message}`);
    return;
  }
  overlay?.showStatus(message, settings.overlayTimeoutSeconds);
  startEscapePoll();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function applyScanProgress(progress: ScanProgress, session: number): void {
  if (autoOverlay) return;
  if (!scanSessions.canDraw(session) || !scanLive || !overlay || !activeCapture) return;
  lastDrawn = null;
  if (progress.type === "rows") {
    progressImage = { width: progress.imageWidth, height: progress.imageHeight };
    progressSlots = progress.anchors.map((anchor) => ({
      x: anchor.x / progress.imageWidth,
      y: anchor.y / progress.imageHeight,
      priceText: "…",
      placeholder: true,
    }));
  } else if (progress.type === "row") {
    const anchor = progress.badge
      ? {
        x: progress.badge.anchor.x / progressImage.width,
        y: progress.badge.anchor.y / progressImage.height,
        priceText: progress.badge.priceText,
        detail: null,
        tier: progress.badge.tier,
        low: progress.badge.low,
        high: progress.badge.high,
        trend: progress.badge.trend,
        sizePx: progress.badge.sizePx,
        label: progress.badge.label,
      }
      : null;
    progressSlots[progress.index] = anchor;
  }
  overlay.showProgress(
    activeCapture,
    progressImage.width,
    progressImage.height,
    progressSlots.filter((badge): badge is NonNullable<typeof badge> => Boolean(badge)),
  );
}

async function runRewardScan(): Promise<void> {
  if (scanBusy) return;
  scanBusy = true;
  try {
    const snapshot = adapter?.snapshot();
    const title = snapshot?.foregroundTitle ?? "";
    if (title !== "Path of Exile 2") {
      lastNotice = "Runeshape prices are for Path of Exile 2.";
      broadcast();
      return;
    }
    if (scanNeedsPriceRefresh(bookUpdatedAt(prices, "poe2"), new Date(), settings.priceRefreshHours)) {
      lastNotice = "Saved prices are older than the refresh interval. Updating from poe.ninja…";
      overlay?.showScanning(null);
      startEscapePoll();
      broadcast();
      await refreshAndWait(["poe2"], true);
      await overlay?.hideForCapture();
      await delay(CAPTURE_SETTLE_MS);
    }
    const cached = prices?.poe2?.lines ?? [];
    if (!cached.length) {
      lastNotice = priceError
        ? "Prices are not available. The poe.ninja update failed and no saved copy was found."
        : "Prices are not loaded yet.";
      broadcast();
      return;
    }
    const session = currentScanSession() ?? scanSessions.id();
    const imagePath = scanCapturePath(session);
    hotkeyCaptureUsed = true;
    const capture = await captureFocusedWindow(title, imagePath);
    const scan = await scanInWorker(imagePath, cached, settings.displayCurrency, session);
    recordScan(imagePath, scan);
    removeCaptureFile(imagePath);
    if (scanSessions.canDraw(session)) overlay?.show(capture, scan, settings.overlayTimeoutSeconds);
    startEscapePoll();
    lastNotice = scan.found
      ? `Read ${scan.badges.filter((badge) => !badge.label && badge.priceText !== "?").length} priced rewards from the Runeshape panel.`
      : scan.status ?? "Runeshape panel not found";
    broadcast();
  } catch (error) {
    lastNotice = error instanceof Error ? error.message : String(error);
    showScanStatus(lastNotice);
    broadcast();
  } finally {
    scanBusy = false;
  }
}

function recordScan(imagePath: string, scan: ScanResult): void {
  logEvent(formatScanLog(scan));
  if (!scan.found) {
    const saved = saveFailedCapture(dataDir(), imagePath);
    if (saved) logEvent(`Saved the failed capture to ${saved}`);
  }
}

function startScanWorker(): void {
  if (scanWorker) return;
  scanWorker = fork(join(__dirname, "scanWorker.js"), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      EXILE_APP_ROOT: app.getAppPath(),
    },
  });
  scanWorker.on("exit", () => {
    scanWorker = null;
  });
}

function restartScanWorker(): void {
  if (scanJobs > 0) {
    scanWorkerRestartPending = true;
    return;
  }
  const child = scanWorker;
  scanWorker = null;
  child?.kill();
  startScanWorker();
}

function scanCapturePath(session: number): string {
  return join(tmpdir(), `exile-tray-scan-${process.pid}-${session}.png`);
}

async function classifyCapture(imagePath: string): Promise<RouteDecision> {
  const watched = await watchInWorker(imagePath, "watch");
  return watched.decision;
}

function targetName(kind: string): string {
  if (kind === "expedition") return "Runes";
  if (kind === "altars") return "Altars";
  if (kind === "logbook") return "Uncharted Waters";
  return "";
}

function rememberLock(lock: RegionLock): void {
  regionLocks[lock.kind] = lock;
  regionLock = lock;
  if (lock.kind !== "logbook") saveRegionLock();
}

function clearRememberedDraw(): void {
  lastDrawn = null;
  lastDrawnCapture = null;
}

function removeCaptureFile(imagePath: string): void {
  try {
    unlinkSync(imagePath);
  } catch {
    // The capture is temporary. A failed scan may already have copied it.
  }
}

function abandonScanWorker(): void {
  const pending = [...pendingScanRejects];
  pendingScanRejects.clear();
  for (const reject of pending) reject(new Error("The previous reward scan was abandoned."));
  const child = scanWorker;
  scanWorker = null;
  scanJobs = 0;
  child?.removeAllListeners();
  child?.kill();
  startScanWorker();
}

function scanInWorker(imagePath: string, priceLines: PriceLine[], displayCurrency: string, session: number): Promise<ScanResult> {
  startScanWorker();
  const child = scanWorker;
  if (!child) return Promise.reject(new Error("The reward reader could not start."));
  const requestId = ++scanRequestId;
  scanJobs += 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Reading the reward panel timed out."));
    }, 20000);
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    pendingScanRejects.add(fail);
    const onMessage = (message: { type?: string; requestId?: number; scan?: ScanResult; message?: string; progress?: ScanProgress }) => {
      if (!workerMessageMatches(message.requestId, requestId)) return;
      if (message.type === "scan-progress" && message.progress) {
        applyScanProgress(message.progress, session);
        return;
      }
      if (message.type === "scan-result" && message.scan) {
        cleanup();
        if (!scanSessions.isCurrent(session)) {
          reject(new Error("The previous reward scan was abandoned."));
          return;
        }
        resolve(message.scan);
      } else if (message.type === "scan-error") {
        cleanup();
        reject(new Error(message.message || "The reward reader failed."));
      }
    };
    const onExit = () => {
      cleanup();
      reject(new Error("The reward reader stopped. The tray and price checkers are unaffected."));
    };
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pendingScanRejects.delete(fail);
      child.off("message", onMessage);
      child.off("exit", onExit);
      scanJobs = Math.max(0, scanJobs - 1);
      if (scanJobs === 0 && scanWorkerRestartPending) {
        scanWorkerRestartPending = false;
        restartScanWorker();
      }
    };
    child.on("message", onMessage);
    child.on("exit", onExit);
    child.send({
      type: "scan",
      requestId,
      imagePath,
      prices: priceLines,
      appRoot: app.getAppPath(),
      displayCurrency,
      pluginRoot: plugins?.pluginFolder("z-trade-expedition") ?? undefined,
      hostVersion: VERSION,
    });
  });
}

function ritualPresentInWorker(imagePath: string, session: number): Promise<boolean> {
  const cached = ritualPresentCache.get(imagePath);
  if (cached != null) return Promise.resolve(cached);
  return ritualWorkerRequest<boolean>(session, {
    type: "ritual-present",
    imagePath,
    appRoot: app.getAppPath(),
  }, (message) => (message.type === "ritual-present-result" ? Boolean(message.present) : null)).then((present) => {
    ritualPresentCache.set(imagePath, present);
    return present;
  });
}

function logbookInWorker(imagePath: string, session: number): Promise<LogbookScanResult> {
  return ritualWorkerRequest<LogbookScanResult>(session, {
    type: "scan-logbook",
    imagePath,
    appRoot: app.getAppPath(),
    rumours: settings.rumours,
    tooltip: hintsForScan(autoWatch, autoOverlay ? "auto" : "manual").tooltip,
  }, (message) => (message.type === "scan-result" && message.scan ? message.scan as LogbookScanResult : null));
}

function experimentalCaptureOn(): boolean {
  return settings.experimentalCapture === true && captureClient !== null;
}

function startExperimentalHelper(): void {
  if (process.platform !== "win32" || !settings.experimentalCapture) return;
  if (!captureClient) {
    captureClient = new CaptureClient(captureHelperPath(app.getAppPath()), {
      logPath: join(dataDir(), "exile-capture.log"),
      log: (line) => logEvent(line),
    });
  }
  captureClient.start();
}

function stopExperimentalHelper(): void {
  captureClient?.stop();
  captureClient = null;
}

async function switchToSafeCapture(step: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  if (!isCaptureFault(error)) {
    logEvent(`experimental watch missed ${step}: ${message}`);
    return;
  }
  if (captureClient?.crashed() && !captureClient.duplicationOnly) {
    logEvent(`experimental capture crashed at ${step}; restarting helper in duplication-only mode`);
    captureClient.restartDuplicationOnly("wgc-crash");
    try {
      await captureClient.attach("Path of Exile 2");
      logEvent("experimental capture continued with desktop duplication");
      return;
    } catch (retryError) {
      logEvent(`duplication-only restart failed: ${retryError instanceof Error ? retryError.message : String(retryError)}`);
    }
  }
  logEvent(`experimental capture failed at ${step}: ${message}`);
  settings = { ...settings, experimentalCapture: false };
  saveSettingsFile();
  stopExperimentalHelper();
  lastNotice = `Experimental version hit an error (${shortCaptureReason(message)}). Switched to the safe version.`;
  if (Notification.isSupported()) {
    new Notification({ title: APP_NAME, body: lastNotice }).show();
  }
  overlay?.showStatus(lastNotice, 3);
  broadcast();
}

interface WatchInfo {
  method: string;
  width: number;
  height: number;
  x: number;
  y: number;
  dpiScale: number;
  captureMs: number;
  gapMs: number;
}

interface CheapCheck {
  target: WatchTarget | null;
  kind: "expedition" | "altars" | "logbook" | "none";
  cues: string;
  rect: { x: number; y: number; width: number; height: number } | null;
  tooltip: { x: number; y: number; width: number; height: number } | null;
  tooltipSignature: { samples: number[] } | null;
}

function transientOrSkip(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return isTransientCaptureError(message) || message === "blank-skip";
}

async function noteExperimentalBlank(image: Raster): Promise<"ok" | "skip"> {
  const blank = frameIsInvalid(image) || frameIsBlank(image);
  const noted = noteBlankFrame(blankWatch, blank, Date.now());
  blankWatch = noted.state;
  if (noted.fail) throw captureFault("The capture helper returned a blank frame for several seconds.");
  if (noted.skip) return "skip";
  return "ok";
}

async function experimentalInfo(title: string): Promise<WatchInfo> {
  if (!captureClient) throw captureFault("The capture helper is not running.");
  const info = await captureClient.attach(title);
  return info;
}

async function safeProbe(title: string): Promise<WatchInfo & { path: string }> {
  if (!windowsHost) throw new Error("The Windows helper is not running.");
  const path = join(tmpdir(), `exile-tray-probe-${process.pid}.png`);
  const started = Date.now();
  const probe = await windowsHost.probe(title, path, 640);
  return {
    method: "printwindow-probe",
    width: probe.width,
    height: probe.height,
    x: probe.x,
    y: probe.y,
    dpiScale: probe.dpiScale ?? 1,
    captureMs: Date.now() - started,
    gapMs: 0,
    path,
  };
}

async function cheapSafeCheck(title: string, runeshapeAuto: boolean, altarsAuto: boolean, logbookAuto: boolean): Promise<{ info: WatchInfo; check: CheapCheck }> {
  const info = await safeProbe(title);
  calibration = calibrationForSize(calibration, info.width, info.height, info.dpiScale);
  const watched = await watchInWorker(info.path, "cheap", undefined, {
    windowWidth: info.width,
    windowHeight: info.height,
    runeshapeAuto,
    altarsAuto,
    logbookAuto,
    expedition: calibration.expedition,
    altars: calibration.altars,
  });
  if (settings.debugShot) {
    try {
      lastProbeFrame = await readFile(info.path);
      lastProbeSize = { width: watched.width, height: watched.height };
    } catch {
      lastProbeFrame = null;
    }
  }
  removeCaptureFile(info.path);
  return {
    info,
    check: {
      target: (watched.target ?? null) as CheapCheck["target"],
      kind: watched.decision.kind === "expedition" || watched.decision.kind === "altars" || watched.decision.kind === "logbook" ? watched.decision.kind : "none",
      cues: watched.cues ?? watched.decision.reason,
      rect: watched.region,
      tooltip: watched.tooltip ?? null,
      tooltipSignature: watched.tooltipSamples?.length ? { samples: watched.tooltipSamples } : null,
    },
  };
}

async function cheapExperimentalCheck(title: string, runeshapeAuto: boolean, altarsAuto: boolean, logbookAuto: boolean): Promise<{ info: WatchInfo; check: CheapCheck } | null> {
  const info = await experimentalInfo(title);
  calibration = calibrationForSize(calibration, info.width, info.height, info.dpiScale);
  if (!captureClient) throw new Error("The capture helper is not running.");
  // Idle checks read the same rectangles 0.5.4 used. A full FRAME stays off this path.
  const top = await captureClient.rect(0, 0, info.width, Math.max(32, Math.round(info.height * 0.12)));
  if (await noteExperimentalBlank(top.image) === "skip") return null;
  const map = worldMapCues(probeFromParts(info.width, info.height, [{ image: top.image, x: 0, y: 0 }]));
  if (map.open && logbookAuto) {
    const cheap = await experimentalTooltipRead();
    return { info, check: { target: "map", kind: "logbook", cues: map.cues.join(","), rect: lastMapRect, tooltip: cheap.tooltip, tooltipSignature: cheap.signature } };
  }
  if (map.open) return { info, check: { target: null, kind: "none", cues: map.cues.join(","), rect: null, tooltip: null, tooltipSignature: null } };

  if (runeshapeAuto) {
    const rect = calibration.expedition?.rect ?? {
      x: 0,
      y: 0,
      width: Math.round(info.width * (info.width / Math.max(1, info.height) >= 2.15 ? 0.48 : 0.42)),
      height: info.height,
    };
    const region = await captureClient.rect(rect.x, rect.y, rect.width, rect.height);
    if (await noteExperimentalBlank(region.image) === "skip") return null;
    if (runeshapePresent(probeFromParts(info.width, info.height, [{ image: region.image, x: region.rectX, y: region.rectY }]))) {
      return { info, check: { target: "expedition", kind: "expedition", cues: "runes", rect: calibration.expedition?.rect ?? rect, tooltip: null, tooltipSignature: null } };
    }
  }
  if (altarsAuto) {
    const rect = calibration.altars?.rect ?? {
      x: 0,
      y: 0,
      width: Math.round(info.width * 0.92),
      height: Math.round(info.height * 0.82),
    };
    const region = await captureClient.rect(rect.x, rect.y, rect.width, rect.height);
    if (await noteExperimentalBlank(region.image) === "skip") return null;
    const favours = favoursCues(probeFromParts(info.width, info.height, [{ image: region.image, x: region.rectX, y: region.rectY }]));
    if (favours.open) return { info, check: { target: "altars", kind: "altars", cues: favours.cues.join(","), rect, tooltip: null, tooltipSignature: null } };
  }
  return { info, check: { target: null, kind: "none", cues: map.cues.join(",") || "none", rect: null, tooltip: null, tooltipSignature: null } };
}

/** Experimental keep reads the remembered tooltip rectangle. It does not take a full frame. */
async function experimentalTooltipRead(): Promise<{ tooltip: CheapCheck["tooltip"]; signature: CheapCheck["tooltipSignature"] }> {
  if (!lastMapRect || !captureClient) return { tooltip: null, signature: null };
  try {
    const region = await captureClient.rect(lastMapRect.x, lastMapRect.y, lastMapRect.width, lastMapRect.height);
    if (await noteExperimentalBlank(region.image) === "skip") return { tooltip: lastMapRect, signature: tooltipMemory.signature };
    const path = join(tmpdir(), `exile-tray-tooltip-${process.pid}.png`);
    await writeFile(path, encodePng(region.image));
    const watched = await watchInWorker(path, "region", "logbook");
    removeCaptureFile(path);
    if (!watched.matches) return { tooltip: null, signature: null };
    return { tooltip: lastMapRect, signature: watched.samples.samples.length ? watched.samples : null };
  } catch {
    return { tooltip: lastMapRect, signature: tooltipMemory.signature };
  }
}

async function keepShowingTarget(title: string, check: CheapCheck, info: WatchInfo, started: number): Promise<boolean> {
  lastGameWindow = { x: info.x, y: info.y, width: info.width, height: info.height };
  overlay?.setGameWindow(lastGameWindow);
  if (watchState.lastKind === "altars" || watchState.lastKind === "logbook") {
    autoWatch = {
      ...autoWatch,
      showing: watchState.lastKind,
      tooltip: tooltipMemory,
    };
    const decided = decideAutoAction(autoWatch, {
      tooltip: check.tooltip,
      signature: check.tooltipSignature,
      mapOpen: check.target === "map" || check.kind === "logbook",
      altarsOpen: check.target === "altars",
    }, Date.now());
    autoWatch = decided.state;
    const action = decided.action;
    if (watchState.lastKind === "altars" && action === "keep") {
      watchState = { ...watchState, misses: autoWatch.altarsMisses };
      noteDebugCheck("region-pass", "altars", lastChangeDistance, "keep", {
        captureMethod: info.method,
        captureMs: info.captureMs,
        gapMs: info.gapMs,
        cues: check.cues,
        firstCheck: check.kind,
        scanMs: Date.now() - started,
      });
      return true;
    }
    if (watchState.lastKind === "altars" && action === "hide") {
      hideAutoOverlay("altars closed");
      return true;
    }
    if (watchState.lastKind === "altars") return false;
    const tooltip = check.tooltip;
    if (action === "keep" || action === "ignore") {
      if (action === "ignore") overlay?.clearTarget();
      noteDebugCheck("region-pass", "logbook", lastChangeDistance, action === "ignore" ? "failed tooltip unchanged" : "keep", {
        captureMethod: info.method,
        captureMs: info.captureMs,
        gapMs: info.gapMs,
        cues: check.cues,
        firstCheck: check.kind,
        scanMs: Date.now() - started,
      });
      return true;
    }
    if (action === "hide") {
      hideAutoOverlay("tooltip closed");
      return true;
    }
    if (action === "scan" && tooltip) {
      tooltipMemory = { rect: tooltip, failed: false, signature: check.tooltipSignature };
    }
    return false;
  }
  if (!check.target) return false;
  const samples = await readKeepSamples(title, check, info);
  if (!samples) return true;
  lastChangeDistance = signatureDistance(lastRegionSamples, samples);
  if (overlay?.visible() && signaturesClose(lastRegionSamples, samples)) {
    lastRegionSamples = samples;
    noteDebugCheck("region-pass", check.kind, lastChangeDistance, "keep", {
      captureMethod: info.method,
      captureMs: info.captureMs,
      gapMs: info.gapMs,
      cues: check.cues,
      firstCheck: check.kind,
      scanMs: Date.now() - started,
    });
    return true;
  }
  return false;
}

function hideAutoOverlay(reason: string): void {
  watchState = { misses: 0, lastHash: null, lastKind: "none", showing: false };
  autoWatch = hideAutoWatch(autoWatch, reason);
  tooltipMemory = emptyTooltipMemory();
  lastMapRect = null;
  overlay?.hide();
  overlay?.clearTarget();
  stopEscapePoll();
  clearRememberedDraw();
  noteDebugCheck("pixel-miss", "none", null, "hide", { hideReason: reason });
}

async function altarsCropFromFull(title: string, path: string, rect: { x: number; y: number; width: number; height: number }): Promise<boolean> {
  const fullPath = join(tmpdir(), `exile-tray-altars-full-${process.pid}.png`);
  try {
    const full = await captureFullPng(title, fullPath);
    if (settings.debugShot) {
      lastRejectedFull = { frame: await readFile(fullPath), width: full.width, height: full.height };
    }
    await watchInWorker(fullPath, "crop", undefined, { rect, outPath: path });
    const grid = calibration.altars?.grid ? gridInRegion(calibration.altars.grid, rect) : null;
    if (!grid) return false;
    const watched = await watchInWorker(path, "grid", "altars", { grid });
    return watched.matches;
  } finally {
    removeCaptureFile(fullPath);
  }
}

async function readKeepSamples(title: string, check: CheapCheck, info: WatchInfo): Promise<FrameSignature | null> {
  const rect = check.rect ?? (check.target === "map" ? lastMapRect : null);
  if (!rect) return null;
  if (experimentalCaptureOn() && captureClient) {
    const region = await captureClient.rect(rect.x, rect.y, rect.width, rect.height);
    if (await noteExperimentalBlank(region.image) === "skip") return null;
    return sampleFrame(region.image);
  }
  if (!windowsHost) return null;
  const path = join(tmpdir(), `exile-tray-region-${process.pid}.png`);
  await windowsHost.region(title, path, rect);
  const watched = await watchInWorker(path, "region", check.kind);
  removeCaptureFile(path);
  void info;
  return watched.samples;
}

async function watchGameScreen(): Promise<void> {
  if (watchBusy || scanLive || process.platform !== "win32" || !windowsHost) return;
  if (debugRecorder.expired()) void stopDebugRecording();
  lagMonitor.setActivity("watch");
  const title = adapter?.snapshot().foregroundTitle ?? "";
  const gameFocused = title === "Path of Exile 2";
  if (gameFocused !== lastGameFocused) {
    logEvent(gameFocused ? "focus game gained" : "focus game lost");
    lastGameFocused = gameFocused;
  }
  lastFocusTitle = gameFocused ? "Path of Exile 2" : "";
  overlay?.noteGameFocus(gameFocused);
  if (title !== "Path of Exile 2") {
    if (watchState.showing) {
      if (watchState.lastKind === "altars" || watchState.lastKind === "logbook") {
        hideAutoOverlay("game lost focus");
      } else {
        watchState = nextWatchState(watchState, { kind: "none", atlas: false, elapsedMs: 0, reason: "Game is not focused" }, "");
        if (!watchState.showing) {
          overlay?.hide();
          stopEscapePoll();
          clearRememberedDraw();
          noteDebugCheck("game-unfocused", "none", null, "hide", { hideReason: "game lost focus", focus: "other" });
        }
      }
    }
    lagMonitor.setActivity("idle");
    return;
  }
  const runeshapeAuto = settings.runeshapeAutomatic && pluginOn("z-trade-expedition");
  const logbookAuto = settings.logbookAutomatic && pluginOn("z-trade-expedition");
  const altarsAuto = settings.altarsAutomatic && pluginOn("z-trade-altars");
  if (!runeshapeAuto && !logbookAuto && !altarsAuto) {
    lagMonitor.setActivity("idle");
    return;
  }
  watchBusy = true;
  const started = Date.now();
  try {
    const firstPass = await cheapWatchCheck(title, runeshapeAuto, altarsAuto, logbookAuto);
    if (!firstPass) return;
    const { info, check: first } = firstPass;
    lastGameWindow = { x: info.x, y: info.y, width: info.width, height: info.height };
    overlay?.setGameWindow(lastGameWindow);
    if (watchState.showing && first.kind === watchState.lastKind) {
      const kept = await keepShowingTarget(title, first, info, started);
      if (kept) return;
    }
    const noted = noteCheapCheck(confirmState, first.target, Date.now());
    confirmState = noted.state;
    if (noted.action === "idle") {
      if (watchState.showing && !first.target) {
        if (watchState.lastKind === "altars") {
          const misses = watchState.misses + 1;
          if (misses < 2) {
            watchState = { ...watchState, misses };
            autoWatch = { ...autoWatch, altarsMisses: misses };
            noteDebugCheck("pixel-miss", "altars", null, "keep", { hideReason: "altars miss", cues: first.cues });
            return;
          }
          hideAutoOverlay("panel closed");
          return;
        }
        if (watchState.lastKind === "logbook") {
          hideAutoOverlay("panel closed");
          return;
        }
        watchState = nextWatchState(watchState, { kind: "none", atlas: false, elapsedMs: 0, reason: "panel closed" }, "");
        if (!watchState.showing) {
          overlay?.hide();
          overlay?.clearTarget();
          stopEscapePoll();
          clearRememberedDraw();
          noteDebugCheck("pixel-miss", "none", null, "hide", {
            captureMethod: info.method,
            captureMs: info.captureMs,
            gapMs: info.gapMs,
            cues: first.cues,
            firstCheck: "miss",
            hideReason: "panel closed",
            scanMs: Date.now() - started,
          });
          return;
        }
      }
      noteDebugCheck(first.target ? "pixel-pass" : "pixel-miss", first.kind, null, "idle", {
        captureMethod: info.method,
        captureMs: info.captureMs,
        gapMs: info.gapMs,
        cues: first.cues,
        firstCheck: first.kind,
        scanMs: Date.now() - started,
      });
      return;
    }
    if (noted.action === "confirm") {
      await delay(CONFIRM_WAIT_MS);
      const secondPass = await cheapWatchCheck(title, runeshapeAuto, altarsAuto, logbookAuto);
      if (!secondPass) return;
      const confirmed = noteCheapCheck(confirmState, secondPass.check.target, Date.now());
      confirmState = confirmed.state;
      if (confirmed.action !== "scan" || secondPass.check.target !== first.target) {
        confirmState = { ...confirmState, pending: null };
        noteDebugCheck("pixel-pass", first.kind, null, "unconfirmed", {
          captureMethod: secondPass.info.method,
          captureMs: secondPass.info.captureMs,
          gapMs: secondPass.info.gapMs,
          cues: secondPass.check.cues,
          firstCheck: first.kind,
          secondCheck: secondPass.check.kind,
          scanMs: Date.now() - started,
        });
        return;
      }
      if (secondPass.check.target === "altars" && Date.now() < autoWatch.backoffUntil) {
        noteDebugCheck("pixel-pass", "altars", null, "idle", { hideReason: "backoff" });
        return;
      }
      await runConfirmedTarget(secondPass.check, secondPass.info, started, title);
      return;
    }
    await runConfirmedTarget(first, info, started, title);
  } catch (error) {
    if (transientOrSkip(error)) return;
    const message = error instanceof Error ? error.message : String(error);
    if (experimentalCaptureOn() && isCaptureFault(error)) {
      await switchToSafeCapture(captureClient?.lastStep || "watch", error);
      return;
    }
    logEvent(`watch missed ${message}`);
  } finally {
    removeCaptureFile(join(tmpdir(), `exile-tray-probe-${process.pid}.png`));
    removeCaptureFile(join(tmpdir(), `exile-tray-region-${process.pid}.png`));
    watchBusy = false;
    lagMonitor.setActivity("idle");
  }
}

async function cheapWatchCheck(title: string, runeshapeAuto: boolean, altarsAuto: boolean, logbookAuto: boolean): Promise<{ info: WatchInfo; check: CheapCheck } | null> {
  if (experimentalCaptureOn()) {
    try {
      return await cheapExperimentalCheck(title, runeshapeAuto, altarsAuto, logbookAuto);
    } catch (error) {
      if (transientOrSkip(error)) return null;
      const message = error instanceof Error ? error.message : String(error);
      if (isCaptureFault(error)) await switchToSafeCapture(captureClient?.lastStep || "watch", error);
    }
  }
  return cheapSafeCheck(title, runeshapeAuto, altarsAuto, logbookAuto);
}

async function captureFullPng(title: string, imagePath: string): Promise<WatchInfo> {
  if (experimentalCaptureOn() && captureClient) {
    try {
      const info = await captureClient.attach(title);
      const frame = await captureClient.frame();
      if (await noteExperimentalBlank(frame.image) !== "skip") {
        await writeFile(imagePath, encodePng(frame.image));
        return { ...info, width: frame.image.width, height: frame.image.height };
      }
    } catch (error) {
      if (transientOrSkip(error)) throw error;
      await switchToSafeCapture(captureClient?.lastStep || "full", error);
    }
  }
  if (!windowsHost) throw new Error("The Windows helper is not running.");
  const captured = await windowsHost.capture(title, imagePath);
  return {
    method: "printwindow",
    width: captured.width,
    height: captured.height,
    x: captured.x,
    y: captured.y,
    dpiScale: captured.dpiScale ?? 1,
    captureMs: 0,
    gapMs: 0,
  };
}

async function runConfirmedTarget(check: CheapCheck, info: WatchInfo, started: number, title: string): Promise<void> {
  if (!check.target) return;
  const scanStarted = Date.now();
  let origin = { x: 0, y: 0 };
  let kind: "expedition" | "altars" | "logbook" = check.kind === "none" ? "logbook" : check.kind;
  const path = scanCapturePath(scanSessions.id() + 1);
  let width = info.width;
  let height = info.height;
  let method = info.method;
  lastGameWindow = { x: info.x, y: info.y, width: info.width, height: info.height };
  overlay?.setGameWindow(lastGameWindow);
  if (check.target === "map") {
    const fullPath = join(tmpdir(), `exile-tray-full-${process.pid}.png`);
    const full = await captureFullPng(title, fullPath);
    method = full.method;
    const tooltip = await watchInWorker(fullPath, "tooltip");
    if (!tooltip.region) {
      if (settings.debugShot) lastRejectedFull = { frame: await readFile(fullPath), width: full.width, height: full.height };
      removeCaptureFile(fullPath);
      confirmState = noteFalseTrigger(confirmState, "map", Date.now());
      noteDebugCheck("pixel-pass", "none", null, "no tooltip", {
        captureMethod: method,
        captureMs: full.captureMs,
        gapMs: full.gapMs,
        cues: check.cues,
        firstCheck: "map",
        secondCheck: "map",
        trigger: "map",
        scanMs: Date.now() - scanStarted,
      });
      return;
    }
    if (tooltipMemory.failed && sameTooltip(tooltipMemory.rect, tooltip.region)) {
      removeCaptureFile(fullPath);
      overlay?.clearTarget();
      logEvent("logbook scan skipped: unchanged tooltip already failed to read");
      return;
    }
    // Scan the full frame. A crop of the tooltip fails the size gate on the second find.
    await writeFile(path, await readFile(fullPath));
    removeCaptureFile(fullPath);
    lastMapRect = tooltip.region;
    origin = { x: 0, y: 0 };
    width = full.width;
    height = full.height;
    kind = "logbook";
  } else if ((check.target === "expedition" && !calibration.expedition) || (check.target === "altars" && !calibration.altars)) {
    const fullPath = join(tmpdir(), `exile-tray-full-${process.pid}.png`);
    const full = await captureFullPng(title, fullPath);
    method = full.method;
    const located = await watchInWorker(fullPath, "locate", check.target);
    if (!located.region) {
      if (settings.debugShot) lastRejectedFull = { frame: await readFile(fullPath), width: full.width, height: full.height };
      removeCaptureFile(fullPath);
      confirmState = noteFalseTrigger(confirmState, check.target, Date.now());
      noteDebugCheck("pixel-pass", "none", null, "false-trigger", {
        captureMethod: method,
        captureMs: full.captureMs,
        gapMs: full.gapMs,
        cues: check.cues,
        firstCheck: check.kind,
        secondCheck: check.kind,
        trigger: check.target,
        scanMs: Date.now() - scanStarted,
      });
      return;
    }
    const saved = {
      rect: located.region,
      windowWidth: full.width,
      windowHeight: full.height,
      dpiScale: full.dpiScale,
      ...(check.target === "altars" && located.grid ? { grid: located.grid } : {}),
    };
    if (check.target === "expedition") calibration.expedition = saved;
    else if (located.grid) calibration.altars = saved;
    else {
      removeCaptureFile(fullPath);
      confirmState = noteFalseTrigger(confirmState, "altars", Date.now());
      noteDebugCheck("pixel-pass", "none", null, "false-trigger", { hideReason: "no favours grid" });
      return;
    }
    saveCalibration();
    const cropped = await watchInWorker(fullPath, "crop", undefined, { rect: located.region, outPath: path });
    removeCaptureFile(fullPath);
    origin = { x: located.region.x, y: located.region.y };
    width = cropped.width;
    height = cropped.height;
    lastRegionSamples = cropped.samples;
  } else if (check.rect && experimentalCaptureOn() && captureClient) {
    const region = await captureClient.rect(check.rect.x, check.rect.y, check.rect.width, check.rect.height);
    if (await noteExperimentalBlank(region.image) === "skip") throw new Error("blank-skip");
    await writeFile(path, encodePng(region.image));
    origin = { x: region.rectX, y: region.rectY };
    width = region.image.width;
    height = region.image.height;
    method = region.method;
    lastRegionSamples = sampleFrame(region.image);
    if (check.target === "altars") {
      const grid = calibration.altars?.grid ? gridInRegion(calibration.altars.grid, check.rect) : null;
      const ok = grid ? (await watchInWorker(path, "grid", "altars", { grid })).matches : false;
      if (!ok) {
        await rejectAltarsRegion("region failure");
        return;
      }
    }
  } else if (check.target === "altars" && check.rect && windowsHost) {
    // Safe Altars reads the full window capture and crops the saved region.
    const ok = await altarsCropFromFull(title, path, check.rect);
    if (!ok) {
      await rejectAltarsRegion("region failure");
      return;
    }
    origin = { x: check.rect.x, y: check.rect.y };
    width = check.rect.width;
    height = check.rect.height;
    method = "printwindow";
  } else if (check.rect && windowsHost) {
    const captured = await windowsHost.region(title, path, check.rect);
    origin = { x: check.rect.x, y: check.rect.y };
    width = check.rect.width;
    height = check.rect.height;
    method = "printwindow-region";
    const watched = await watchInWorker(path, "region", check.kind);
    lastRegionSamples = watched.samples;
    void captured;
  } else {
    return;
  }
  const png = await readFile(path);
  lastScanPicture = png;
  const screen = {
    x: info.x + origin.x,
    y: info.y + origin.y,
    width,
    height,
    path,
    title: "Path of Exile 2",
    dpiScale: info.dpiScale,
  };
  pendingAutoCapture = { kind, path, capture: screen };
  if (settings.debugShot) pendingShotFrame = png;
  watchState = { misses: 0, lastHash: null, lastKind: kind, showing: true };
  const scanGrid = kind === "altars" && calibration.altars?.grid && check.rect
    ? gridInRegion(calibration.altars.grid, origin)
    : kind === "altars" && calibration.altars?.grid
      ? gridInRegion(calibration.altars.grid, origin)
      : null;
  autoWatch = beginAutoCapture(autoWatch, {
    tooltip: kind === "logbook" ? lastMapRect : null,
    grid: scanGrid,
  });
  if (kind === "logbook" && lastMapRect) tooltipMemory = { rect: lastMapRect, failed: false, signature: check.tooltipSignature };
  if (kind !== "logbook") showTargetHint(kind);
  else if (!tooltipMemory.failed) showTargetHint(kind);
  if (kind === "altars") {
    autoWatch = { ...autoWatch, showing: "altars", openedAt: Date.now() };
    startEscapePoll();
  }
  noteDebugCheck("pixel-pass", kind, lastChangeDistance, "scan", {
    captureMethod: method,
    captureMs: info.captureMs,
    gapMs: info.gapMs,
    cues: check.cues,
    firstCheck: check.kind,
    secondCheck: check.kind,
    trigger: check.target,
    scanMs: Date.now() - scanStarted,
  });
  if (debugRecorder.active) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    debugRecorder.notePicture(`${stamp}-scan.png`, png);
  }
  autoScanFound = false;
  await handleHotkey("auto");
  autoWatch = endAutoCapture(autoWatch);
  pendingAutoCapture = null;
  if (kind === "altars" && !autoScanFound) {
    await recoverFailedAltars(title, check, info, started);
  } else if (kind === "logbook" && !autoScanFound) {
    tooltipMemory = { rect: lastMapRect, failed: true, signature: check.tooltipSignature };
    autoWatch = noteAutoScanResult(autoWatch, "logbook", false, Date.now(), lastMapRect, check.tooltipSignature);
  } else if (autoScanFound) {
    autoWatch = noteAutoScanResult(autoWatch, kind, true, Date.now(), lastMapRect, check.tooltipSignature);
  }
  lastDebugReport = [`watchMs: ${Date.now() - started}`, `route: ${kind}`, `capture: ${method}`];
}

async function rejectAltarsRegion(reason: string): Promise<void> {
  confirmState = noteFalseTrigger(confirmState, "altars", Date.now());
  autoWatch = { ...hideAutoWatch(autoWatch, reason), backoffUntil: Date.now() + 1500 };
  hideAutoOverlay(reason);
  noteDebugCheck("pixel-pass", "altars", null, "region failure", { hideReason: reason });
}

async function recoverFailedAltars(title: string, check: CheapCheck, info: WatchInfo, started: number): Promise<void> {
  logEvent("altars scan failed; retrying once");
  autoScanFound = false;
  const rect = calibration.altars?.rect ?? check.rect;
  if (rect) {
    const path = scanCapturePath(scanSessions.id() + 1);
    const ok = experimentalCaptureOn() && captureClient
      ? await experimentalAltarsCrop(path, rect)
      : await altarsCropFromFull(title, path, rect);
    if (ok) {
      const png = await readFile(path);
      pendingAutoCapture = {
        kind: "altars",
        path,
        capture: {
          x: info.x + rect.x,
          y: info.y + rect.y,
          width: rect.width,
          height: rect.height,
          path,
          title,
          dpiScale: info.dpiScale,
        },
      };
      autoWatch = beginAutoCapture(autoWatch, {
        tooltip: null,
        grid: calibration.altars?.grid ? gridInRegion(calibration.altars.grid, rect) : null,
      });
      if (settings.debugShot) pendingShotFrame = png;
      await handleHotkey("auto");
      autoWatch = endAutoCapture(autoWatch);
      pendingAutoCapture = null;
    }
  }
  if (autoScanFound) {
    autoWatch = noteAutoScanResult(autoWatch, "altars", true, Date.now(), null, null);
    watchState = { misses: 0, lastHash: null, lastKind: "altars", showing: true };
    return;
  }
  autoWatch = noteAutoScanResult(autoWatch, "altars", false, Date.now(), null, null);
  confirmState = noteFalseTrigger(confirmState, "altars", Date.now());
  hideAutoOverlay("altars scan failed");
  noteDebugCheck("pixel-pass", "altars", null, "region failure", { hideReason: "altars scan failed", scanMs: Date.now() - started });
}

async function experimentalAltarsCrop(path: string, rect: { x: number; y: number; width: number; height: number }): Promise<boolean> {
  if (!captureClient) return false;
  const region = await captureClient.rect(rect.x, rect.y, rect.width, rect.height);
  await writeFile(path, encodePng(region.image));
  const grid = calibration.altars?.grid ? gridInRegion(calibration.altars.grid, rect) : null;
  if (!grid) return false;
  return (await watchInWorker(path, "grid", "altars", { grid })).matches;
}

function saveCalibration(): void {
  const saved = {
    version: 3,
    expedition: calibration.expedition,
    altars: calibration.altars,
  };
  void writeFile(regionLockPath(), JSON.stringify(saved), "utf8").catch(() => undefined);
}

function currentRegionLock(): RegionLock | null {
  if (watchState.showing && watchState.lastKind !== "none") return regionLocks[watchState.lastKind] ?? regionLock;
  return regionLock;
}

function forgetLock(kind: LockKind): void {
  delete regionLocks[kind];
  if (regionLock?.kind === kind) regionLock = null;
  if (kind !== "logbook") saveRegionLock();
}

function showTargetHint(kind: string): void {
  const name = targetName(kind);
  if (!name || !overlay) return;
  overlay.showTarget(activeCapture, name);
}

function noteDebugCheck(pixel: string, route: string, changeDistance: number | null, decision: string, extra: {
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
} = {}): void {
  if (!debugRecorder.active) return;
  const stalls = lagMonitor.recent(3).map((stall) => `${stall.at} ${stall.durationMs}ms:${stall.activity}`).join(",");
  debugRecorder.noteCheck({
    at: new Date().toISOString(),
    pixel,
    route,
    changeDistance: changeDistance != null && Number.isFinite(changeDistance) ? changeDistance : null,
    decision,
    stalls,
    ...extra,
    focus: extra.focus ?? (adapter?.snapshot().foregroundTitle || "none"),
  });
  rememberStateDecision(decision, extra.hideReason ?? extra.cues ?? decision, route);
}

function rememberStateDecision(decision: string, reason: string, route: string): void {
  if (!settings.debugShot) return;
  const rejected = /false-trigger|no tooltip|unconfirmed|region failure|hide/.test(`${decision} ${reason}`);
  const full = rejected && lastRejectedFull ? lastRejectedFull : null;
  const frame = full?.frame ?? lastProbeFrame;
  if (!frame) return;
  stateShots.rememberCheck({
    at: new Date().toISOString(),
    frame,
    route,
    decision,
    reason,
    imageWidth: full?.width ?? lastProbeSize.width,
    imageHeight: full?.height ?? lastProbeSize.height,
  });
  if (!rejected) lastRejectedFull = null;
}

async function rememberDebugPicture(path: string, reason: string): Promise<void> {
  if (!debugRecorder.active) return;
  try {
    const bytes = lastScanPicture && reason === "redraw" ? lastScanPicture : await readFile(path);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    debugRecorder.notePicture(`${stamp}-${reason}.png`, bytes);
  } catch {
    // A missing picture must not stop the recorder.
  }
}

function regionLockPath(): string {
  return join(dataDir(), "region-lock.json");
}

function saveRegionLock(): void {
  // The saved file holds the 0.5.4 scan areas. An older panel lock must not replace them.
  saveCalibration();
}

function loadRegionLock(): void {
  try {
    const parsed = JSON.parse(readFileSync(regionLockPath(), "utf8")) as {
      version?: number;
      expedition?: SavedArea | null;
      altars?: SavedArea | null;
    };
    const migrated = migrateCalibration(parsed);
    calibration = migrated.state;
    if (migrated.droppedAltars) {
      saveCalibration();
      logEvent("dropped an Altars calibration that had no Favours grid");
    }
    regionLock = null;
  } catch {
    regionLock = null;
  }
}

function recalibrateRegions(): void {
  // Recalibrate only forgets the saved areas. The next checks search again
  // until each real window is found once. No screenshot is taken here.
  calibration = clearCalibration();
  regionLock = null;
  delete regionLocks.expedition;
  delete regionLocks.altars;
  delete regionLocks.logbook;
  confirmState = emptyConfirm();
  clearRememberedDraw();
  lastWatchSamples = null;
  lastRegionSamples = null;
  saveCalibration();
  logEvent("recalibrated saved screen regions");
}

interface WatchReply {
  decision: RouteDecision;
  hash: string;
  samples: FrameSignature;
  region: { x: number; y: number; width: number; height: number } | null;
  width: number;
  height: number;
  elapsedMs: number;
  matches: boolean;
  target?: string | null;
  cues?: string;
  grid?: FavoursGrid | null;
  tooltip?: { x: number; y: number; width: number; height: number } | null;
  tooltipSamples?: number[];
}

function startWatchWorker(): void {
  if (watchWorker) return;
  watchWorker = fork(join(__dirname, "watchWorker.js"), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", EXILE_APP_ROOT: app.getAppPath() },
  });
  watchWorker.on("exit", () => {
    watchWorker = null;
  });
}

function watchInWorker(imagePath: string, type: "watch" | "region" | "locate" | "cheap" | "tooltip" | "crop" | "grid", kind?: string, extra?: Record<string, unknown>): Promise<WatchReply> {
  startWatchWorker();
  const child = watchWorker;
  if (!child) return Promise.reject(new Error("The screen worker is not running."));
  const requestId = ++watchRequestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off("message", onMessage);
      reject(new Error("The screen check timed out."));
    }, type === "locate" ? 15000 : 4000);
    const onMessage = (message: { type?: string; requestId?: number; decision?: RouteDecision; hash?: string; samples?: number[]; region?: WatchReply["region"]; grid?: FavoursGrid | null; width?: number; height?: number; elapsedMs?: number; matches?: boolean; target?: string | null; cues?: string; tooltip?: WatchReply["tooltip"]; tooltipSamples?: number[]; message?: string }) => {
      if (message.requestId !== requestId) return;
      child.off("message", onMessage);
      clearTimeout(timer);
      if (message.type === "watch-error") {
        reject(new Error(message.message || "The screen check failed."));
        return;
      }
      resolve({
        decision: message.decision ?? { kind: "none", atlas: false, elapsedMs: 0, reason: "No decision" },
        hash: message.hash ?? "",
        samples: { samples: message.samples ?? decodeSignature(message.hash)?.samples ?? [] },
        region: message.region ?? null,
        width: message.width ?? 1,
        height: message.height ?? 1,
        elapsedMs: message.elapsedMs ?? 0,
        matches: message.matches !== false,
        target: message.target,
        cues: message.cues,
        grid: message.grid ?? null,
        tooltip: message.tooltip ?? null,
        tooltipSamples: message.tooltipSamples ?? [],
      });
    };
    child.on("message", onMessage);
    child.send({ type, requestId, imagePath, kind, ...extra });
  });
}

async function handleDebugShot(): Promise<void> {
  if (!settings.debugShot || stateShotSaving) return;
  stateShotSaving = true;
  const folder = join(dataDir(), "debugging");
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  try {
    let shots = stateShots.snapshot();
    const latest = stateShots.latestCheck();
    if (latest && !shots.some((shot) => shot.frame.equals(latest.frame))) {
      shots = [...shots, {
        at: latest.at,
        frame: latest.frame,
        route: latest.route,
        reason: latest.reason,
        changeDistance: lastChangeDistance,
        rows: [],
        recommendation: null,
        decision: latest.decision,
        overlayVisible: Boolean(overlay?.visible()),
        timings: {},
        stalls: lagMonitor.recent(),
        badges: [],
        imageWidth: latest.imageWidth,
        imageHeight: latest.imageHeight,
      }];
    }
    let fallback = false;
    if (!shots.length) {
      fallback = true;
      const title = adapter?.snapshot().foregroundTitle ?? "";
      if (title !== "Path of Exile 2") {
        throw new Error("The state-shot buffer is empty and the game is not focused.");
      }
      const shotPath = join(tmpdir(), `exile-tray-state-${process.pid}.png`);
      const shot = await captureFullPng(title, shotPath);
      const frame = await readFile(shotPath);
      removeCaptureFile(shotPath);
      const capture = { width: shot.width, height: shot.height };
      shots = [{
        at: new Date().toISOString(),
        frame,
        route: "none",
        reason: "buffer empty",
        changeDistance: null,
        rows: [],
        recommendation: null,
        decision: "fallback capture",
        overlayVisible: Boolean(overlay?.visible()),
        timings: {},
        stalls: lagMonitor.recent(),
        badges: [],
        imageWidth: capture.width,
        imageHeight: capture.height,
      }];
    }
    for (let index = 0; index < shots.length; index++) {
      const shot = shots[index];
      const base = join(folder, `state-${stamp}-${index + 1}`);
      await writeFile(`${base}.png`, shot.frame);
      await writeFile(`${base}.txt`, formatTriggeredScan(shot, index, VERSION, fallback && shots.length === 1), "utf8");
      const overlayPng = await overlayShotInWorker(`${base}.png`, shot.badges);
      await writeFile(`${base}-overlay.png`, overlayPng);
    }
    lastNotice = fallback
      ? `State-shot buffer was empty. Saved a fresh capture to ${folder}`
      : `Saved ${shots.length} state shot${shots.length === 1 ? "" : "s"} to ${folder}`;
    logEvent(`state shot saved ${shots.length}`);
    overlay?.showNotice(lastNotice, 3);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastNotice = message;
    overlay?.showNotice(`State shot failed. ${message}`, 3);
    const report = join(folder, `state-${stamp}-error.txt`);
    try {
      await writeFile(report, formatStateShotError(VERSION, message), "utf8");
      logEvent(`state shot failed: ${message}`);
    } catch {
      logEvent(`state shot failed: ${message}`);
    }
  } finally {
    stateShotSaving = false;
    broadcast();
  }
}

function overlayShotInWorker(imagePath: string, badges: Array<{ anchor: { x: number; y: number }; priceText?: string; sizePx?: number; recommended?: boolean }>): Promise<Buffer> {
  startScanWorker();
  const child = scanWorker;
  if (!child) return Promise.reject(new Error("The reward reader could not start."));
  const requestId = ++scanRequestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The overlay picture timed out."));
    }, 8000);
    const onMessage = (message: { type?: string; requestId?: number; png?: string; message?: string }) => {
      if (!workerMessageMatches(message.requestId, requestId)) return;
      if (message.type === "overlay-shot-result" && message.png) {
        cleanup();
        resolve(Buffer.from(message.png, "base64"));
      } else if (message.type === "scan-error") {
        cleanup();
        reject(new Error(message.message || "The overlay picture failed."));
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
    };
    child.on("message", onMessage);
    child.send({ type: "overlay-shot", requestId, imagePath, badges });
  });
}

async function startDebugRecording(): Promise<void> {
  if (debugRecorder.active) return;
  const folder = join(dataDir(), "debugging", `record-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  debugRecorder.start(folder);
  if (debugRecordTimer) clearTimeout(debugRecordTimer);
  debugRecordTimer = setTimeout(() => { void stopDebugRecording(); }, 5 * 60 * 1000);
  lastNotice = "Recording debug checks for 5 minutes.";
  broadcast();
}

function noteShotResult(scan: { rows?: Array<{ name?: string; cleaned?: string; raw?: string }>; badges?: Array<{ priceText?: string; recommended?: boolean; anchor?: { x: number; y: number }; sizePx?: number }>; found?: boolean; tooltip?: { x: number; y: number; width: number; height: number } | null; timings?: { ocrMs?: number; totalMs?: number } }, decision: string): void {
  const rows = (scan.rows ?? []).map((row) => row.name || row.cleaned || row.raw || "").filter(Boolean);
  if (scan.rows?.length || scan.tooltip) {
    const raw = (scan.rows ?? []).map((row) => row.raw || "").join(" | ") || "none";
    logEvent(`ocr rows ${rows.join(" | ") || "none"} raw ${raw} tooltip ${scan.tooltip ? `${scan.tooltip.x},${scan.tooltip.y} ${scan.tooltip.width}x${scan.tooltip.height}` : "none"}`);
    noteDebugCheck("ocr", watchState.lastKind, lastChangeDistance, decision, {
      ocrRows: rows.join(" | ") || "none",
      ocrRaw: raw,
    });
  }
  if (scan.timings) {
    const previous = stateShots.snapshot().at(-1)?.timings ?? {};
    stateShots.updateLast({ timings: { ...previous, ocrMs: scan.timings.ocrMs ?? 0, scanMs: scan.timings.totalMs ?? 0 } });
  }
  const recommended = (scan.badges ?? []).find((badge) => badge.recommended);
  stateShots.updateLast({
    rows,
    recommendation: recommended?.priceText ?? null,
    decision,
    overlayVisible: Boolean(overlay?.visible()),
    badges: (scan.badges ?? []).flatMap((badge) => badge.anchor ? [{
      anchor: badge.anchor,
      priceText: badge.priceText,
      sizePx: badge.sizePx,
      recommended: badge.recommended,
    }] : []),
    stalls: lagMonitor.recent(),
  });
}

function ocrTextInWorker(imagePath: string): Promise<string> {
  startScanWorker();
  const child = scanWorker;
  if (!child) return Promise.reject(new Error("The reward reader could not start."));
  const requestId = ++scanRequestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Reading the image timed out."));
    }, 8000);
    const onMessage = (message: { type?: string; requestId?: number; text?: string; message?: string }) => {
      if (!workerMessageMatches(message.requestId, requestId)) return;
      if (message.type === "ocr-text-result") {
        cleanup();
        resolve(message.text ?? "");
      } else if (message.type === "scan-error") {
        cleanup();
        reject(new Error(message.message || "The image reader failed."));
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
    };
    child.on("message", onMessage);
    child.send({ type: "ocr-text", requestId, imagePath, appRoot: app.getAppPath() });
  });
}

async function stopDebugRecording(): Promise<void> {
  if (!debugRecorder.active) return;
  if (debugRecordTimer) {
    clearTimeout(debugRecordTimer);
    debugRecordTimer = null;
  }
  const zip = await debugRecorder.finish();
  lastNotice = zip ? `Debug recording saved to ${zip}` : "Debug recording stopped.";
  broadcast();
}

function ritualInWorker(imagePath: string, priceLines: PriceLine[], displayCurrency: string, session: number): Promise<RitualScanResult> {
  return ritualWorkerRequest<RitualScanResult>(session, {
    type: "scan-ritual",
    imagePath,
    prices: priceLines,
    appRoot: app.getAppPath(),
    displayCurrency,
    iconDir: ritualIconDir(),
    grid: hintsForScan(autoWatch, autoOverlay ? "auto" : "manual").grid,
  }, (message) => (message.type === "scan-result" && message.scan ? message.scan as RitualScanResult : null));
}

function ritualWorkerRequest<T>(
  session: number,
  payload: Record<string, unknown>,
  read: (message: { type?: string; requestId?: number; scan?: unknown; present?: boolean; message?: string }) => T | null,
): Promise<T> {
  startScanWorker();
  const child = scanWorker;
  if (!child) return Promise.reject(new Error("The reward reader could not start."));
  const requestId = ++scanRequestId;
  scanJobs += 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Reading the reward panel timed out."));
    }, 20000);
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    pendingScanRejects.add(fail);
    const onMessage = (message: { type?: string; requestId?: number; scan?: unknown; present?: boolean; message?: string }) => {
      if (!workerMessageMatches(message.requestId, requestId)) return;
      const value = read(message);
      if (value != null) {
        cleanup();
        if (!scanSessions.isCurrent(session)) {
          reject(new Error("The previous reward scan was abandoned."));
          return;
        }
        resolve(value);
      } else if (message.type === "scan-error") {
        cleanup();
        reject(new Error(message.message || "The reward reader failed."));
      }
    };
    const onExit = () => {
      cleanup();
      reject(new Error("The reward reader stopped. The tray and price checkers are unaffected."));
    };
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pendingScanRejects.delete(fail);
      child.off("message", onMessage);
      child.off("exit", onExit);
      scanJobs = Math.max(0, scanJobs - 1);
      if (scanJobs === 0 && scanWorkerRestartPending) {
        scanWorkerRestartPending = false;
        restartScanWorker();
      }
    };
    child.on("message", onMessage);
    child.on("exit", onExit);
    child.send({ ...payload, requestId });
  });
}

function startEscapePoll(): void {
  stopEscapePoll();
  if (process.platform !== "win32") return;
  const script = escapeScriptPath(app.getAppPath());
  void readDismissKeys(script).then((keys) => {
    clickDismiss = clickDismissStart(keys.left);
    autoWatch = { ...autoWatch, leftDown: keys.left || keys.leftPressed };
  }).catch(() => {
    clickDismiss = clickDismissStart(false);
  });
  escapeTimer = setInterval(() => {
    if (dismissPollBusy) return;
    dismissPollBusy = true;
    void readDismissKeys(script)
      .then((keys) => {
        if (!overlay?.visible() && !(watchState.showing && watchState.lastKind === "altars")) {
          stopEscapePoll();
          return;
        }
        if (keys.escape) {
          // Automatic badges stay up while the same panel is open. A click or Escape
          // must not hide them and immediately rescan an unchanged window.
          if (autoOverlay) return;
          overlay?.hide();
          stopEscapePoll();
          noteDebugCheck("escape", watchState.lastKind, lastChangeDistance, "hide", { hideReason: "escape" });
          return;
        }
        if (watchState.showing && watchState.lastKind === "altars") {
          const focused = (adapter?.snapshot().foregroundTitle ?? "") === "Path of Exile 2";
          const noted = noteAltarsPress(autoWatch, {
            left: keys.left,
            leftPressed: keys.leftPressed,
            x: keys.x,
            y: keys.y,
            focused,
            now: Date.now(),
          }, calibration.altars?.grid ?? null, lastGameWindow ?? { x: 0, y: 0 });
          autoWatch = noted.state;
          if (noted.reroll) void noteAltarsClick(keys.x, keys.y);
        }
        const next = noteOverlayClick(clickDismiss, keys.left);
        clickDismiss = next.state;
        if (next.hide) {
          if (autoOverlay) return;
          overlay?.hide();
          stopEscapePoll();
          noteDebugCheck("click", watchState.lastKind, lastChangeDistance, "hide", { hideReason: "click" });
        }
      })
      .catch(() => {
        // Key polling must never disturb the tray.
      })
      .finally(() => {
        dismissPollBusy = false;
      });
  }, watchState.lastKind === "altars" ? 25 : 80);
}

async function readDismissKeys(script: string): Promise<{ escape: boolean; left: boolean; leftPressed: boolean; x: number; y: number }> {
  if (windowsHost) {
    try {
      return await windowsHost.poll();
    } catch {
      // Fall back to the one-shot Escape script if the helper is unavailable.
    }
  }
  return { escape: await escapeIsDown(script), left: false, leftPressed: false, x: 0, y: 0 };
}

async function noteAltarsClick(screenX: number, screenY: number): Promise<void> {
  if (!calibration.altars?.grid || !lastGameWindow) {
    autoWatch = finishReroll(autoWatch).state;
    return;
  }
  const localX = screenX - lastGameWindow.x;
  const localY = screenY - lastGameWindow.y;
  logEvent(`altars reroll click at ${Math.round(localX)},${Math.round(localY)}`);
  overlay?.hide();
  clearRememberedDraw();
  try {
    await delay(280);
    while (watchBusy || scanLive) await delay(40);
    watchBusy = true;
    try {
      await rescanAltarsAfterReroll(false);
    } finally {
      watchBusy = false;
    }
  } finally {
    const finished = finishReroll(autoWatch);
    autoWatch = finished.state;
    if (finished.again) void noteAltarsClick(screenX, screenY);
  }
}

async function rescanAltarsAfterReroll(retried: boolean): Promise<void> {
  const title = "Path of Exile 2";
  const area = calibration.altars;
  if (!area || !windowsHost) return;
  const path = scanCapturePath(scanSessions.id() + 1);
  try {
    const ok = experimentalCaptureOn() && captureClient
      ? await experimentalAltarsCrop(path, area.rect)
      : await altarsCropFromFull(title, path, area.rect);
    if (!ok) throw new Error("Ritual Favours window not found");
    autoWatch = beginAutoCapture(autoWatch, {
      tooltip: null,
      grid: area.grid ? gridInRegion(area.grid, area.rect) : null,
    });
    const png = await readFile(path);
    lastScanPicture = png;
    const origin = lastGameWindow ?? { x: 0, y: 0, width: area.windowWidth, height: area.windowHeight };
    pendingAutoCapture = {
      kind: "altars",
      path,
      capture: {
        x: origin.x + area.rect.x,
        y: origin.y + area.rect.y,
        width: area.rect.width,
        height: area.rect.height,
        path,
        title,
        dpiScale: area.dpiScale,
      },
    };
    if (settings.debugShot) pendingShotFrame = png;
    watchState = { misses: 0, lastHash: null, lastKind: "altars", showing: true };
    autoWatch = { ...autoWatch, showing: "altars", openedAt: Date.now() };
    startEscapePoll();
    autoScanFound = false;
    await handleHotkey("auto");
    autoWatch = endAutoCapture(autoWatch);
    pendingAutoCapture = null;
    if (!autoScanFound) throw new Error("Ritual Favours scan found no prices");
    autoWatch = noteAutoScanResult(autoWatch, "altars", true, Date.now(), null, null);
  } catch (error) {
    autoWatch = endAutoCapture(autoWatch);
    const message = error instanceof Error ? error.message : String(error);
    logEvent(`altars reroll scan failed: ${message}`);
    if (!retried) {
      await delay(180);
      await rescanAltarsAfterReroll(true);
      return;
    }
    autoWatch = noteAutoScanResult(autoWatch, "altars", false, Date.now(), null, null);
    confirmState = noteFalseTrigger(confirmState, "altars", Date.now());
    hideAutoOverlay("altars reroll failed");
    logEvent("altars reroll left no prices after one retry");
  }
}

async function captureFocusedWindow(title: string, imagePath: string): Promise<{ x: number; y: number; width: number; height: number; path: string; title: string }> {
  const epoch = currentScanSession() ?? scanEpoch;
  if (!scanSessions.canDraw(epoch)) throw new Error("The previous reward scan was abandoned.");
  try {
    let capture: { x: number; y: number; width: number; height: number; path: string; title: string; dpiScale?: number } | undefined;
    if (experimentalCaptureOn() && captureClient) {
      try {
        const info = await captureClient.attach(title);
        const frame = await captureClient.frame();
        if (await noteExperimentalBlank(frame.image) === "skip") {
          throw new Error("blank-skip");
        }
        const png = encodePng(frame.image);
        await writeFile(imagePath, png);
        lastScanPicture = png;
        capture = {
          title,
          x: info.x,
          y: info.y,
          width: frame.image.width,
          height: frame.image.height,
          path: imagePath,
          dpiScale: info.dpiScale,
        };
        logEvent(`capture ${frame.method} ${frame.captureMs.toFixed(1)}ms gap ${frame.gapMs.toFixed(1)}ms`);
      } catch (error) {
        if (!transientOrSkip(error)) await switchToSafeCapture(captureClient.lastStep || "hotkey", error);
      }
    }
    if (!capture && windowsHost) {
      try {
        capture = await windowsHost.capture(title, imagePath);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/not focused|minimized|too small/i.test(message)) throw error;
      }
    }
    if (!capture) {
      capture = await captureGameWindow(captureScriptPath(app.getAppPath()), title, imagePath);
      logEvent(`capture printwindow ${capture.width}x${capture.height}`);
    } else if (!experimentalCaptureOn()) {
      logEvent(`capture printwindow ${capture.width}x${capture.height}`);
    }
    if (!scanSessions.canDraw(epoch)) throw new Error("The previous reward scan was abandoned.");
    activeCapture = capture;
    overlay?.setGameWindow({ x: capture.x, y: capture.y, width: capture.width, height: capture.height });
    if (settings.debugShot) pendingShotFrame = await readFile(capture.path);
    if (!autoOverlay) overlay?.showScanning(capture);
    startEscapePoll();
    return capture;
  } catch (error) {
    if (scanSessions.canDraw(epoch)) showScanStatus(error instanceof Error ? error.message : String(error));
    throw error;
  }
}

function stopEscapePoll(): void {
  if (escapeTimer) {
    clearInterval(escapeTimer);
    escapeTimer = null;
  }
}

function tick(): void {
  try {
    const snapshot = adapter?.snapshot() ?? { windows: [], processes: [], foregroundTitle: null };
    locator?.rememberRunning("poe1", snapshot.processes);
    locator?.rememberRunning("poe2", snapshot.processes);
    const presence = detectGames(snapshot);
    if (!presence.poe1 && !checkerRestartBusy("poe1")) heldQuit.poe1 = false;
    if (!presence.poe2 && !checkerRestartBusy("poe2")) heldQuit.poe2 = false;
    const decision = decideCheckerActions(snapshot, managedPaths(), checkerEnabled(), checkerHold());
    for (const action of decision.actions) {
      if (action.type === "start") {
        const last = lastStartAt[action.game] ?? 0;
        if (Date.now() - last > 20000) startChecker(action.game, action.exePath);
      } else if (action.type === "missing" && !missingNotified.has(action.game)) {
        missingNotified.add(action.game);
        lastNotice = `${CHECKERS[action.game].displayName} is not installed. Open Status to download the official installer.`;
        logEvent(lastNotice);
        showWindow();
      }
    }
    syncHotkey();
    broadcast();
  } catch (error) {
    lastNotice = error instanceof Error ? error.message : String(error);
  }
}

function checkerHold() {
  return {
    poe1: heldQuit.poe1 || checkerRestartBusy("poe1"),
    poe2: heldQuit.poe2 || checkerRestartBusy("poe2"),
  };
}

function checkerStopInput(game: GameId) {
  let listen: Promise<{ pids: number[]; ports: number[] }> | null = null;
  const readListen = () => {
    if (!listen) listen = readCheckerListenInfo(game, app.getAppPath());
    return listen;
  };
  const runtime: CheckerRuntime = {
    pids: async () => (await readListen()).pids,
    alive: (pid) => checkerPidAlive(pid),
    verifiedPort: async () => verifiedPortFromListen((await readListen()).ports),
    sendQuit: (port) => sendCheckerQuit(port),
    terminateTree: (pid) => terminateCheckerTree(pid),
    launch: async () => {
      const exePath = locator?.path(game, adapter?.snapshot().processes ?? []) ?? null;
      if (!exePath) throw new Error(`${CHECKERS[game].displayName} is not installed.`);
      startChecker(game, exePath);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    log: (message) => logEvent(message),
  };
  return {
    key: game,
    name: CHECKERS[game].displayName,
    configPath: join(officialConfigDir(game), "config.json"),
    backupDir: join(dataDir(), "checker-backups", game),
    runtime,
  };
}

function startChecker(game: GameId, exePath: string): void {
  lastStartAt[game] = Date.now();
  logEvent(`Starting ${CHECKERS[game].displayName} from ${exePath}`);
  try {
    const child = spawn(exePath, [], {
      detached: true,
      stdio: "ignore",
      cwd: join(exePath, ".."),
    });
    child.on("error", (error) => {
      lastNotice = `Could not start ${CHECKERS[game].displayName}. ${error.message}`;
      logEvent(lastNotice);
      broadcast();
    });
    child.unref();
    startedByUs.add(game);
    lastNotice = `Started ${CHECKERS[game].displayName}.`;
    logEvent(lastNotice);
  } catch (error) {
    lastNotice = `Could not start ${CHECKERS[game].displayName}. ${error instanceof Error ? error.message : String(error)}`;
    logEvent(lastNotice);
  }
}

async function downloadChecker(game: GameId): Promise<string> {
  const spec = CHECKERS[game];
  const response = await fetch(`https://api.github.com/repos/${spec.githubOwner}/${spec.githubRepo}/releases/latest`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": userAgent(VERSION, settings.contact),
    },
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${spec.displayName}.`);
  const release = (await response.json()) as { assets?: ReleaseAsset[] };
  const asset = pickOfficialSetup(game, release.assets ?? []);
  if (!asset) throw new Error(`No official Setup installer was found for ${spec.displayName}.`);
  const dir = join(dataDir(), "downloads");
  mkdirSync(dir, { recursive: true });
  const target = join(dir, asset.name);
  const fileResponse = await fetch(asset.browser_download_url, {
    headers: { "User-Agent": userAgent(VERSION, settings.contact) },
  });
  if (!fileResponse.ok || !fileResponse.body) {
    throw new Error(`Could not download ${asset.name}.`);
  }
  await pipeline(Readable.fromWeb(fileResponse.body as never), createWriteStream(target));
  downloads[game] = target;
  lastNotice = `Downloaded ${asset.name}. Click Run installer when you are ready.`;
  return target;
}

function applyLoginItem(): void {
  if (process.platform !== "win32") return;
  if (FLAVOR.loginItemName) {
    app.setLoginItemSettings({ openAtLogin: settings.startWithWindows, name: FLAVOR.loginItemName });
  } else {
    app.setLoginItemSettings({ openAtLogin: settings.startWithWindows });
  }
}

function makePluginHost(pluginId: string, setTray: (items: TrayMenuItem[]) => void): PluginHost {
  return {
    apiVersion: 1,
    pluginId,
    log(message) {
      lastNotice = `${pluginId}: ${message}`;
    },
    notice(message) {
      lastNotice = message;
      broadcast();
    },
    settings: {
      get: () => ({ ...settings }),
    },
    games: {
      snapshot: () => adapter?.snapshot() ?? { windows: [], processes: [], foregroundTitle: null },
      focused: () => {
        const title = adapter?.snapshot().foregroundTitle;
        if (title === "Path of Exile 2") return "poe2";
        if (title === "Path of Exile") return "poe1";
        return null;
      },
    },
    prices: {
      lines: (game) => prices?.[game]?.lines ?? [],
      updatedAt: (game) => prices?.[game]?.updatedAt ?? null,
      league: (game) => prices?.[game]?.league ?? null,
    },
    tray: {
      setItems(items) {
        setTray(items);
        rebuildTray();
      },
    },
    hotkeys: {
      onScanHotkey(handler) {
        hotkeyHandlers.push(handler);
        const list = pluginHotkeyHandlers.get(pluginId) ?? [];
        list.push(handler);
        pluginHotkeyHandlers.set(pluginId, list);
      },
    },
    capture: {
      async captureFocusedGame() {
        if (!hotkeyActive) throw new Error("A plugin may capture the game only after the hotkey is pressed.");
        if (hotkeyCaptureUsed && activeCapture) return activeCapture;
        if (hotkeyCaptureUsed) throw new Error("This hotkey press already captured the game window once.");
        const title = adapter?.snapshot().foregroundTitle ?? "";
        if (title !== "Path of Exile" && title !== "Path of Exile 2") {
          throw new Error("Focus a Path of Exile window before capturing.");
        }
        hotkeyCaptureUsed = true;
        const imagePath = scanCapturePath(currentScanSession() ?? scanSessions.id());
        return captureFocusedWindow(title, imagePath);
      },
    },
    ocr: {
      async readText(imagePath) {
        return ocrTextInWorker(imagePath);
      },
    },
    overlay: {
      showBadges(capture, badges, status) {
        if (!scanSessionIsCurrent(currentScanSession()) || scanDismissed) return;
        overlay?.showBadges(
          capture,
          capture.width,
          capture.height,
          badges.length > 0,
          status ?? null,
          badges,
          autoOverlay ? 0 : settings.overlayTimeoutSeconds,
        );
        startEscapePoll();
      },
      async showScan(capture, scan) {
        if (!scanSessionIsCurrent(currentScanSession()) || scanDismissed) return;
        const result = scan as ScanResult;
        const ritual = scan as RitualScanResult;
        const routeKind = autoOverlay ? classifyAutoResult(activeRoute ?? watchState.lastKind) : null;
        const rumourScan = routeKind === "logbook" || Boolean(result?.badges?.some((badge) => (badge as { rumour?: boolean }).rumour));
        const ritualScan = routeKind === "altars" || (Array.isArray(ritual?.items) && !result?.rows);
        const priced = result?.rows && result?.badges && !rumourScan
          ? applyRecommendation(result, prices?.poe2?.lines ?? [], recommendSettingsFrom(settings))
          : result;
        const drawn = ritualScan
          ? ritualDrawn(ritual.items ?? [])
          : rumourScan
            ? logbookDrawn((result as unknown as LogbookScanResult).rows ?? [])
            : expeditionDrawn(priced.rows ?? [], priced.badges ?? []);
        if (ritualScan) {
          drawn.rows = drawn.rows.map((row, index) => `${row}|${Math.round(ritual.badges[index]?.anchor.y ?? 0)}`);
        } else if (rumourScan) {
          drawn.rows = drawn.rows.map((row, index) => `${row}|${Math.round(result.badges[index]?.anchor.y ?? 0)}`);
        }
        const expeditionAuto = autoOverlay && !ritualScan && !rumourScan;
        if (expeditionAuto && !expeditionWorthDrawing(priced.rows ?? [], priced.badges ?? [])) {
          scanDecision = "suppressed";
          overlay?.clearTarget();
          noteShotResult(priced, "suppressed: no known Expedition reward");
          logEvent("automatic scan stayed silent: no known Expedition reward");
          return;
        }
        const badgesVisible = Boolean(overlay?.visible() && lastDrawn);
        if (autoOverlay && badgesVisible && sameDrawnResult(lastDrawn, drawn) && lastDrawnCapture
          && lastDrawnCapture.x === capture.x && lastDrawnCapture.y === capture.y
          && lastDrawnCapture.width === capture.width && lastDrawnCapture.height === capture.height) {
          scanDecision = "skipped same";
          autoScanFound = true;
          overlay?.clearTarget();
          noteShotResult(priced, "skipped same");
          return;
        }
        if (autoOverlay && rumourScan && !priced.found) {
          scanDecision = "suppressed";
          overlay?.hide();
          clearRememberedDraw();
          autoScanFound = false;
          tooltipMemory = { rect: lastMapRect, failed: true, signature: tooltipMemory.signature };
          noteShotResult(priced, `suppressed: ${priced.status ?? "Uncharted Waters tooltip not read"}`);
          logEvent(`automatic logbook scan stayed silent: ${priced.status ?? "Uncharted Waters tooltip not read"}`);
          return;
        }
        if (autoOverlay && ritualScan && !priced.found) {
          scanDecision = "suppressed";
          autoScanFound = false;
          overlay?.hide();
          clearRememberedDraw();
          noteShotResult(priced, `suppressed: ${priced.status ?? "Ritual Favours window not found"}`);
          logEvent(`automatic altars scan stayed silent: ${priced.status ?? "Ritual Favours window not found"}`);
          return;
        }
        if (autoOverlay && !priced.found) {
          scanDecision = "suppressed";
          overlay?.clearTarget();
          const missed = watchState.lastKind === "altars" ? "altars" : watchState.lastKind === "logbook" ? "map" : "expedition";
          confirmState = noteFalseTrigger(confirmState, missed, Date.now());
          noteShotResult(priced, `suppressed: ${priced.status ?? "not found"}`);
          logEvent(`automatic scan stayed silent: ${priced.status ?? "not found"}`);
          return;
        }
        lagMonitor.setActivity("draw");
        // Plugins call showScan without awaiting. Record the result before the experimental z-order check yields.
        autoScanFound = true;
        let aboveGame = true;
        if (experimentalCaptureOn() && captureClient && overlay?.nativeHandle()) {
          aboveGame = await captureClient.aboveGame(overlay.nativeHandle() ?? "").catch(() => false);
        }
        overlay?.ensureAboveGame(aboveGame);
        if (!experimentalCaptureOn()) overlay?.reassertTopmost();
        overlay?.show(capture, priced, autoOverlay ? 0 : settings.overlayTimeoutSeconds);
        if (experimentalCaptureOn() && captureClient && priced.badges?.length) {
          const windowX = captureClient.lastInfo?.x ?? capture.x;
          const windowY = captureClient.lastInfo?.y ?? capture.y;
          void captureClient.mask(priced.badges.map((badge) => ({
            x: Math.round(capture.x - windowX + badge.anchor.x - 8),
            y: Math.round(capture.y - windowY + badge.anchor.y - 8),
            width: 180,
            height: Math.round((badge.sizePx ?? 16) + 16),
          }))).catch(() => undefined);
        }
        lastDrawBlockMs = overlay?.lastDrawBlockMs ?? 0;
        lastDrawn = drawn;
        lastDrawnCapture = { x: capture.x, y: capture.y, width: capture.width, height: capture.height };
        scanDecision = "drew";
        noteShotResult(priced, "drew");
        if (debugRecorder.active && activeCapture?.path) void rememberDebugPicture(activeCapture.path, "redraw");
        startEscapePoll();
        lagMonitor.setActivity("idle");
      },
      showStatus(message) {
        showScanStatus(message);
      },
      hide() {
        if (!scanSessions.isCurrent(currentScanSession() ?? -1)) return;
        dismissScanSession();
        overlay?.hide();
        stopEscapePoll();
      },
    },
    scan: {
      async run(imagePath, priceLines, _displayCurrency) {
        const session = currentScanSession() ?? scanSessions.id();
        try {
          const scan = await scanInWorker(imagePath, priceLines as PriceLine[], settings.displayCurrency, session);
          if (!scanSessions.isCurrent(session)) throw new Error("The previous reward scan was abandoned.");
          recordScan(imagePath, scan);
          removeCaptureFile(imagePath);
          return scan;
        } catch (error) {
          if (!scanSessions.isCurrent(session)) throw error;
          saveFailedCapture(dataDir(), imagePath);
          removeCaptureFile(imagePath);
          logEvent(`scan failed ${error instanceof Error ? error.message : String(error)}`);
          showScanStatus(error instanceof Error ? error.message : String(error));
          throw error;
        }
      },
      async ritualPresent(imagePath) {
        if (ritualPresentCache.has(imagePath)) return ritualPresentCache.get(imagePath) ?? false;
        if (!existsSync(imagePath)) return false;
        return ritualPresentInWorker(imagePath, currentScanSession() ?? scanSessions.id());
      },
      route() {
        return activeRoute;
      },
      async runLogbook(imagePath) {
        const session = currentScanSession() ?? scanSessions.id();
        const scan = await logbookInWorker(imagePath, session);
        if (!scanSessions.isCurrent(session)) throw new Error("The previous reward scan was abandoned.");
        removeCaptureFile(imagePath);
        return scan;
      },
      async runRitual(imagePath, priceLines, _displayCurrency) {
        const session = currentScanSession() ?? scanSessions.id();
        try {
          const scan = await ritualInWorker(imagePath, priceLines as PriceLine[], settings.displayCurrency, session);
          if (!scanSessions.isCurrent(session)) throw new Error("The previous reward scan was abandoned.");
          logEvent(`ritual scan ${scan.found ? "found" : "missed"} ${scan.items.length} rewards in ${scan.elapsedMs} ms`);
          removeCaptureFile(imagePath);
          return scan;
        } catch (error) {
          if (!scanSessions.isCurrent(session)) throw error;
          saveFailedCapture(dataDir(), imagePath);
          removeCaptureFile(imagePath);
          logEvent(`ritual scan failed ${error instanceof Error ? error.message : String(error)}`);
          showScanStatus(error instanceof Error ? error.message : String(error));
          throw error;
        }
      },
    },
  };
}

async function startPlugins(): Promise<void> {
  mkdirSync(pluginsDir(), { recursive: true });
  let state = emptyPluginState();
  try {
    state = loadPluginState(JSON.parse(readFileSync(pluginStatePath(), "utf8")));
  } catch {
    state = emptyPluginState();
  }
  catalog = new PluginCatalogService(
    pluginsDir(),
    bundledPluginsDir(),
    catalogCachePath(),
    userAgent(VERSION, settings.contact),
  );
  catalog.installBundledDefaults(state);
  restartScanWorker();
  plugins = new PluginRuntime(pluginsDir(), createBuiltinPlugins(), makePluginHost, state, () => {
    hotkeyHandlers.length = 0;
    pluginHotkeyHandlers.clear();
  });
  await plugins.reload();
  savePluginState();
  rebuildTray();
  void syncCatalogPlugins();
}

async function syncCatalogPlugins(): Promise<void> {
  if (!catalog || !plugins) return;
  await catalog.refreshCatalog();
  const notes = await catalog.syncInstalled(plugins.getState());
  if (notes.length) {
    lastNotice = notes[0];
    restartScanWorker();
    await plugins.reload();
    rebuildTray();
  }
  broadcast();
}

function registerIpc(): void {
  ipcMain.handle("state:get", () => publicState());
  ipcMain.handle("regions:recalibrate", () => {
    recalibrateRegions();
    return { ok: true };
  });
  ipcMain.handle("settings:save", (_event, incoming: Partial<AppSettings>) => {
    for (const key of ["hotkey", "altarsHotkey", "debugHotkey"] as const) {
      if (incoming[key] == null) continue;
      const checked = validateHotkey(String(incoming[key]));
      if (!checked.ok || !checked.hotkey) {
        return { ok: false, error: checked.error || "That hotkey cannot be used.", settings, hotkeyError };
      }
      incoming = { ...incoming, [key]: checked.hotkey };
    }
    const previousUrl = settings.ninjaBaseUrl;
    const previousLeagues = `${settings.leaguePoe1}|${settings.leaguePoe2}`;
    settings = sanitizeSettings({ ...settings, ...incoming });
    if (!settings.debugShot) stateShots.clear();
    saveSettingsFile();
    locator?.invalidate();
    applyLoginItem();
    unregisterScanHotkeys();
    if (settings.ninjaBaseUrl !== previousUrl) {
      worker?.kill();
      worker = null;
      startWorker();
    } else if (`${settings.leaguePoe1}|${settings.leaguePoe2}` !== previousLeagues) {
      requestPrices(["poe1", "poe2"], true);
    }
    syncHotkey();
    if (!registeredHotkey) probeHotkeyAvailability();
    if (settings.experimentalCapture) startExperimentalHelper();
    else stopExperimentalHelper();
    broadcast();
    return { ok: true, settings, hotkeyError, error: null };
  });
  ipcMain.handle("prices:refresh", (_event, game: GameId | "both") => {
    const games: GameId[] = game === "poe2" ? ["poe2"] : game === "poe1" ? ["poe1"] : ["poe1", "poe2"];
    requestPrices(games, true);
  });
  ipcMain.handle("plugins:set-enabled", async (_event, id: string, enabled: boolean) => {
    await plugins?.setEnabled(id, enabled);
    savePluginState();
    rebuildTray();
    broadcast();
    return plugins?.records() ?? [];
  });
  ipcMain.handle("plugins:remove", async (_event, id: string) => {
    await plugins?.remove(id);
    savePluginState();
    lastNotice = id === "awakened-poe-trade" || id === "exiled-exchange-2"
      ? `${APP_NAME} stopped managing that checker. The official app is still installed.`
      : `Plugin removed from ${APP_NAME}.`;
    rebuildTray();
    broadcast();
    return plugins?.records() ?? [];
  });
  ipcMain.handle("plugins:restore", async (_event, id: string) => {
    if (id === "z-trade-expedition" || id === "z-trade-altars") {
      catalog?.installBundledDefaults({ version: 1, plugins: { [id]: { enabled: true, removed: false } } });
      try {
        await catalog?.installFromCatalog(id);
      } catch {
        // Offline restore keeps the bundled copy.
      }
      restartScanWorker();
    }
    await plugins?.restore(id);
    savePluginState();
    rebuildTray();
    broadcast();
    return pluginRecords();
  });
  ipcMain.handle("plugins:install", async (_event, id: string) => {
    if (!catalog) throw new Error("The plugin catalog is not ready.");
    try {
      await catalog.installFromCatalog(id);
    } catch (error) {
      catalog.installBundledDefaults(plugins?.getState() ?? { version: 1, plugins: {} });
      if (!plugins?.pluginFolder(id)) throw error;
      lastNotice = "The catalog download failed. The plugin already on this computer was kept.";
    }
    restartScanWorker();
    await plugins?.restore(id);
    savePluginState();
    rebuildTray();
    broadcast();
    return pluginRecords();
  });
  ipcMain.handle("updates:check", async () => {
    await updater?.check(true);
  });
  ipcMain.handle("debug:open-folder", async () => {
    const folder = join(dataDir(), "debugging");
    mkdirSync(folder, { recursive: true });
    await shell.openPath(folder);
    return folder;
  });
  ipcMain.handle("debug:record", async () => {
    await startDebugRecording();
    return { ok: true, recording: debugRecorder.active };
  });
  ipcMain.handle("plugins:open-folder", async () => {
    mkdirSync(pluginsDir(), { recursive: true });
    const opened = await shell.openPath(pluginsDir());
    if (opened) throw new Error(opened);
  });
  ipcMain.handle("checker:download", async (_event, game: GameId) => {
    const path = await downloadChecker(game);
    broadcast();
    return path;
  });
  ipcMain.handle("checker:run-installer", async (_event, game: GameId) => {
    const path = downloads[game];
    if (!path || !existsSync(path)) throw new Error("Download the official installer first.");
    const opened = await shell.openPath(path);
    if (opened) throw new Error(opened);
    lastNotice = "The official installer was started. Finish its windows, then this app will find the checker.";
    logEvent(`Started the official ${CHECKERS[game].displayName} installer.`);
    void locator?.refreshExpensive();
    broadcast();
  });
  ipcMain.handle("checker:browse", async (_event, game: GameId) => {
    const result = await dialog.showOpenDialog({
      title: `Choose ${CHECKERS[game].displayName}`,
      properties: ["openFile"],
      filters: [{ name: "Program", extensions: ["exe"] }],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle("recognition:pick", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose a screenshot to test",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return recognizeRewardImage({ game: "poe2", imagePath: result.filePaths[0] }, prices?.poe2?.lines ?? []);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.whenReady().then(async () => {
    settings = loadSettings();
    process.env.EXILE_APP_ROOT = app.getAppPath();
    mkdirSync(dataDir(), { recursive: true });
    initAppLog(dataDir());
    logEvent(`${APP_NAME} ${VERSION} started.`);
    locator = new CheckerLocator(
      join(dataDir(), "detected-checkers.json"),
      locateScriptPath(app.getAppPath()),
      (game) => (game === "poe1" ? settings.checkerPathPoe1 : settings.checkerPathPoe2),
    );
    void locator.refreshExpensive();
    loadSavedPrices();
    registerIpc();
    createWindow();
    createTray();
    adapter = new WindowsAdapter(watcherScriptPath(app.getAppPath()));
    adapter.start();
    overlay = new PriceOverlay();
    overlay.setSessionSource(() => scanSessions.id());
    overlay.prepare();
    overlay.onHidden(() => {
      clearRememberedDraw();
      if (!stateShotSaving) dismissScanSession();
      stopEscapePoll();
      if (debugRecorder.active) noteDebugCheck("overlay", watchState.lastKind, lastChangeDistance, "hide");
    });
    lagMonitor.start();
    if (process.platform === "win32") {
      windowsHost = new WindowsHost(hostScriptPath(app.getAppPath()));
      windowsHost.start();
      if (settings.experimentalCapture) startExperimentalHelper();
    }
    startScanWorker();
    startWatchWorker();
    loadRegionLock();
    applyLoginItem();
    await startPlugins();
    startWorker();
    updater = new AppUpdater(userAgent(VERSION, settings.contact), (notice) => {
      lastNotice = notice.message;
      broadcast();
    });
    updater.start();
    scheduleStaleCheck();
    setInterval(tick, 1000);
    watchTimer = setInterval(() => { void watchGameScreen(); }, 500);
    tick();
  });
}

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  adapter?.stop();
  worker?.kill();
  scanWorker?.kill();
  watchWorker?.kill();
  overlay?.destroy();
  stopEscapePoll();
  windowsHost?.stop();
  captureClient?.stop();
  if (staleTimer) clearInterval(staleTimer);
  if (watchTimer) clearInterval(watchTimer);
  updater?.stop();
});

app.on("window-all-closed", () => {
  // Tray app stays running.
});
