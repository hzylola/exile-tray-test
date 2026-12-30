import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CHECKER_QUIT_WAIT_MS = 8000;
export const CHECKER_BACKUP_KEEP = 5;

export interface CheckerRuntime {
  pids(): Promise<number[]>;
  alive(pid: number): boolean;
  verifiedPort(): Promise<number | null>;
  sendQuit(port: number): Promise<void>;
  terminateTree(pid: number): Promise<void>;
  launch(): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
  log(message: string): void;
}

export type CheckerStopResult = "stopped" | "still-running" | "idle";

const busy = new Set<string>();

export function checkerRestartBusy(key: string): boolean {
  return busy.has(key);
}

export function configIsValid(text: string | null): boolean {
  if (text == null || !text.trim()) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function backupCheckerConfig(configPath: string, backupDir: string, now: number, log: (message: string) => void): string | null {
  if (!existsSync(configPath)) {
    log(`No config.json to back up at ${configPath}.`);
    return null;
  }
  const text = readFileSync(configPath, "utf8");
  if (!configIsValid(text)) {
    log(`Skipped the config backup because ${configPath} is not valid JSON.`);
    return null;
  }
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const target = join(backupDir, `config-${stamp}.json`);
  writeFileSync(target, text, "utf8");
  pruneBackups(backupDir);
  log(`Backed up config.json to ${target}.`);
  return target;
}

export function restoreCheckerConfig(configPath: string, backupPath: string | null, log: (message: string) => void): void {
  const current = existsSync(configPath) ? readFileSync(configPath, "utf8") : null;
  if (configIsValid(current)) return;
  if (!backupPath || !existsSync(backupPath)) {
    log("config.json is missing or invalid, and no valid backup is available.");
    return;
  }
  copyFileSync(backupPath, configPath);
  log(`Restored config.json from ${backupPath}.`);
}

function livePids(runtime: CheckerRuntime, pids: number[]): number[] {
  return pids.filter((pid) => runtime.alive(pid));
}

async function waitUntilGone(runtime: CheckerRuntime, pids: number[], deadline: number, stepMs: number): Promise<void> {
  while (runtime.now() < deadline && livePids(runtime, pids).length > 0) {
    await runtime.sleep(stepMs);
  }
}

export async function stopChecker(input: {
  key: string;
  name: string;
  configPath: string;
  backupDir: string;
  runtime: CheckerRuntime;
  waitMs?: number;
}): Promise<CheckerStopResult> {
  const { runtime } = input;
  const startedPids = await runtime.pids();
  const knownPids = livePids(runtime, startedPids);
  if (knownPids.length === 0) {
    runtime.log(`${input.name} is not running.`);
    return "idle";
  }
  runtime.log(`Stopping ${input.name}.`);
  const backup = backupCheckerConfig(input.configPath, input.backupDir, runtime.now(), (message) => runtime.log(message));
  const port = await runtime.verifiedPort();
  if (port == null) {
    runtime.log(`${input.name} has no verified local port, so the graceful quit was not sent.`);
  } else {
    runtime.log(`Sending the graceful quit to ${input.name} on port ${port}.`);
    try {
      await runtime.sendQuit(port);
    } catch (error) {
      runtime.log(`The graceful quit for ${input.name} failed. ${error instanceof Error ? error.message : String(error)}`);
    }
    await waitUntilGone(runtime, knownPids, runtime.now() + (input.waitMs ?? CHECKER_QUIT_WAIT_MS), 250);
  }
  const remaining = livePids(runtime, knownPids);
  if (remaining.length > 0) {
    runtime.log(`${input.name} is still running. Terminating its process tree: ${remaining.join(", ")}.`);
    for (const pid of remaining) await runtime.terminateTree(pid);
    await waitUntilGone(runtime, knownPids, runtime.now() + 3000, 200);
  }
  const stopped = livePids(runtime, knownPids).length === 0;
  if (stopped) runtime.log(`${input.name} has exited.`);
  else runtime.log(`${input.name} could not be stopped.`);
  restoreCheckerConfig(input.configPath, backup, (message) => runtime.log(message));
  return stopped ? "stopped" : "still-running";
}

export async function restartChecker(input: {
  key: string;
  name: string;
  configPath: string;
  backupDir: string;
  runtime: CheckerRuntime;
  waitMs?: number;
}): Promise<"started" | "busy" | "failed"> {
  if (busy.has(input.key)) {
    input.runtime.log(`${input.name} restart is already in progress.`);
    return "busy";
  }
  busy.add(input.key);
  try {
    input.runtime.log(`Restarting ${input.name}.`);
    const stopped = await stopChecker(input);
    if (stopped === "still-running") {
      input.runtime.log(`${input.name} could not be stopped, so it was not started again.`);
      return "failed";
    }
    if (stopped === "idle") input.runtime.log(`${input.name} was not running. Launching it.`);
    await input.runtime.launch();
    input.runtime.log(`Launched ${input.name}.`);
    return "started";
  } finally {
    busy.delete(input.key);
  }
}

export async function quitChecker(input: {
  key: string;
  name: string;
  configPath: string;
  backupDir: string;
  runtime: CheckerRuntime;
  waitMs?: number;
}): Promise<"stopped" | "busy" | "failed"> {
  if (busy.has(input.key)) {
    input.runtime.log(`${input.name} stop is already in progress.`);
    return "busy";
  }
  busy.add(input.key);
  try {
    const stopped = await stopChecker(input);
    if (stopped === "still-running") return "failed";
    return "stopped";
  } finally {
    busy.delete(input.key);
  }
}

function pruneBackups(backupDir: string): void {
  const files = readdirSync(backupDir)
    .filter((name) => /^config-.*\.json$/.test(name))
    .sort();
  for (const name of files.slice(0, Math.max(0, files.length - CHECKER_BACKUP_KEEP))) {
    unlinkSync(join(backupDir, name));
  }
}
