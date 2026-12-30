import { fillRect, Raster, strokeRect } from "./recognition/image.js";
import { ShotBadge } from "./stateShot.js";

const GLYPHS: Record<string, string[]> = {
  " ": ["000", "000", "000", "000", "000"],
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  ".": ["000", "000", "000", "000", "010"],
  "-": ["000", "000", "111", "000", "000"],
  "+": ["000", "010", "111", "010", "000"],
  "*": ["101", "010", "111", "010", "101"],
  "e": ["000", "111", "111", "100", "111"],
  "x": ["000", "101", "010", "010", "101"],
  "c": ["000", "111", "100", "100", "111"],
  "d": ["001", "001", "111", "101", "111"],
  "a": ["000", "111", "101", "101", "111"],
  "s": ["000", "111", "110", "011", "111"],
  "r": ["000", "110", "100", "100", "100"],
  "n": ["000", "110", "101", "101", "101"],
  "o": ["000", "111", "101", "101", "111"],
  "t": ["010", "111", "010", "010", "011"],
  "i": ["010", "000", "010", "010", "010"],
  "l": ["100", "100", "100", "100", "111"],
  "b": ["100", "100", "111", "101", "111"],
  "u": ["000", "101", "101", "101", "111"],
  "k": ["100", "101", "110", "101", "101"],
  "m": ["000", "111", "111", "101", "101"],
  "p": ["000", "111", "101", "111", "100"],
  "h": ["100", "100", "111", "101", "101"],
  "y": ["000", "101", "101", "111", "001"],
  "g": ["000", "111", "101", "111", "001"],
  "f": ["011", "010", "111", "010", "010"],
  "w": ["000", "101", "101", "111", "111"],
  "v": ["000", "101", "101", "101", "010"],
  "A": ["010", "101", "111", "101", "101"],
  "B": ["110", "101", "110", "101", "110"],
  "C": ["111", "100", "100", "100", "111"],
  "S": ["111", "100", "111", "001", "111"],
  "?": ["111", "001", "010", "000", "010"],
};

/** Draw the badges that were on screen, with their text, at the recorded anchors. */
export function compositeOverlayBadges(image: Raster, badges: ShotBadge[]): void {
  for (const badge of badges) {
    const text = `${badge.recommended ? "* " : ""}${badge.priceText ?? ""}`.trim() || "?";
    const size = Math.max(13, badge.sizePx ?? 13);
    const scale = Math.max(1, Math.round(size / 7));
    const width = Math.max(24, text.length * 4 * scale + 10);
    const height = size + 8;
    const rect = {
      x: Math.round(badge.anchor.x - width / 2),
      y: Math.round(badge.anchor.y - height / 2),
      width,
      height,
    };
    fillRect(image, rect, [18, 14, 10], 0.88);
    strokeRect(image, rect, badge.recommended ? [240, 193, 74] : [215, 161, 90], 2);
    drawText(image, text, rect.x + 5, rect.y + 4, scale, [246, 231, 200]);
  }
}

function drawText(image: Raster, text: string, x: number, y: number, scale: number, color: [number, number, number]): void {
  let cursor = x;
  for (const char of text) {
    const glyph = GLYPHS[char] ?? GLYPHS[char.toLowerCase()] ?? GLYPHS["?"];
    for (let row = 0; row < glyph.length; row++) {
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] !== "1") continue;
        fillRect(image, { x: cursor + col * scale, y: y + row * scale, width: scale, height: scale }, color, 1);
      }
    }
    cursor += 4 * scale;
  }
}
