/** Read the inventory slot encoded in a PoE CDN image URL. */
export function slotFromIconUrl(url: string | null | undefined): { width: number; height: number } | null {
  if (!url || !url.includes("/gen/image/")) return null;
  try {
    const part = url.split("/gen/image/")[1]?.split("/")[0] ?? "";
    const padded = part + "=".repeat((4 - (part.length % 4)) % 4);
    const json = Buffer.from(padded, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as Array<{ w?: number; h?: number } | number | string>;
    const spec = parsed.find((entry) => entry && typeof entry === "object" && "w" in entry) as { w?: number; h?: number } | undefined;
    if (!spec?.w || !spec?.h) return null;
    return { width: spec.w, height: spec.h };
  } catch {
    return null;
  }
}

export function slotFromAspect(width: number, height: number): { width: number; height: number } {
  const ratio = width / Math.max(1, height);
  if (ratio > 1.7) return { width: 2, height: 1 };
  if (ratio > 1.25) return { width: 2, height: 1 };
  if (ratio < 0.35) return { width: 1, height: 4 };
  if (ratio < 0.45) return { width: 1, height: 3 };
  if (ratio < 0.62) return { width: 2, height: 4 };
  if (ratio < 0.78) return { width: 2, height: 3 };
  if (ratio < 0.92) return { width: 1, height: 2 };
  return { width: 1, height: 1 };
}
