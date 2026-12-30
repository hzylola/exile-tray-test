import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_NAME, FLAVOR } from "../src/core/flavor.js";
import { PLUGIN_CATALOG_URL } from "../src/core/plugins/catalog.js";
import { releasePageUrl, UPDATE_REPO } from "../src/core/update/policy.js";

const root = join(__dirname, "..");

describe("build flavor", () => {
  it("defaults this tree to the test identity", () => {
    expect(JSON.parse(readFileSync(join(root, "flavor.json"), "utf8")).flavor).toBe("test");
    expect(FLAVOR.id).toBe("test");
    expect(APP_NAME).toBe("Exile Tray Test");
    expect(FLAVOR.appId).toBe("local.exiletray.test");
    expect(FLAVOR.packageName).toBe("exile-tray-test");
    expect(FLAVOR.executableName).toBe("Exile Tray Test");
    expect(FLAVOR.userDataFolder).toBe("exile-tray-test");
    expect(FLAVOR.setUserDataExplicitly).toBe(true);
    expect(FLAVOR.updaterCacheDirName).toBe("exile-tray-test-updater");
    expect(FLAVOR.loginItemName).toBe("Exile Tray Test");
    expect(FLAVOR.artifactPrefix).toBe("ExileTrayTest");
    expect(UPDATE_REPO).toBe("exile-tray-test");
    expect(releasePageUrl()).toBe("https://github.com/hzylola/exile-tray-test/releases/latest");
    expect(PLUGIN_CATALOG_URL).toBe("https://raw.githubusercontent.com/hzylola/exile-tray-test/main/catalog/plugins.json");
  });
});

