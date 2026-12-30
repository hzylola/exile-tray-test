import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKERS } from "../core/checkers.js";
import { checkerBrowserUrl, configLooksLikeChecker } from "../core/checkers/listenPort.js";
import { checkerConfigDir, readOverlayKey } from "../core/checkers/trayActions.js";
import { GameId } from "../core/types.js";

export function listenScriptPath(appRoot: string): string {
  const packaged = join(appRoot, "dist", "resources", "checker-listen.ps1");
  if (existsSync(packaged)) return packaged;
  return join(appRoot, "resources", "checker-listen.ps1");
}

export function officialConfigDir(game: GameId, appData = process.env.APPDATA ?? ""): string {
  return checkerConfigDir(game, appData);
}

export function officialOverlayKey(game: GameId, appData = process.env.APPDATA ?? ""): string {
  const file = join(officialConfigDir(game, appData), "config.json");
  try {
    return readOverlayKey(readFileSync(file, "utf8"));
  } catch {
    return readOverlayKey(null);
  }
}

export async function findCheckerBrowserUrl(game: GameId, appRoot: string): Promise<string> {
  const port = await findVerifiedCheckerPort(game, appRoot);
  if (port == null) {
    throw new Error(`${CHECKERS[game].displayName} is not serving its local page. Start the checker, then try again.`);
  }
  return checkerBrowserUrl(port);
}

/** Same port lookup as Open in Browser, and only a port whose /config returns a version. */
export async function findVerifiedCheckerPort(game: GameId, appRoot: string): Promise<number | null> {
  const listen = await readCheckerListenInfo(game, appRoot);
  return verifiedPortFromListen(listen.ports);
}

export async function readCheckerListenInfo(game: GameId, appRoot: string): Promise<{ pids: number[]; ports: number[] }> {
  if (process.platform !== "win32") return { pids: [], ports: [] };
  const parsed = await readCheckerListen(listenScriptPath(appRoot), CHECKERS[game].processNames[0]);
  return { pids: asNumberList(parsed.pids), ports: asNumberList(parsed.ports) };
}

export async function verifiedPortFromListen(ports: number[]): Promise<number | null> {
  for (const port of ports) {
    if (await portServesChecker(port)) return port;
  }
  return null;
}

export function checkerPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function asNumberList(value: unknown): number[] {
  const items = Array.isArray(value) ? value : value == null ? [] : [value];
  return items.map((item) => Number(item)).filter((item) => Number.isFinite(item));
}

export function sendCheckerQuit(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/events`);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("The checker quit request timed out."));
    }, 3000);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ name: "CLIENT->MAIN::user-action", payload: { action: "quit" } }));
      clearTimeout(timer);
      socket.close();
      resolve();
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("The checker quit request could not connect."));
    });
  });
}

function readCheckerListen(scriptPath: string, processName: string): Promise<{ ports?: unknown; pids?: unknown }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, processName],
      { windowsHide: true },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Looking up the checker page timed out."));
    }, 8000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
      if (!line) {
        reject(new Error(stderr.trim() || "The checker port lookup returned nothing."));
        return;
      }
      try {
        resolve(JSON.parse(line) as { ports?: number[]; pids?: number[] });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

export function terminateCheckerTree(pid: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    child.on("error", reject);
    child.on("close", () => resolve());
  });
}

async function portServesChecker(port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/config`, { signal: controller.signal });
    if (!response.ok) return false;
    const body = await response.json() as { version?: unknown };
    return configLooksLikeChecker(body) && typeof body.version === "string" && body.version.trim().length > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
