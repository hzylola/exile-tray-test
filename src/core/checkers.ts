import { GameId, ProcessInfo } from "./types.js";

export interface CheckerSpec {
  game: GameId;
  displayName: string;
  processNames: string[];
  exeNames: string[];
  githubOwner: string;
  githubRepo: string;
  setupName: RegExp;
  defaultRelativePaths: string[];
  windowTitle: string;
  configFolder: string;
  installFolders: string[];
}

export const CHECKERS: Record<GameId, CheckerSpec> = {
  poe1: {
    game: "poe1",
    displayName: "Awakened PoE Trade",
    processNames: ["awakened poe trade.exe"],
    exeNames: ["Awakened PoE Trade.exe"],
    githubOwner: "SnosMe",
    githubRepo: "awakened-poe-trade",
    setupName: /^Awakened-PoE-Trade-Setup-.*\.exe$/i,
    defaultRelativePaths: [
      "Programs\\awakened-poe-trade\\Awakened PoE Trade.exe",
      "Programs\\Awakened PoE Trade\\Awakened PoE Trade.exe",
    ],
    windowTitle: "Path of Exile",
    configFolder: "awakened-poe-trade",
    installFolders: ["Awakened PoE Trade", "awakened-poe-trade"],
  },
  poe2: {
    game: "poe2",
    displayName: "Exiled Exchange 2",
    processNames: ["exiled exchange 2.exe"],
    exeNames: ["Exiled Exchange 2.exe"],
    githubOwner: "Kvan7",
    githubRepo: "Exiled-Exchange-2",
    setupName: /^Exiled-Exchange-2-Setup-.*\.exe$/i,
    defaultRelativePaths: [
      "Programs\\exiled-exchange-2\\Exiled Exchange 2.exe",
      "Programs\\Exiled Exchange 2\\Exiled Exchange 2.exe",
    ],
    windowTitle: "Path of Exile 2",
    configFolder: "exiled-exchange-2",
    installFolders: ["Exiled Exchange 2", "exiled-exchange-2"],
  },
};

export function normalizeProcessName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  return base.trim().toLowerCase();
}

export function isCheckerRunning(game: GameId, processes: ProcessInfo[]): boolean {
  const wanted = new Set(CHECKERS[game].processNames);
  return processes.some((proc) => wanted.has(normalizeProcessName(proc.name)));
}

export function isOfficialSetupAsset(game: GameId, fileName: string): boolean {
  const base = fileName.split(/[/\\]/).pop() ?? fileName;
  if (/portable/i.test(base)) return false;
  if (!/\.exe$/i.test(base)) return false;
  if (/\.exe\.blockmap$/i.test(base)) return false;
  return CHECKERS[game].setupName.test(base);
}

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export function pickOfficialSetup(game: GameId, assets: ReleaseAsset[]): ReleaseAsset | null {
  return assets.find((asset) => isOfficialSetupAsset(game, asset.name)) ?? null;
}

export interface InstallSearchRoots {
  localAppData: string;
  programFiles: string[];
  userProgramFiles?: string;
}

export function candidateInstallPaths(
  game: GameId,
  localAppData: string,
  programFiles: string[],
  userProgramFiles = "",
): string[] {
  return installSearchPaths(game, { localAppData, programFiles, userProgramFiles });
}

export function installSearchPaths(game: GameId, roots: InstallSearchRoots): string[] {
  const spec = CHECKERS[game];
  const paths: string[] = [];
  const userPrograms = roots.userProgramFiles || (roots.localAppData ? joinWin(roots.localAppData, "Programs") : "");
  if (roots.localAppData) {
    for (const relative of spec.defaultRelativePaths) {
      paths.push(joinWin(roots.localAppData, relative));
    }
  }
  for (const root of [userPrograms, roots.localAppData, ...roots.programFiles].filter(Boolean)) {
    for (const folder of spec.installFolders) {
      for (const exe of spec.exeNames) {
        paths.push(joinWin(root, `${folder}\\${exe}`));
      }
    }
    for (const exe of spec.exeNames) {
      paths.push(joinWin(root, exe));
    }
  }
  return uniquePaths(paths);
}

export function joinWin(root: string, relative: string): string {
  return `${root.replace(/[\\/]+$/, "")}\\${relative.replace(/^[\\/]+/, "")}`;
}

export function uniquePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const path of paths) {
    const key = path.replace(/\//g, "\\").toLowerCase();
    if (!path || seen.has(key)) continue;
    seen.add(key);
    unique.push(path);
  }
  return unique;
}
