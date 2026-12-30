import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideCheckerActions } from "../src/core/checkerManager.js";
import { backupCheckerConfig, quitChecker, restartChecker, CheckerRuntime } from "../src/core/checkers/restart.js";
import { checkerPidAlive } from "../src/main/checkerBridge.js";

function runtime(state: {
  live: Set<number>;
  port: number | null;
  exitAfterQuit: boolean;
  terminateStops: boolean;
  log: string[];
  launched: number;
  terminated: number[];
  quits: number[];
  pidLookups: number;
  portLookups: number;
  clock: number;
  laterPids?: number[];
}): CheckerRuntime {
  return {
    pids: async () => {
      state.pidLookups += 1;
      if (state.pidLookups > 1 && state.laterPids) return state.laterPids;
      return [...state.live];
    },
    alive: (pid) => state.live.has(pid),
    verifiedPort: async () => {
      state.portLookups += 1;
      return state.port;
    },
    sendQuit: async (port) => {
      state.quits.push(port);
      if (state.exitAfterQuit) state.live.clear();
    },
    terminateTree: async (pid) => {
      state.terminated.push(pid);
      if (state.terminateStops) state.live.delete(pid);
    },
    launch: async () => {
      state.launched += 1;
      state.live.add(9001);
    },
    sleep: async (ms) => {
      state.clock += ms;
    },
    now: () => state.clock,
    log: (message) => state.log.push(message),
  };
}

function baseState(live: number[]) {
  return {
    live: new Set(live),
    port: 53122 as number | null,
    exitAfterQuit: true,
    terminateStops: true,
    log: [] as string[],
    launched: 0,
    terminated: [] as number[],
    quits: [] as number[],
    pidLookups: 0,
    portLookups: 0,
    clock: 1_000,
  };
}

describe("checker restart", () => {
  it("quits gracefully, then launches again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, '{"overlayKey":"Shift + Space"}');
    const state = baseState([4242, 4243]);
    const result = await restartChecker({
      key: "poe1-graceful",
      name: "Awakened PoE Trade",
      configPath,
      backupDir: join(dir, "backups"),
      runtime: runtime(state),
      waitMs: 8000,
    });
    expect(result).toBe("started");
    expect(state.quits).toEqual([53122]);
    expect(state.terminated).toEqual([]);
    expect(state.launched).toBe(1);
    expect(state.pidLookups).toBe(1);
    expect(state.portLookups).toBe(1);
    expect(readFileSync(join(dir, "backups", "config-1970-01-01T00-00-01-000Z.json"), "utf8")).toContain("overlayKey");
    expect(state.log.some((line) => line.includes("graceful quit"))).toBe(true);
  });

  it("terminates only the PIDs that were running when the stop began", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, '{"ok":true}');
    const state = { ...baseState([4242, 4243]), exitAfterQuit: false, clock: 0, laterPids: [9999] };
    await restartChecker({
      key: "poe2-stuck",
      name: "Exiled Exchange 2",
      configPath,
      backupDir: join(dir, "backups"),
      runtime: runtime(state),
      waitMs: 8000,
    });
    expect(state.quits).toEqual([53122]);
    expect(state.terminated).toEqual([4242, 4243]);
    expect(state.terminated).not.toContain(9999);
    expect(state.pidLookups).toBe(1);
    expect(state.portLookups).toBe(1);
    expect(state.launched).toBe(1);
    expect(state.clock).toBeGreaterThanOrEqual(8000);
  });

  it("does not launch again when the checker could not be stopped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, '{"ok":true}');
    const state = { ...baseState([4242]), exitAfterQuit: false, terminateStops: false, clock: 0 };
    const result = await restartChecker({
      key: "poe1-stuck-hard",
      name: "Awakened PoE Trade",
      configPath,
      backupDir: join(dir, "backups"),
      runtime: runtime(state),
      waitMs: 8000,
    });
    expect(result).toBe("failed");
    expect(state.launched).toBe(0);
    expect(state.live.has(4242)).toBe(true);
    expect(state.log.some((line) => line.includes("could not be stopped"))).toBe(true);
  });

  it("does not send quit to an unverified port and launches a checker that was not running", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const state = { ...baseState([]), port: null, clock: 0 };
    await restartChecker({
      key: "poe1-idle",
      name: "Awakened PoE Trade",
      configPath: join(dir, "config.json"),
      backupDir: join(dir, "backups"),
      runtime: runtime(state),
    });
    expect(state.quits).toEqual([]);
    expect(state.terminated).toEqual([]);
    expect(state.launched).toBe(1);
    expect(state.portLookups).toBe(0);

    const stuck = { ...baseState([4242, 4243]), port: null, exitAfterQuit: false, clock: 0 };
    writeFileSync(join(dir, "config.json"), '{"ok":true}');
    await quitChecker({
      key: "poe1-unverified",
      name: "Awakened PoE Trade",
      configPath: join(dir, "config.json"),
      backupDir: join(dir, "backups"),
      runtime: runtime(stuck),
    });
    expect(stuck.quits).toEqual([]);
    expect(stuck.terminated).toEqual([4242, 4243]);
    expect(stuck.launched).toBe(0);
    expect(stuck.portLookups).toBe(1);
  });

  it("restores a valid backup when config.json is damaged, and skips an invalid backup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, '{"league":"Standard"}');
    const state = { ...baseState([4242]), port: 9, clock: 5 };
    const base = runtime(state);
    base.sendQuit = async (port) => {
      state.quits.push(port);
      state.live.clear();
      writeFileSync(configPath, "{");
    };
    await quitChecker({
      key: "poe2-restore",
      name: "Exiled Exchange 2",
      configPath,
      backupDir: join(dir, "backups"),
      runtime: base,
    });
    expect(readFileSync(configPath, "utf8")).toContain("Standard");

    writeFileSync(configPath, "not-json");
    const log: string[] = [];
    expect(backupCheckerConfig(configPath, join(dir, "skipped"), 10, (message) => log.push(message))).toBeNull();
    expect(log.some((line) => line.includes("not valid JSON"))).toBe(true);
  });

  it("keeps only the last few config backups and ignores a second restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-restart-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, '{"n":1}');
    const backupDir = join(dir, "backups");
    for (let i = 0; i < 7; i++) backupCheckerConfig(configPath, backupDir, 1_000 + i, () => undefined);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(backupDir)).toHaveLength(5);

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = { ...baseState([]), port: null, clock: 0 };
    const slow = runtime(state);
    slow.launch = async () => {
      state.launched += 1;
      await gate;
    };
    const first = restartChecker({
      key: "poe1-busy",
      name: "Awakened PoE Trade",
      configPath,
      backupDir,
      runtime: slow,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await restartChecker({
      key: "poe1-busy",
      name: "Awakened PoE Trade",
      configPath,
      backupDir,
      runtime: slow,
    });
    expect(second).toBe("busy");
    release();
    expect(await first).toBe("started");
    expect(state.launched).toBe(1);
  });

  it("does not relaunch a checker while a stop is held or after the user quit", () => {
    const snapshot = {
      windows: [{ title: "Path of Exile", visible: true }],
      processes: [],
      foregroundTitle: "Path of Exile",
    };
    const paths = { poe1: "C:\\Awakened PoE Trade.exe", poe2: null };
    expect(decideCheckerActions(snapshot, paths).actions).toEqual([
      { type: "start", game: "poe1", exePath: "C:\\Awakened PoE Trade.exe" },
    ]);
    expect(decideCheckerActions(snapshot, paths, { poe1: true, poe2: true }, { poe1: true, poe2: false }).actions).toEqual([
      { type: "leave-idle", game: "poe1" },
    ]);
  });

  it("treats the current process as alive and a missing pid as gone", () => {
    expect(checkerPidAlive(process.pid)).toBe(true);
    expect(checkerPidAlive(2_147_483_646)).toBe(false);
  });
});
