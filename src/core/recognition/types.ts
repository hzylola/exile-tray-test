import { GameId } from "../types.js";
import { ScanResult } from "./scan.js";

export type Confidence = "sure" | "range" | "unknown";

export interface RecognisedItem {
  label: string;
  confidence: Confidence;
  /** Display text. Use a range or "?" when the match is unsure. */
  priceText: string;
  box: { x: number; y: number; width: number; height: number } | null;
}

export interface RecognitionRequest {
  game: GameId | "unknown";
  /** Absolute path to a PNG or JPEG screenshot supplied for testing. */
  imagePath: string;
}

export interface RecognitionResult {
  ready: boolean;
  status: "ok" | "panel-not-found" | "error";
  game: GameId | "unknown";
  imagePath: string;
  items: RecognisedItem[];
  notes: string[];
  attribution: string[];
  scan?: ScanResult;
}

export const RECOGNITION_ATTRIBUTION = [
  "Reward text is read locally with Tesseract OCR. Tesseract is licensed under the Apache License 2.0.",
  "Panel layout notes were informed by the public Path of Exile 2 Runeshape Combinations screen. No code from saxe78/poe2pricer is included.",
];
