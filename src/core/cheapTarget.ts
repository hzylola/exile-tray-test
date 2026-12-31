import { cropRaster, Raster } from "./recognition/image.js";
import { runeshapePresent } from "./router.js";
import { favoursConfirmed, favoursCues, probeFromParts, strongWorldMap, worldMapCues } from "./windowCues.js";
import { SavedArea } from "./calibration.js";

export interface CheapTarget {
  target: "map" | "expedition" | "altars" | null;
  kind: "expedition" | "altars" | "logbook" | "none";
  cues: string;
  rect: { x: number; y: number; width: number; height: number } | null;
}

function scaleRect(
  rect: { x: number; y: number; width: number; height: number },
  from: { width: number; height: number },
  to: { width: number; height: number },
) {
  const sx = to.width / Math.max(1, from.width);
  const sy = to.height / Math.max(1, from.height);
  return {
    x: Math.round(rect.x * sx),
    y: Math.round(rect.y * sy),
    width: Math.max(1, Math.round(rect.width * sx)),
    height: Math.max(1, Math.round(rect.height * sy)),
  };
}

/** 0.5.4 gates on one probe or one set of window-sized crops. */
export function cheapTargetFromImage(
  image: Raster,
  windowSize: { width: number; height: number },
  flags: { runeshapeAuto: boolean; altarsAuto: boolean; logbookAuto: boolean },
  calibration: { expedition: SavedArea | null; altars: SavedArea | null },
): CheapTarget {
  const top = cropRaster(image, { x: 0, y: 0, width: image.width, height: Math.max(8, Math.round(image.height * 0.12)) });
  const map = worldMapCues(probeFromParts(image.width, image.height, [{ image: top, x: 0, y: 0 }]));
  const favoursBeatMap = map.open && !strongWorldMap(map) && favoursConfirmed(image);
  if (map.open && !favoursBeatMap && flags.logbookAuto) return { target: "map", kind: "logbook", cues: map.cues.join(","), rect: null };
  if (map.open && !favoursBeatMap) return { target: null, kind: "none", cues: map.cues.join(","), rect: null };

  if (flags.runeshapeAuto) {
    const windowRect = calibration.expedition?.rect ?? {
      x: 0,
      y: 0,
      width: Math.round(windowSize.width * (windowSize.width / Math.max(1, windowSize.height) >= 2.15 ? 0.48 : 0.42)),
      height: windowSize.height,
    };
    const rect = scaleRect(windowRect, windowSize, image);
    const region = cropRaster(image, rect);
    if (runeshapePresent(probeFromParts(image.width, image.height, [{ image: region, x: rect.x, y: rect.y }]))) {
      return { target: "expedition", kind: "expedition", cues: "runes", rect: windowRect };
    }
  }
  if (flags.altarsAuto) {
    const fallback = {
      x: 0,
      y: 0,
      width: Math.round(windowSize.width * 0.92),
      height: Math.round(windowSize.height * 0.82),
    };
    const saved = calibration.altars?.rect ?? null;
    const candidates = saved ? [saved, fallback] : [fallback];
    for (const windowRect of candidates) {
      const rect = scaleRect(windowRect, windowSize, image);
      const region = cropRaster(image, rect);
      const cues = favoursCues(probeFromParts(image.width, image.height, [{ image: region, x: rect.x, y: rect.y }]));
      if (cues.open) return { target: "altars", kind: "altars", cues: cues.cues.join(","), rect: windowRect };
    }
  }
  return { target: null, kind: "none", cues: map.cues.join(",") || "none", rect: null };
}
