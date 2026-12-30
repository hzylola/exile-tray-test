export type GameId = "poe1" | "poe2";

export interface WindowInfo {
  title: string;
  visible: boolean;
}

export interface ProcessInfo {
  name: string;
  pid?: number;
  path?: string;
}

export interface SystemSnapshot {
  windows: WindowInfo[];
  processes: ProcessInfo[];
  foregroundTitle: string | null;
}

export interface GamePresence {
  poe1: boolean;
  poe2: boolean;
  /** A Path of Exile client process is running, but no game window title is visible yet. */
  clientProcessWithoutWindow: boolean;
  focusedGame: GameId | null;
}

export const POE1_WINDOW_TITLE = "Path of Exile";
export const POE2_WINDOW_TITLE = "Path of Exile 2";

export const GGG_DISCLAIMER =
  "This product isn't affiliated with or endorsed by Grinding Gear Games in any way.";
