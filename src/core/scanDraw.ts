export interface DrawnScan {
  kind: string;
  rows: string[];
}

/** True when the new scan would draw the same screen, rows, and prices or ranks. */
export function sameDrawnResult(previous: DrawnScan | null, next: DrawnScan | null): boolean {
  if (!previous || !next) return false;
  if (previous.kind !== next.kind) return false;
  if (previous.rows.length !== next.rows.length) return false;
  return previous.rows.every((row, index) => row === next.rows[index]);
}

export function expeditionDrawn(rows: Array<{ cleaned?: string; raw?: string; priceText?: string | null }>, badges: Array<{ priceText?: string; recommended?: boolean }>): DrawnScan {
  return {
    kind: "expedition",
    rows: rows.map((row, index) => `${row.cleaned || row.raw || ""}|${badges[index]?.priceText ?? ""}|${badges[index]?.recommended ? "1" : "0"}`),
  };
}

export function logbookDrawn(rows: Array<{ name: string; rank: string | null }>): DrawnScan {
  return {
    kind: "logbook",
    rows: rows.map((row) => `${row.name}|${row.rank ?? ""}`),
  };
}

export function ritualDrawn(items: Array<{ name: string | null; priceText: string; box: { x: number; y: number } }>): DrawnScan {
  return {
    kind: "altars",
    rows: items.map((item) => `${item.name ?? ""}|${item.priceText}|${Math.round(item.box.x)}|${Math.round(item.box.y)}`),
  };
}
