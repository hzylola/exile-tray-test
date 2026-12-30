import { DEFAULT_HOTKEY, validateHotkey } from "./hotkey.js";
import { DisplayCurrency, sanitizeDisplayCurrency } from "./prices/displayCurrency.js";
import { DEFAULT_PRICE_REFRESH_HOURS, sanitizeRefreshHours } from "./prices/refreshPolicy.js";
import {
  DEFAULT_GAMBLE_FLOOR,
  DEFAULT_GAMBLE_THRESHOLD,
  GambleOrderEntry,
  RecommendRule,
  defaultRecommendSettings,
  sanitizeGambleOrder,
  sanitizeRecommendRules,
} from "./recommend.js";
import { RumourEntry, sanitizeRumours } from "./rumours.js";

export const DEFAULT_ALTARS_HOTKEY = "Ctrl+Shift+R";
export const DEFAULT_DEBUG_HOTKEY = "Alt+W";

export interface AppSettings {
  checkerPathPoe1: string;
  checkerPathPoe2: string;
  startWithWindows: boolean;
  /** Expedition scan hotkey. Kept as `hotkey` so older settings still load. */
  hotkey: string;
  altarsHotkey: string;
  debugHotkey: string;
  debugShot: boolean;
  /** When true, watch and scans use the capture helper. Off by default, including upgrades. */
  experimentalCapture: boolean;
  expeditionAutomatic: boolean;
  runeshapeAutomatic: boolean;
  logbookAutomatic: boolean;
  altarsAutomatic: boolean;
  ninjaBaseUrl: string;
  contact: string;
  refreshMinutes: number;
  overlayTimeoutSeconds: number;
  priceRefreshHours: number;
  leaguePoe1: string;
  leaguePoe2: string;
  displayCurrency: DisplayCurrency;
  recommendRules: RecommendRule[];
  gambleOrder: GambleOrderEntry[];
  gambleThresholdChaos: number;
  gambleFloorChaos: number;
  gamblesNeverBeatGuaranteed: boolean;
  rumours: RumourEntry[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  checkerPathPoe1: "",
  checkerPathPoe2: "",
  startWithWindows: false,
  hotkey: DEFAULT_HOTKEY,
  altarsHotkey: DEFAULT_ALTARS_HOTKEY,
  debugHotkey: DEFAULT_DEBUG_HOTKEY,
  debugShot: false,
  experimentalCapture: false,
  expeditionAutomatic: true,
  runeshapeAutomatic: true,
  logbookAutomatic: true,
  altarsAutomatic: true,
  ninjaBaseUrl: "https://poe.ninja",
  contact: "",
  refreshMinutes: 20,
  overlayTimeoutSeconds: 12,
  priceRefreshHours: DEFAULT_PRICE_REFRESH_HOURS,
  leaguePoe1: "",
  leaguePoe2: "",
  displayCurrency: "ecd",
  recommendRules: defaultRecommendSettings().rules,
  gambleOrder: defaultRecommendSettings().gambleOrder,
  gambleThresholdChaos: DEFAULT_GAMBLE_THRESHOLD,
  gambleFloorChaos: DEFAULT_GAMBLE_FLOOR,
  gamblesNeverBeatGuaranteed: true,
  rumours: sanitizeRumours(null),
};

export function migrateLoadedSettings(raw: unknown): { settings: AppSettings; persist: boolean } {
  const input = raw && typeof raw === "object" ? raw as Partial<AppSettings> & { displayCurrencyMigrated?: boolean } : {};
  const settings = sanitizeSettings(input);
  if (input.displayCurrencyMigrated) return { settings, persist: false };
  if (input.displayCurrency == null || input.displayCurrency === "auto") {
    return { settings: { ...settings, displayCurrency: "ecd" }, persist: true };
  }
  return { settings, persist: true };
}

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  return trimmed || DEFAULT_SETTINGS.ninjaBaseUrl;
}

export function sanitizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const source = input ?? {};
  const merged: AppSettings = { ...DEFAULT_SETTINGS, ...source };
  const checked = validateHotkey(String(merged.hotkey ?? ""));
  const hotkey = checked.ok && checked.hotkey ? checked.hotkey : DEFAULT_HOTKEY;
  const altarsChecked = validateHotkey(String(merged.altarsHotkey ?? ""));
  const debugChecked = validateHotkey(String(merged.debugHotkey ?? ""));
  const refresh = Number(merged.refreshMinutes);
  const timeout = Number(merged.overlayTimeoutSeconds);
  const threshold = Number(merged.gambleThresholdChaos);
  const floor = Number(merged.gambleFloorChaos);
  return {
    checkerPathPoe1: String(merged.checkerPathPoe1 ?? "").trim(),
    checkerPathPoe2: String(merged.checkerPathPoe2 ?? "").trim(),
    startWithWindows: Boolean(merged.startWithWindows),
    hotkey,
    altarsHotkey: altarsChecked.ok && altarsChecked.hotkey ? altarsChecked.hotkey : DEFAULT_ALTARS_HOTKEY,
    debugHotkey: debugChecked.ok && debugChecked.hotkey ? debugChecked.hotkey : DEFAULT_DEBUG_HOTKEY,
    debugShot: Boolean(merged.debugShot),
    experimentalCapture: source.experimentalCapture === true,
    runeshapeAutomatic: source.runeshapeAutomatic ?? source.expeditionAutomatic !== false,
    logbookAutomatic: source.logbookAutomatic ?? source.expeditionAutomatic !== false,
    expeditionAutomatic: (source.runeshapeAutomatic ?? source.expeditionAutomatic !== false) || (source.logbookAutomatic ?? source.expeditionAutomatic !== false),
    altarsAutomatic: merged.altarsAutomatic !== false,
    ninjaBaseUrl: normalizeBaseUrl(String(merged.ninjaBaseUrl ?? "")),
    contact: String(merged.contact ?? "").trim(),
    refreshMinutes: Number.isFinite(refresh) ? Math.min(180, Math.max(15, Math.round(refresh))) : 20,
    overlayTimeoutSeconds: Number.isFinite(timeout) ? Math.min(60, Math.max(3, Math.round(timeout))) : 12,
    priceRefreshHours: sanitizeRefreshHours(merged.priceRefreshHours),
    leaguePoe1: String(merged.leaguePoe1 ?? "").trim(),
    leaguePoe2: String(merged.leaguePoe2 ?? "").trim(),
    displayCurrency: sanitizeDisplayCurrency(merged.displayCurrency),
    recommendRules: sanitizeRecommendRules(merged.recommendRules),
    gambleOrder: sanitizeGambleOrder(merged.gambleOrder),
    gambleThresholdChaos: Number.isFinite(threshold) ? Math.min(500, Math.max(0, threshold)) : DEFAULT_GAMBLE_THRESHOLD,
    gambleFloorChaos: Number.isFinite(floor) ? Math.min(500, Math.max(0, floor)) : DEFAULT_GAMBLE_FLOOR,
    gamblesNeverBeatGuaranteed: merged.gamblesNeverBeatGuaranteed !== false,
    rumours: sanitizeRumours(merged.rumours),
  };
}

export function userAgent(version: string, contact: string): string {
  const who = contact.trim() || "local-user";
  return `ExileTray/${version} (personal desktop price cache; contact: ${who})`;
}
