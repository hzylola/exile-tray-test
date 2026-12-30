import {
  GameId,
  GamePresence,
  POE1_WINDOW_TITLE,
  POE2_WINDOW_TITLE,
  SystemSnapshot,
} from "./types.js";

/**
 * Steam and standalone clients of both games reuse the same executable names
 * (PathOfExile.exe, PathOfExileSteam.exe, PathOfExile_x64.exe, PathOfExile_x64Steam.exe).
 * The window title is what tells the games apart. Process names are only a hint
 * that a client is starting.
 */
const CLIENT_PROCESS = /^pathofexile.*\.exe$/i;

export function isClientProcessName(name: string): boolean {
  const base = name.split(/[/\\]/).pop() ?? name;
  return CLIENT_PROCESS.test(base);
}

export function gameFromWindowTitle(title: string | null | undefined): GameId | null {
  if (title === POE1_WINDOW_TITLE) return "poe1";
  if (title === POE2_WINDOW_TITLE) return "poe2";
  return null;
}

export function detectGames(snapshot: SystemSnapshot): GamePresence {
  let poe1 = false;
  let poe2 = false;
  for (const window of snapshot.windows) {
    if (!window.visible) continue;
    const game = gameFromWindowTitle(window.title);
    if (game === "poe1") poe1 = true;
    if (game === "poe2") poe2 = true;
  }

  const clientProcessWithoutWindow =
    !poe1 &&
    !poe2 &&
    snapshot.processes.some((proc) => isClientProcessName(proc.name));

  return {
    poe1,
    poe2,
    clientProcessWithoutWindow,
    focusedGame: gameFromWindowTitle(snapshot.foregroundTitle),
  };
}

export function runningGames(presence: GamePresence): GameId[] {
  const games: GameId[] = [];
  if (presence.poe1) games.push("poe1");
  if (presence.poe2) games.push("poe2");
  return games;
}
