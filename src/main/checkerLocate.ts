import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { candidateInstallPaths, CHECKERS } from "../core/checkers.js";
import {
  looksLikeCheckerExe,
  resolveCheckerInstall,
  ShortcutEntry,
  UninstallEntry,
} from "../core/checkers/installLocate.js";
import { GameId, ProcessInfo } from "../core/types.js";
import { logEvent } from "./appLog.js";

interface RememberedPaths {
  poe1?: string;
  poe2?: string;
}

interface LocateSnapshot {
  uninstall: UninstallEntry[];
  shortcuts: ShortcutEntry[];
  userProgramFiles: string;
}

const EXPENSIVE_TTL_MS = 30_000;

export class CheckerLocator {
  private remembered: RememberedPaths = {};
  private expensive: LocateSnapshot = { uninstall: [], shortcuts: [], userProgramFiles: "" };
  private expensiveAt = 0;
  private refreshing: Promise<void> | null = null;
  private cache: Partial<Record<GameId, { path: string | null; source: string | null; at: number }>> = {};

  constructor(
    private readonly rememberedPath: string,
    private readonly locateScript: string,
    private readonly configuredPath: (game: GameId) => string,
  ) {
    this.loadRemembered();
  }

  path(game: GameId, processes: ProcessInfo[] = []): string | null {
    this.rememberRunning(game, processes);
    const cached = this.cache[game];
    if (cached && Date.now() - cached.at < EXPENSIVE_TTL_MS && (!cached.path || existsSync(cached.path))) {
      return cached.path;
    }
    const resolved = this.resolve(game, processes);
    this.cache[game] = { ...resolved, at: Date.now() };
    if (Date.now() - this.expensiveAt > EXPENSIVE_TTL_MS) {
      void this.refreshExpensive();
    }
    return resolved.path;
  }

  invalidate(): void {
    this.cache = {};
  }

  rememberRunning(game: GameId, processes: ProcessInfo[]): void {
    const running = runningCheckerPath(game, processes);
    if (!running || !existsSync(running)) return;
    if (this.remembered[game] === running) return;
    this.remembered[game] = running;
    this.saveRemembered();
    this.cache[game] = { path: running, source: "running", at: Date.now() };
    logEvent(`Remembered ${CHECKERS[game].displayName} path from the running process: ${running}`);
  }

  async refreshExpensive(): Promise<void> {
    if (process.platform !== "win32") return;
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.runLocateScript()
      .then((snapshot) => {
        this.expensive = snapshot;
        this.expensiveAt = Date.now();
        this.cache = {};
        logEvent(`Checker lookup refreshed. Uninstall entries: ${snapshot.uninstall.length}. Shortcuts: ${snapshot.shortcuts.length}.`);
      })
      .catch((error) => {
        logEvent(`Checker lookup failed. ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private resolve(game: GameId, processes: ProcessInfo[]): { path: string | null; source: string | null } {
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const programFiles = [process.env.ProgramFiles ?? "", process.env["ProgramFiles(x86)"] ?? ""];
    const userProgramFiles = this.expensive.userProgramFiles;
    const resolved = resolveCheckerInstall({
      game,
      configured: this.configuredPath(game),
      remembered: this.remembered[game],
      candidates: candidateInstallPaths(game, localAppData, programFiles, userProgramFiles),
      uninstall: this.expensive.uninstall,
      shortcuts: this.expensive.shortcuts,
      runningPath: runningCheckerPath(game, processes),
      exists: existsSync,
    });
    const previous = this.cache[game];
    if (!previous || previous.path !== resolved.path || previous.source !== resolved.source) {
      if (resolved.path) logEvent(`Found ${CHECKERS[game].displayName} at ${resolved.path} (${resolved.source}).`);
      else logEvent(`${CHECKERS[game].displayName} install path was not found.`);
    }
    return resolved;
  }

  private loadRemembered(): void {
    try {
      this.remembered = JSON.parse(readFileSync(this.rememberedPath, "utf8")) as RememberedPaths;
    } catch {
      this.remembered = {};
    }
  }

  private saveRemembered(): void {
    try {
      writeFileSync(this.rememberedPath, JSON.stringify(this.remembered, null, 2), "utf8");
    } catch (error) {
      logEvent(`Could not save remembered checker paths. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private runLocateScript(): Promise<LocateSnapshot> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", this.locateScript],
        { windowsHide: true },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `checker-locate.ps1 exited with ${code}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as Partial<LocateSnapshot>;
          resolve({
            uninstall: asArray(parsed.uninstall),
            shortcuts: asArray(parsed.shortcuts),
            userProgramFiles: typeof parsed.userProgramFiles === "string" ? parsed.userProgramFiles : "",
          });
        } catch (error) {
          reject(error);
        }
      });
    });
  }
}

export function locateScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "checker-locate.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "checker-locate.ps1");
}

function asArray<T>(value: T[] | T | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

export function runningCheckerPath(game: GameId, processes: ProcessInfo[]): string | null {
  for (const proc of processes) {
    if (!proc.path) continue;
    if (looksLikeCheckerExe(game, proc.path)) return proc.path;
  }
  return null;
}
