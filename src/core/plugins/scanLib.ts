import { isNewerVersion } from "../update/policy.js";

/** An older Expedition scan library treats an unknown currency such as "cd" as Auto. */
export function pluginScanSupportsChaosDivine(displayCurrencySource: string | null): boolean {
  return Boolean(displayCurrencySource && displayCurrencySource.includes('currency === "cd"'));
}

export function shouldUsePluginScan(
  pluginVersion: string,
  hostVersion: string,
  displayCurrencySource: string | null,
): boolean {
  if (!pluginScanSupportsChaosDivine(displayCurrencySource)) return false;
  if (pluginVersion && hostVersion && isNewerVersion(hostVersion, pluginVersion)) return false;
  return true;
}
