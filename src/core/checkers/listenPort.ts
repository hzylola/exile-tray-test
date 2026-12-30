export interface ListenRow {
  localAddress: string;
  port: number;
  pid: number;
}

/** Parse `netstat -ano` lines for TCP listeners. */
export function parseNetstatListeners(text: string): ListenRow[] {
  const rows: ListenRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (!match) continue;
    rows.push({
      localAddress: match[1],
      port: Number(match[2]),
      pid: Number(match[3]),
    });
  }
  return rows;
}

export function portsForPids(rows: ListenRow[], pids: Iterable<number>): number[] {
  const wanted = new Set(pids);
  const ports = new Set<number>();
  for (const row of rows) {
    if (!wanted.has(row.pid)) continue;
    if (row.localAddress !== "127.0.0.1" && row.localAddress !== "0.0.0.0" && row.localAddress !== "[::1]" && row.localAddress !== "::") {
      continue;
    }
    if (row.port > 0) ports.add(row.port);
  }
  return [...ports].sort((a, b) => a - b);
}

export function configLooksLikeChecker(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const row = body as { version?: unknown; contents?: unknown };
  return typeof row.version === "string" && row.contents != null && typeof row.contents === "object";
}

export function checkerBrowserUrl(port: number): string {
  return `http://127.0.0.1:${port}/`;
}
