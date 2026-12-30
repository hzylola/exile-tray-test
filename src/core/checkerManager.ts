import { CHECKERS, isCheckerRunning } from "./checkers.js";
import { detectGames, runningGames } from "./games.js";
import { GameId, SystemSnapshot } from "./types.js";

export type CheckerAction =
  | { type: "start"; game: GameId; exePath: string }
  | { type: "missing"; game: GameId }
  | { type: "already-running"; game: GameId }
  | { type: "leave-idle"; game: GameId }
  | { type: "disabled"; game: GameId };

export interface CheckerEnabled {
  poe1: boolean;
  poe2: boolean;
}

export interface CheckerDecision {
  presence: ReturnType<typeof detectGames>;
  actions: CheckerAction[];
}

export interface CheckerPaths {
  poe1: string | null;
  poe2: string | null;
}

/**
 * Decide what to do with the official checkers.
 *
 * Evidence from the checker sources:
 * - Each attaches to one exact window title and keeps watching, so a checker
 *   that stays open re-attaches when the game is closed and opened again.
 * - Settings are written straight to config.json. A forced kill during a write
 *   can damage that file. Neither checker has a command-line quit.
 * - Each has a single-instance lock, so starting a second copy exits at once.
 *
 * Policy: start a checker when its game window is open and the checker is not
 * already running. Never stop a checker when the game closes or the player
 * switches games. An idle checker is left running.
 */
export function decideCheckerActions(
  snapshot: SystemSnapshot,
  paths: CheckerPaths,
  enabled: CheckerEnabled = { poe1: true, poe2: true },
  held: CheckerEnabled = { poe1: false, poe2: false },
): CheckerDecision {
  const presence = detectGames(snapshot);
  const actions: CheckerAction[] = [];
  const open = new Set(runningGames(presence));

  for (const game of ["poe1", "poe2"] as GameId[]) {
    const running = isCheckerRunning(game, snapshot.processes);
    if (!enabled[game]) {
      if (open.has(game)) actions.push({ type: "disabled", game });
      else if (running) actions.push({ type: "leave-idle", game });
      continue;
    }
    if (open.has(game)) {
      if (running) {
        actions.push({ type: "already-running", game });
      } else if (held[game]) {
        actions.push({ type: "leave-idle", game });
      } else if (paths[game]) {
        actions.push({ type: "start", game, exePath: paths[game]! });
      } else {
        actions.push({ type: "missing", game });
      }
    } else if (running) {
      actions.push({ type: "leave-idle", game });
    }
  }

  return { presence, actions };
}

export function checkerLabel(game: GameId): string {
  return CHECKERS[game].displayName;
}
