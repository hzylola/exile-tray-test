import { describe, expect, it } from "vitest";
import { decideCheckerActions } from "../src/core/checkerManager.js";
import { isCheckerRunning, isOfficialSetupAsset, pickOfficialSetup } from "../src/core/checkers.js";
import { SystemSnapshot } from "../src/core/types.js";

function snap(partial: Partial<SystemSnapshot>): SystemSnapshot {
  return {
    windows: partial.windows ?? [],
    processes: partial.processes ?? [],
    foregroundTitle: partial.foregroundTitle ?? null,
  };
}

const paths = {
  poe1: "C:\\Tools\\Awakened PoE Trade.exe",
  poe2: "C:\\Tools\\Exiled Exchange 2.exe",
};

describe("checker process handling", () => {
  it("starts Awakened PoE Trade when PoE 1 is open and the checker is not running", () => {
    const decision = decideCheckerActions(
      snap({ windows: [{ title: "Path of Exile", visible: true }] }),
      paths,
    );
    expect(decision.actions).toContainEqual({
      type: "start",
      game: "poe1",
      exePath: paths.poe1,
    });
  });

  it("starts Exiled Exchange 2 for PoE 2", () => {
    const decision = decideCheckerActions(
      snap({ windows: [{ title: "Path of Exile 2", visible: true }] }),
      paths,
    );
    expect(decision.actions).toContainEqual({
      type: "start",
      game: "poe2",
      exePath: paths.poe2,
    });
  });

  it("does not start a second copy when the user already opened the checker", () => {
    const decision = decideCheckerActions(
      snap({
        windows: [{ title: "Path of Exile", visible: true }],
        processes: [{ name: "Awakened PoE Trade.exe" }],
      }),
      paths,
    );
    expect(decision.actions).toContainEqual({ type: "already-running", game: "poe1" });
    expect(decision.actions.some((action) => action.type === "start")).toBe(false);
  });

  it("starts both checkers when both games are open", () => {
    const decision = decideCheckerActions(
      snap({
        windows: [
          { title: "Path of Exile", visible: true },
          { title: "Path of Exile 2", visible: true },
        ],
      }),
      paths,
    );
    expect(decision.actions.filter((action) => action.type === "start")).toHaveLength(2);
  });

  it("leaves an idle checker running after the game closes", () => {
    const decision = decideCheckerActions(
      snap({
        processes: [{ name: "Awakened PoE Trade.exe" }],
      }),
      paths,
    );
    expect(decision.actions).toContainEqual({ type: "leave-idle", game: "poe1" });
    expect(decision.actions.some((action) => action.type === "start")).toBe(false);
  });

  it("switches by starting the other checker and leaving the first one idle", () => {
    const decision = decideCheckerActions(
      snap({
        windows: [{ title: "Path of Exile 2", visible: true }],
        processes: [{ name: "Awakened PoE Trade.exe" }],
      }),
      paths,
    );
    expect(decision.actions).toContainEqual({ type: "leave-idle", game: "poe1" });
    expect(decision.actions).toContainEqual({
      type: "start",
      game: "poe2",
      exePath: paths.poe2,
    });
  });

  it("reports a missing checker instead of inventing a path", () => {
    const decision = decideCheckerActions(
      snap({ windows: [{ title: "Path of Exile", visible: true }] }),
      { poe1: null, poe2: null },
    );
    expect(decision.actions).toContainEqual({ type: "missing", game: "poe1" });
  });

  it("recognises checker process names case-insensitively", () => {
    expect(isCheckerRunning("poe2", [{ name: "exiled exchange 2.exe" }])).toBe(true);
  });

  it("accepts only the official Setup builds", () => {
    expect(isOfficialSetupAsset("poe1", "Awakened-PoE-Trade-Setup-3.30.103.exe")).toBe(true);
    expect(isOfficialSetupAsset("poe1", "Awakened-PoE-Trade-3.30.103.exe")).toBe(false);
    expect(isOfficialSetupAsset("poe2", "Exiled-Exchange-2-Setup-1.0.104.exe")).toBe(true);
    expect(isOfficialSetupAsset("poe2", "Exiled-Exchange-2-1.0.104.exe")).toBe(false);
    expect(
      pickOfficialSetup("poe1", [
        { name: "Awakened-PoE-Trade-3.30.103.exe", browser_download_url: "https://example.test/portable" },
        { name: "Awakened-PoE-Trade-Setup-3.30.103.exe", browser_download_url: "https://example.test/setup" },
      ])?.browser_download_url,
    ).toBe("https://example.test/setup");
  });
});
