import { GameId } from "../types.js";
import { CHECKERS } from "../checkers.js";
import { APP_NAME } from "../flavor.js";

export type CheckerTrayActionId = "settings-league" | "open-browser" | "open-config" | "restart" | "quit";

export interface CheckerTrayAction {
  id: CheckerTrayActionId;
  label: string;
  /** True when the tray app can perform the same action without modifying the official app. */
  available: boolean;
  reason: string;
}

/**
 * Both official apps use the same tray menu, from AppTray.ts:
 * Settings/League, Open in Browser, Open config folder, Quit.
 *
 * Their tray icons cannot be hidden unless those apps are modified.
 */
export function checkerTrayActions(game: GameId): CheckerTrayAction[] {
  const name = CHECKERS[game].displayName;
  const windowName = game === "poe2" ? "Path of Exile 2" : "Path of Exile";
  return [
    {
      id: "settings-league",
      label: "Settings/League",
      available: true,
      reason: `${name} itself only shows a reminder. ${APP_NAME} shows the same reminder: open ${windowName}, press the checker overlay key, then click the cog.`,
    },
    {
      id: "open-browser",
      label: "Open in Browser",
      available: true,
      reason: `${name} serves its page on a local port chosen at startup. ${APP_NAME} finds that port from the running checker and opens it.`,
    },
    {
      id: "open-config",
      label: "Open config folder",
      available: true,
      reason: `Opens the official config folder for ${name}.`,
    },
    {
      id: "restart",
      label: "Restart",
      available: true,
      reason: `Quits ${name} through its local page, then starts it again the same way ${APP_NAME} normally launches it.`,
    },
    {
      id: "quit",
      label: "Quit",
      available: true,
      reason: `Quits ${name} through its local page. ${APP_NAME} does not start it again until the game is next started or Restart is chosen.`,
    },
  ];
}

export function checkerConfigDir(game: GameId, appData: string): string {
  const folder = CHECKERS[game].configFolder;
  return `${appData.replace(/[\\/]+$/, "")}\\${folder}\\apt-data`;
}

export function readOverlayKey(configText: string | null): string {
  if (!configText) return "Shift + Space";
  try {
    const parsed = JSON.parse(configText) as { overlayKey?: unknown };
    return typeof parsed.overlayKey === "string" && parsed.overlayKey.trim() ? parsed.overlayKey.trim() : "Shift + Space";
  } catch {
    return "Shift + Space";
  }
}

export function settingsLeagueMessage(game: GameId, overlayKey: string): string {
  const windowName = game === "poe2" ? "Path of Exile 2" : "Path of Exile";
  return `Open ${windowName} and press "${overlayKey}". Click on the button with cog icon there.`;
}
