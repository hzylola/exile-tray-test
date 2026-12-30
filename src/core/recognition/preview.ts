import { decodeImage, encodePng, fillRect, Raster, strokeRect } from "./image.js";
import { ScanResult } from "./scan.js";

const FONT: Record<string, number[]> = {
  " ": [0, 0, 0, 0, 0],
  "-": [0, 0, 31, 0, 0],
  ".": [0, 0, 0, 0, 16],
  ":": [0, 4, 0, 4, 0],
  "×": [17, 10, 4, 10, 17],
  x: [17, 10, 4, 10, 17],
  "0": [14, 17, 17, 17, 14],
  "1": [4, 12, 4, 4, 14],
  "2": [14, 17, 2, 4, 31],
  "3": [30, 1, 6, 1, 30],
  "4": [2, 6, 10, 31, 2],
  "5": [31, 16, 30, 1, 30],
  "6": [14, 16, 30, 17, 14],
  "7": [31, 1, 2, 4, 4],
  "8": [14, 17, 14, 17, 14],
  "9": [14, 17, 15, 1, 14],
  A: [14, 17, 31, 17, 17],
  B: [30, 17, 30, 17, 30],
  C: [14, 17, 16, 17, 14],
  D: [30, 17, 17, 17, 30],
  E: [31, 16, 30, 16, 31],
  F: [31, 16, 30, 16, 16],
  G: [14, 16, 19, 17, 14],
  H: [17, 17, 31, 17, 17],
  I: [14, 4, 4, 4, 14],
  J: [1, 1, 1, 17, 14],
  K: [17, 18, 28, 18, 17],
  L: [16, 16, 16, 16, 31],
  M: [17, 27, 21, 17, 17],
  N: [17, 25, 21, 19, 17],
  O: [14, 17, 17, 17, 14],
  P: [30, 17, 30, 16, 16],
  Q: [14, 17, 17, 18, 13],
  R: [30, 17, 30, 18, 17],
  S: [15, 16, 14, 1, 30],
  T: [31, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 14],
  V: [17, 17, 17, 10, 4],
  W: [17, 17, 21, 21, 10],
  X: [17, 10, 4, 10, 17],
  Y: [17, 10, 4, 4, 4],
  Z: [31, 2, 4, 8, 31],
};

export function renderScanPreview(bytes: Buffer, scan: ScanResult): Buffer {
  const image = decodeImage(bytes);
  const canvas = clone(image);
  if (scan.panel) strokeRect(canvas, scan.panel, [80, 220, 120], 2);
  for (const row of scan.rows) {
    strokeRect(canvas, row.box, row.tradeable ? [230, 190, 80] : [120, 120, 120], 1);
    const label = row.priceText ? `${row.priceText}` : row.tradeable ? row.cleaned || row.raw : "";
    if (label) drawBadge(canvas, scan.panel ? scan.panel.x + scan.panel.width + 8 : row.box.x + row.box.width + 8, row.box.y, label);
  }
  if (!scan.found) drawBadge(canvas, 24, 24, scan.status ?? "Runeshape panel not found");
  return encodePng(canvas);
}

function drawBadge(image: Raster, x: number, y: number, text: string): void {
  const label = text.toUpperCase().slice(0, 42);
  const width = label.length * 6 + 10;
  const height = 14;
  const left = Math.min(Math.max(0, x), Math.max(0, image.width - width - 1));
  const top = Math.min(Math.max(0, y), Math.max(0, image.height - height - 1));
  fillRect(image, { x: left, y: top, width, height }, [20, 16, 12], 0.88);
  strokeRect(image, { x: left, y: top, width, height }, [215, 161, 90], 1);
  drawText(image, left + 4, top + 4, label, [243, 234, 223]);
}

function drawText(image: Raster, x: number, y: number, text: string, color: [number, number, number]): void {
  let cursor = x;
  for (const char of text) {
    const glyph = FONT[char] ?? FONT[char.toUpperCase()] ?? FONT["-"];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row] & (1 << (4 - col))) {
          const px = cursor + col;
          const py = y + row;
          if (px >= 0 && py >= 0 && px < image.width && py < image.height) {
            const i = (py * image.width + px) * 4;
            image.data[i] = color[0];
            image.data[i + 1] = color[1];
            image.data[i + 2] = color[2];
          }
        }
      }
    }
    cursor += 6;
  }
}

function clone(image: Raster): Raster {
  return { width: image.width, height: image.height, data: new Uint8Array(image.data) };
}
