import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface FlavorIdentity {
  id: "stable" | "test";
  appId: string;
  productName: string;
  packageName: string;
  executableName: string;
  userDataFolder: string | null;
  setUserDataExplicitly: boolean;
  owner: string;
  repo: string;
  artifactPrefix: string;
  updaterCacheDirName: string;
  shortcutName: string;
  loginItemName: string | null;
  copyright: string;
}

function flavorRoot(): string {
  return join(__dirname, "..", "..");
}

export function loadFlavor(root = flavorRoot()): FlavorIdentity {
  const choice = JSON.parse(readFileSync(join(root, "flavor.json"), "utf8")) as { flavor?: string };
  const id = choice.flavor;
  if (id !== "stable" && id !== "test") {
    throw new Error(`flavor.json must choose stable or test.`);
  }
  const identity = JSON.parse(readFileSync(join(root, "flavors", `${id}.json`), "utf8")) as FlavorIdentity;
  if (identity.id !== id) throw new Error(`flavors/${id}.json does not match flavor.json.`);
  return identity;
}

export const FLAVOR = loadFlavor();
export const APP_NAME = FLAVOR.productName;
