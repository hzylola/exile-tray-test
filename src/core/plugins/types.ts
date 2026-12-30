/**
 * Exile Tray plugin API, version 1.
 *
 * A plugin is a folder with plugin.json and a JavaScript entry file.
 * The host calls activate() when the plugin is enabled and deactivate()
 * when it is disabled, removed, or the app quits.
 *
 * Plugins must not read game memory, press keys in the game, or scan the
 * screen in the background. A screenshot is allowed only after a manual
 * hotkey press, and only one capture for that press.
 */

export const PLUGIN_API_VERSION = 1;

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  apiVersion: number;
  /** Relative path to the JavaScript entry file. Built-in plugins may omit this. */
  entry?: string;
  builtin?: boolean;
}

export type PluginStatus = "enabled" | "disabled" | "removed" | "failed" | "not-implemented";

export interface PluginRecord {
  manifest: PluginManifest;
  status: PluginStatus;
  source: "builtin" | "catalog" | "user";
  error: string | null;
}

export interface TrayMenuItem {
  id: string;
  label: string;
  enabled?: boolean;
  submenu?: TrayMenuItem[];
  click?: () => void;
}

export interface CapturedWindow {
  path: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayBadge {
  x: number;
  y: number;
  priceText: string;
  detail?: string | null;
  tier?: string | null;
  low?: { text: string; tier: string } | null;
  high?: { text: string; tier: string } | null;
  trend?: "up" | "down" | "flat" | null;
  sizePx?: number | null;
  label?: "no-data" | "not-tradeable" | null;
  placement?: "bottom" | null;
  fitWidth?: number | null;
}

export interface PluginHost {
  apiVersion: number;
  pluginId: string;
  log(message: string): void;
  notice(message: string): void;
  settings: {
    get(): Record<string, unknown>;
  };
  games: {
    snapshot(): {
      windows: Array<{ title: string; visible: boolean }>;
      processes: Array<{ name: string }>;
      foregroundTitle: string | null;
    };
    focused(): "poe1" | "poe2" | null;
  };
  prices: {
    lines(game: "poe1" | "poe2"): unknown[];
    updatedAt(game: "poe1" | "poe2"): string | null;
    league(game: "poe1" | "poe2"): { id: string; name: string } | null;
  };
  tray: {
    setItems(items: TrayMenuItem[]): void;
  };
  hotkeys: {
    /** Called only after the player presses the configured hotkey. */
    onScanHotkey(handler: () => void | Promise<void>): void;
  };
  capture: {
    /** One capture of the focused game window. Allowed only during a hotkey handler. */
    captureFocusedGame(): Promise<CapturedWindow>;
  };
  ocr: {
    /** Read text from an image file that this plugin already captured. */
    readText(imagePath: string): Promise<string>;
  };
  overlay: {
    showBadges(capture: CapturedWindow, badges: OverlayBadge[], status?: string | null): void;
    showScan(capture: CapturedWindow, scan: unknown): void;
    showStatus(message: string): void;
    hide(): void;
  };
  scan: {
    /** Run the installed Expedition scan code for one captured image. */
    run(imagePath: string, prices: unknown[], displayCurrency: string): Promise<unknown>;
    /** True when the captured image shows the Ritual Favours window. */
    ritualPresent(imagePath: string): Promise<boolean>;
    /** Price the Ritual Favours window in one captured image. */
    runRitual(imagePath: string, prices: unknown[], displayCurrency: string): Promise<unknown>;
    /** Router decision for the current capture, when the host has already classified it. */
    route?(): string | null;
    runLogbook?(imagePath: string): Promise<unknown>;
  };
}

export interface ExilePlugin {
  activate(host: PluginHost): void | Promise<void>;
  deactivate(): void | Promise<void>;
}
