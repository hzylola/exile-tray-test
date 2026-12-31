import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

describe("stable flavor identity", () => {
  it("keeps the released stable identity", () => {
    const stablePath = join(root, "flavors", "stable.json");
    if (!existsSync(stablePath)) return;
    const stable = JSON.parse(readFileSync(stablePath, "utf8"));
    expect(stable).toMatchObject({
      id: "stable",
      appId: "local.exiletray.helper",
      productName: "Exile Tray",
      packageName: "exile-tray",
      executableName: "Exile Tray",
      userDataFolder: null,
      setUserDataExplicitly: false,
      owner: "hzylola",
      repo: "exile-tray",
      artifactPrefix: "ExileTray",
      updaterCacheDirName: "exile-tray-updater",
      shortcutName: "Exile Tray",
      loginItemName: null,
    });
  });
});
