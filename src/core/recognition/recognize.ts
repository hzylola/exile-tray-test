import { readFile } from "node:fs/promises";
import { PriceLine } from "../prices/types.js";
import { scanRuneshapeImage } from "./scan.js";
import { RecognitionRequest, RecognitionResult, RECOGNITION_ATTRIBUTION } from "./types.js";

export async function recognizeRewardImage(
  request: RecognitionRequest,
  prices: PriceLine[] = [],
): Promise<RecognitionResult> {
  try {
    const bytes = await readFile(request.imagePath);
    const scan = await scanRuneshapeImage(bytes, { prices });
    const items = scan.badges.map((badge) => ({
      label: badge.quantity > 1 ? `${badge.quantity}× ${badge.name}` : badge.name,
      confidence: badge.low && badge.high ? ("range" as const) : ("sure" as const),
      priceText: badge.detail ? `${badge.priceText} (${badge.detail})` : badge.priceText,
      box: badge.box,
    }));
    return {
      ready: true,
      status: scan.found ? "ok" : "panel-not-found",
      game: request.game,
      imagePath: request.imagePath,
      items,
      notes: [
        scan.status ?? `Read ${scan.rows.length} reward rows in ${scan.elapsedMs} ms.`,
        "Prices were compared with the local cache only.",
      ],
      attribution: RECOGNITION_ATTRIBUTION,
      scan,
    };
  } catch (error) {
    return {
      ready: true,
      status: "error",
      game: request.game,
      imagePath: request.imagePath,
      items: [],
      notes: [error instanceof Error ? error.message : String(error)],
      attribution: RECOGNITION_ATTRIBUTION,
    };
  }
}
