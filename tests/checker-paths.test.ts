import { describe, expect, it } from "vitest";
import { decideCheckerActions } from "../src/core/checkerManager.js";
import { candidateInstallPaths } from "../src/core/checkers.js";
import {
  fileFromCommand,
  pathsFromUninstallEntry,
  resolveCheckerInstall,
} from "../src/core/checkers/installLocate.js";
import { checkerNeedsInstaller, checkerStatusLabel } from "../src/core/checkers/status.js";
import { SystemSnapshot } from "../src/core/types.js";

function snap(partial: Partial<SystemSnapshot>): SystemSnapshot {
  return {
    windows: partial.windows ?? [],
    processes: partial.processes ?? [],
    foregroundTitle: partial.foregroundTitle ?? null,
  };
}

describe("checker install paths", () => {
  it("looks in Program Files without inserting a Programs folder", () => {
    const paths = candidateInstallPaths(
      "poe2",
      "C:\\Users\\player\\AppData\\Local",
      ["C:\\Program Files", "C:\\Program Files (x86)"],
      "C:\\Users\\player\\AppData\\Local\\Programs",
    );
    expect(paths).toContain("C:\\Program Files\\Exiled Exchange 2\\Exiled Exchange 2.exe");
    expect(paths).toContain("C:\\Users\\player\\AppData\\Local\\Programs\\Exiled Exchange 2\\Exiled Exchange 2.exe");
    expect(paths).toContain("C:\\Users\\player\\AppData\\Local\\Programs\\exiled-exchange-2\\Exiled Exchange 2.exe");
    expect(paths.some((path) => path.includes("Program Files\\Programs\\"))).toBe(false);
  });

  it("reads an executable from DisplayIcon and UninstallString", () => {
    expect(fileFromCommand('"C:\\Program Files\\Exiled Exchange 2\\Exiled Exchange 2.exe",0'))
      .toBe("C:\\Program Files\\Exiled Exchange 2\\Exiled Exchange 2.exe");
    expect(pathsFromUninstallEntry("poe2", {
      displayName: "Exiled Exchange 2",
      installLocation: "D:\\Tools\\Exiled Exchange 2",
      displayIcon: "D:\\Tools\\Exiled Exchange 2\\Exiled Exchange 2.exe,0",
      uninstallString: '"D:\\Tools\\Exiled Exchange 2\\Uninstall Exiled Exchange 2.exe" /allusers',
    })).toContain("D:\\Tools\\Exiled Exchange 2\\Exiled Exchange 2.exe");
  });

  it("finds a custom install from the uninstall registry and a Start Menu shortcut", () => {
    const existing = new Set([
      "D:\\Games\\Awakened PoE Trade\\Awakened PoE Trade.exe",
      "E:\\Portable\\Exiled Exchange 2\\Exiled Exchange 2.exe",
    ]);
    const awakened = resolveCheckerInstall({
      game: "poe1",
      candidates: [],
      uninstall: [{
        displayName: "Awakened PoE Trade",
        installLocation: "D:\\Games\\Awakened PoE Trade",
        displayIcon: "D:\\Games\\Awakened PoE Trade\\Awakened PoE Trade.exe,0",
        uninstallString: '"D:\\Games\\Awakened PoE Trade\\Uninstall Awakened PoE Trade.exe" /currentuser',
      }],
      shortcuts: [],
      exists: (path) => existing.has(path),
    });
    expect(awakened).toEqual({
      path: "D:\\Games\\Awakened PoE Trade\\Awakened PoE Trade.exe",
      source: "registry",
    });

    const exchange = resolveCheckerInstall({
      game: "poe2",
      candidates: [],
      uninstall: [],
      shortcuts: [{ name: "Exiled Exchange 2.lnk", target: "E:\\Portable\\Exiled Exchange 2\\Exiled Exchange 2.exe" }],
      exists: (path) => existing.has(path),
    });
    expect(exchange.source).toBe("shortcut");
    expect(exchange.path).toBe("E:\\Portable\\Exiled Exchange 2\\Exiled Exchange 2.exe");
  });

  it("prefers a remembered path over a default folder", () => {
    const existing = new Set([
      "C:\\Custom\\Exiled Exchange 2.exe",
      "C:\\Program Files\\Exiled Exchange 2\\Exiled Exchange 2.exe",
    ]);
    const resolved = resolveCheckerInstall({
      game: "poe2",
      remembered: "C:\\Custom\\Exiled Exchange 2.exe",
      candidates: ["C:\\Program Files\\Exiled Exchange 2\\Exiled Exchange 2.exe"],
      uninstall: [],
      shortcuts: [],
      exists: (path) => existing.has(path),
    });
    expect(resolved.source).toBe("remembered");
  });
});

describe("checker status labels", () => {
  it("does not call a running checker missing when the path is still unknown", () => {
    const decision = decideCheckerActions(
      snap({
        windows: [{ title: "Path of Exile 2", visible: true }],
        processes: [{ name: "Exiled Exchange 2.exe" }],
      }),
      { poe1: null, poe2: null },
    );
    expect(decision.actions).toContainEqual({ type: "already-running", game: "poe2" });
    expect(checkerStatusLabel({ actionType: "already-running", running: true })).toBe("Running");
    expect(checkerNeedsInstaller({ actionType: "already-running", running: true, path: null })).toBe(false);
  });

  it("says disabled instead of not installed when the checker plugin is off", () => {
    const decision = decideCheckerActions(
      snap({ windows: [{ title: "Path of Exile 2", visible: true }] }),
      { poe1: null, poe2: null },
      { poe1: true, poe2: false },
    );
    expect(decision.actions).toContainEqual({ type: "disabled", game: "poe2" });
    expect(decision.actions.some((action) => action.type === "missing" && action.game === "poe2")).toBe(false);
    expect(checkerStatusLabel({ pluginStatus: "disabled", actionType: "disabled", running: false })).toBe("Disabled");
    expect(checkerNeedsInstaller({ pluginStatus: "disabled", actionType: "disabled", running: false, path: null })).toBe(false);
  });
});
