/** An error that came from the capture helper. Scan and overlay errors are not capture faults. */
export class CaptureFault extends Error {
  readonly origin = "capture" as const;

  constructor(message: string) {
    super(message);
    this.name = "CaptureFault";
  }
}

export function captureFault(message: string): CaptureFault {
  return new CaptureFault(message);
}

/** Capture faults are tagged by type or origin. The message text is not an allowlist. */
export function isCaptureFault(error: unknown): boolean {
  if (error instanceof CaptureFault) return true;
  if (!error || typeof error !== "object") return false;
  const tagged = error as { origin?: unknown; name?: unknown };
  return tagged.origin === "capture" || tagged.name === "CaptureFault";
}

export function shortCaptureReason(message: string): string {
  const text = message.replace(/\s+/g, " ").trim();
  if (/3221225477|0xC0000005|access violation/i.test(text)) return "helper crashed";
  if (/timed out/i.test(text)) return "helper timed out";
  if (/blank frame/i.test(text)) return "blank frame";
  if (/exited/i.test(text)) return "helper exited";
  if (text.length <= 80) return text;
  return `${text.slice(0, 77)}...`;
}
