import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { recognizeRewardImage } from "../core/recognition/recognize.js";
import { PriceLine } from "../core/prices/types.js";
import { GameId } from "../core/types.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const gameFlag = args.findIndex((arg) => arg === "--game");
  let game: GameId | "unknown" = "unknown";
  if (gameFlag >= 0) {
    const value = args[gameFlag + 1];
    if (value === "poe1" || value === "poe2") game = value;
    args.splice(gameFlag, 2);
  }
  const pricesFlag = args.findIndex((arg) => arg === "--prices");
  let prices: PriceLine[] = [];
  if (pricesFlag >= 0) {
    const pricePath = args[pricesFlag + 1];
    const parsed = JSON.parse(await readFile(pricePath, "utf8")) as { lines?: PriceLine[] } | PriceLine[];
    prices = Array.isArray(parsed) ? parsed : (parsed.lines ?? []);
    args.splice(pricesFlag, 2);
  }
  const imagePath = args[0];
  if (!imagePath) {
    console.error("Usage: recognize <image.png> [--game poe2] [--prices prices.json]");
    process.exitCode = 2;
    return;
  }
  const result = await recognizeRewardImage({ game, imagePath: resolve(imagePath) }, prices);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
