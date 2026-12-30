export interface ParsedReward {
  raw: string;
  cleaned: string;
  quantity: number;
  name: string;
  tradeable: boolean;
  skipReason: string | null;
}

const NOT_TRADEABLE = [
  /^verisium\s*pile\b/i,
];

const NO_MARKET_DATA = [
  /^skill\s*level\s*\d+/i,
  /^support\s*:/i,
  /^skill\s*:/i,
  /^unique\s+jewel+ery$/i,
  /^unique\s+jewelry$/i,
  /^unique\s+(amulet|armou?r|body\s+armou?r|belt|boots|bow|crossbow|focus|gloves|helmet|one\s+hand\s+mace|quarterstaff|quiver|ring|sceptre|scepter|shield|spear|staff|talisman|two\s+hand\s+mace|wand)$/i,
  /^rare\s+unique\s+item$/i,
  /^very\s+rare\s+unique\s+item$/i,
];

export function cleanOcrText(raw: string): string {
  let text = raw
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  text = text.replace(/^[^A-Za-z0-9]+/, "");
  text = text.replace(/[^A-Za-z0-9)'%]+$/g, "");
  // Tesseract often reads the O in "2x Orb" as a zero.
  text = text.replace(/([0-9Il]\s*[xX×])\s*0(?=rb\b)/gi, "$1 O");
  return text.replace(/\s+/g, " ").trim();
}

export function parseRewardLine(raw: string): ParsedReward {
  const cleaned = cleanOcrText(raw);
  const haystack = `${raw} ${cleaned}`;
  if (!cleaned) {
    return { raw, cleaned, quantity: 1, name: "", tradeable: false, skipReason: "empty" };
  }

  const label = rewardLabel(haystack);
  if (label) {
    return { raw, cleaned, quantity: 1, name: cleaned, tradeable: false, skipReason: label };
  }

  const quantityMatch = matchQuantity(cleaned) ?? matchQuantity(raw);
  const quantityToken = quantityMatch?.[1] ?? "";
  const quantity = quantityToken === "I" || quantityToken === "l" ? 1 : quantityMatch ? Math.max(1, Number(quantityToken)) : 1;
  let name = stripLeadingJunk(quantityMatch ? quantityMatch[2] : cleaned)
    .replace(/^x\s+/i, "")
    .replace(/^[^A-Za-z]+/, "");
  name = keepLevel(name);
  name = name.replace(/\s+[A-Za-z]{1,2}$/g, (tail, offset, whole) => {
    const before = whole.slice(0, offset);
    return /\b(orb|gem|prism|bauble|saga|pile)$/i.test(before) ? "" : tail;
  }).trim();
  if (!name || name.length < 3) {
    return { raw, cleaned, quantity, name, tradeable: false, skipReason: "empty" };
  }
  return {
    raw,
    cleaned: quantityMatch ? `${quantity}x ${name}` : name,
    quantity: Number.isFinite(quantity) ? quantity : 1,
    name,
    tradeable: true,
    skipReason: null,
  };
}

function matchQuantity(text: string): RegExpMatchArray | null {
  return text.match(/(?:^|[^A-Za-z0-9])([0-9]{1,2}|[Il])\s*[xX×][\s.]*([A-Za-z][A-Za-z0-9' ().\-]{2,})/)
    ?? text.match(/(?:^|[^A-Za-z0-9])([0-9]{1,2})([A-Z][A-Za-z0-9' ().\-]{3,})/);
}

/** OCR sometimes prefixes a reward with a stray mark such as "xx" or "i,". */
function stripLeadingJunk(text: string): string {
  return text.replace(/^(?:[A-Za-z0-9]{1,2}[,.]?\s+)+(?=[A-Za-z]{3,})/, (prefix) => (
    /^(?:[0-9]{1,2}|[Il])\s*[xX×]/i.test(prefix) ? prefix : ""
  )).trim();
}

/** Keep a shown "(Level N)" and drop other trailing OCR junk. */
function keepLevel(name: string): string {
  const level = name.match(/^(.*?)\s*\(?\s*level\s*(\d{1,2})\s*\)?\s*$/i);
  if (!level) return name.replace(/[^A-Za-z' ]+$/g, "").trim();
  const base = level[1].replace(/[^A-Za-z' ]+$/g, "").trim();
  return base ? `${base} (Level ${Number(level[2])})` : "";
}

/** Verisium Pile is shown as not tradeable. Skill, support, and generic unique rows have no poe.ninja price. */
export function rewardLabel(text: string): "not-tradeable" | "no-data" | null {
  const normalized = text.replace(/[|]/g, " ").replace(/\s+/g, " ").trim();
  if (NOT_TRADEABLE.some((pattern) => pattern.test(normalized)) || /verisium\s*pi/i.test(normalized)) return "not-tradeable";
  if (NO_MARKET_DATA.some((pattern) => pattern.test(normalized))) return "no-data";
  if (/(skill|skil|ski)\s*(level|lever|leve|vevet)\s*\d+/i.test(normalized)) return "no-data";
  if (/\bsupport\s*:/i.test(normalized) || /\bskill\s*:/i.test(normalized)) return "no-data";
  if (/\bunique\s+jewel+ery\b/i.test(normalized) || /\bunique\s+jewelry\b/i.test(normalized)) return "no-data";
  if (/\b(?:rare|very\s+rare)\s+unique\s+item\b/i.test(normalized)) return "no-data";
  if (/\bunique\s+(amulet|armou?r|body\s+armou?r|belt|boots|bow|crossbow|focus|gloves|helmet|one\s+hand\s+mace|quarterstaff|quiver|ring|sceptre|scepter|shield|spear|staff|talisman|two\s+hand\s+mace|wand)\b/i.test(normalized)) {
    return "no-data";
  }
  return null;
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b([a-z])\1+\b/g, "$1")
    .trim()
    .replace(/\s+/g, " ");
}

export function headerLooksLikeRuneshape(text: string): boolean {
  const normalized = normalizeName(text);
  if (!normalized) return false;
  if (normalized.includes("runeshape") || normalized.includes("combination") || normalized.includes("combina") || normalized.includes("runeshope")) {
    return true;
  }
  const target = "runeshape combinations";
  const distance = levenshteinHeader(normalized, target);
  return 1 - distance / Math.max(normalized.length, target.length) >= 0.62;
}

function levenshteinHeader(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const nextDiagonal = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + cost);
      diagonal = nextDiagonal;
    }
  }
  return prev[b.length];
}
