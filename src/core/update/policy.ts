import { FLAVOR } from "../flavor.js";

export const UPDATE_OWNER = FLAVOR.owner;
export const UPDATE_REPO = FLAVOR.repo;
export const UPDATE_CHECK_HOURS = 6;

export function releasePageUrl(tag?: string): string {
  const base = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`;
  return tag ? `${base}/tag/${tag}` : `${base}/latest`;
}

export function latestReleaseApiUrl(): string {
  return `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
}

export function isPortableBuild(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.PORTABLE_EXECUTABLE_DIR);
}

export type UpdateMode = "self-update" | "notify-only" | "disabled";

/** Setup installs can replace themselves. Portable builds only point at the release. */
export function updateMode(packaged: boolean, portable: boolean): UpdateMode {
  if (!packaged) return "disabled";
  return portable ? "notify-only" : "self-update";
}

export function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, "");
}

export function compareVersions(left: string, right: string): number {
  const a = normalizeVersion(left).split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = normalizeVersion(right).split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(remote: string, local: string): boolean {
  return compareVersions(remote, local) > 0;
}

export interface LatestRelease {
  tag: string;
  version: string;
  htmlUrl: string;
}

export function parseLatestRelease(input: unknown): LatestRelease {
  if (!input || typeof input !== "object") throw new Error("GitHub release response was not an object.");
  const row = input as { tag_name?: unknown; html_url?: unknown };
  if (typeof row.tag_name !== "string" || !row.tag_name.trim()) {
    throw new Error("GitHub release did not include a tag.");
  }
  const tag = row.tag_name.trim();
  return {
    tag,
    version: normalizeVersion(tag),
    htmlUrl: typeof row.html_url === "string" && row.html_url ? row.html_url : releasePageUrl(tag),
  };
}
