import { CHECKERS, joinWin, uniquePaths } from "../checkers.js";
import { GameId } from "../types.js";

export interface UninstallEntry {
  displayName?: string;
  installLocation?: string;
  displayIcon?: string;
  uninstallString?: string;
}

export interface ShortcutEntry {
  name?: string;
  target?: string;
}

export function uninstallEntryMatches(game: GameId, entry: UninstallEntry): boolean {
  const name = (entry.displayName ?? "").trim().toLowerCase();
  if (!name) return false;
  const wanted = CHECKERS[game].displayName.toLowerCase();
  return name === wanted || name.startsWith(`${wanted} `);
}

export function shortcutMatches(game: GameId, shortcut: ShortcutEntry): boolean {
  const name = (shortcut.name ?? "").replace(/\.lnk$/i, "").trim().toLowerCase();
  const target = (shortcut.target ?? "").toLowerCase();
  const wanted = CHECKERS[game].displayName.toLowerCase();
  if (name === wanted || name.startsWith(`${wanted} `)) return true;
  return CHECKERS[game].exeNames.some((exe) => target.endsWith(exe.toLowerCase()));
}

export function pathsFromUninstallEntry(game: GameId, entry: UninstallEntry): string[] {
  const paths: string[] = [];
  const icon = fileFromCommand(entry.displayIcon);
  if (icon && looksLikeCheckerExe(game, icon)) paths.push(icon);
  const location = cleanPath(entry.installLocation);
  if (location) {
    for (const exe of CHECKERS[game].exeNames) paths.push(joinWin(location, exe));
  }
  const uninstall = fileFromCommand(entry.uninstallString);
  if (uninstall) {
    const folder = parentWin(uninstall);
    if (folder) {
      for (const exe of CHECKERS[game].exeNames) paths.push(joinWin(folder, exe));
    }
  }
  return uniquePaths(paths);
}

export function pathFromShortcut(game: GameId, shortcut: ShortcutEntry): string | null {
  const target = cleanPath(shortcut.target);
  if (!target || !looksLikeCheckerExe(game, target)) return null;
  return target;
}

export function fileFromCommand(value: string | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const quoted = raw.match(/^"([^"]+)"/);
  const body = quoted ? quoted[1] : raw.split(/\s+\/|\s+-/)[0] ?? raw;
  const withoutIndex = body.replace(/,\s*-?\d+\s*$/, "");
  return cleanPath(withoutIndex);
}

export function looksLikeCheckerExe(game: GameId, path: string): boolean {
  const base = path.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  return CHECKERS[game].exeNames.some((exe) => exe.toLowerCase() === base);
}

export function cleanPath(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/^"+|"+$/g, "");
  return trimmed || null;
}

export function parentWin(path: string): string | null {
  const normalized = path.replace(/[\\/]+$/, "");
  const index = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
  if (index <= 0) return null;
  return normalized.slice(0, index);
}

export function firstExistingPath(paths: string[], exists: (path: string) => boolean): string | null {
  for (const path of uniquePaths(paths)) {
    if (exists(path)) return path;
  }
  return null;
}

export function resolveCheckerInstall(options: {
  game: GameId;
  configured?: string;
  remembered?: string;
  candidates: string[];
  uninstall: UninstallEntry[];
  shortcuts: ShortcutEntry[];
  runningPath?: string | null;
  exists: (path: string) => boolean;
}): { path: string | null; source: string | null } {
  const ordered: Array<{ source: string; paths: string[] }> = [
    { source: "configured", paths: options.configured ? [options.configured] : [] },
    { source: "remembered", paths: options.remembered ? [options.remembered] : [] },
    { source: "running", paths: options.runningPath ? [options.runningPath] : [] },
    {
      source: "registry",
      paths: options.uninstall.filter((entry) => uninstallEntryMatches(options.game, entry)).flatMap((entry) => pathsFromUninstallEntry(options.game, entry)),
    },
    {
      source: "shortcut",
      paths: options.shortcuts.filter((entry) => shortcutMatches(options.game, entry)).map((entry) => pathFromShortcut(options.game, entry)).filter((path): path is string => Boolean(path)),
    },
    { source: "folder", paths: options.candidates },
  ];
  for (const group of ordered) {
    const path = firstExistingPath(group.paths, options.exists);
    if (path) return { path, source: group.source };
  }
  return { path: null, source: null };
}
