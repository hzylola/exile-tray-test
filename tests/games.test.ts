import { describe, expect, it } from "vitest";
import { detectGames, gameFromWindowTitle, isClientProcessName } from "../src/core/games.js";
import { SystemSnapshot } from "../src/core/types.js";

function snap(partial: Partial<SystemSnapshot>): SystemSnapshot {
  return {
    windows: partial.windows ?? [],
    processes: partial.processes ?? [],
    foregroundTitle: partial.foregroundTitle ?? null,
  };
}

describe("game detection", () => {
  it("treats the two games as different window titles", () => {
    expect(gameFromWindowTitle("Path of Exile")).toBe("poe1");
    expect(gameFromWindowTitle("Path of Exile 2")).toBe("poe2");
    expect(gameFromWindowTitle("Path of Exile 2 ")).toBeNull();
  });

  it("does not use the shared client executable name to choose a game", () => {
    expect(isClientProcessName("PathOfExileSteam.exe")).toBe(true);
    expect(isClientProcessName("PathOfExile_x64Steam.exe")).toBe(true);
    expect(isClientProcessName("PathOfExile.exe")).toBe(true);
    const presence = detectGames(
      snap({
        processes: [{ name: "PathOfExileSteam.exe" }],
      }),
    );
    expect(presence.poe1).toBe(false);
    expect(presence.poe2).toBe(false);
    expect(presence.clientProcessWithoutWindow).toBe(true);
  });

  it("detects Steam or standalone PoE 1 from the window title", () => {
    const presence = detectGames(
      snap({
        windows: [{ title: "Path of Exile", visible: true }],
        processes: [{ name: "PathOfExile_x64Steam.exe" }],
        foregroundTitle: "Path of Exile",
      }),
    );
    expect(presence).toMatchObject({ poe1: true, poe2: false, focusedGame: "poe1" });
  });

  it("detects PoE 2 from its window title", () => {
    const presence = detectGames(
      snap({
        windows: [{ title: "Path of Exile 2", visible: true }],
        processes: [{ name: "PathOfExile.exe" }],
        foregroundTitle: "Path of Exile 2",
      }),
    );
    expect(presence).toMatchObject({ poe1: false, poe2: true, focusedGame: "poe2" });
  });

  it("detects both games when both windows are open", () => {
    const presence = detectGames(
      snap({
        windows: [
          { title: "Path of Exile", visible: true },
          { title: "Path of Exile 2", visible: true },
        ],
        foregroundTitle: "Chrome",
      }),
    );
    expect(presence.poe1).toBe(true);
    expect(presence.poe2).toBe(true);
    expect(presence.focusedGame).toBeNull();
  });

  it("ignores a hidden game window", () => {
    const presence = detectGames(
      snap({
        windows: [{ title: "Path of Exile", visible: false }],
      }),
    );
    expect(presence.poe1).toBe(false);
  });
});
