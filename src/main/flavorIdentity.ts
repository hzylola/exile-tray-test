import { app } from "electron";
import { join } from "node:path";
import { FLAVOR } from "../core/flavor.js";

/** Set the test data folder and app name before the single-instance lock or any data access. */
export function applyFlavorIdentity(): void {
  if (FLAVOR.setUserDataExplicitly && FLAVOR.userDataFolder) {
    app.setPath("userData", join(app.getPath("appData"), FLAVOR.userDataFolder));
  }
  if (FLAVOR.id === "test") app.setName(FLAVOR.productName);
}
