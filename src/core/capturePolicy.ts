export const BLANK_FAIL_MS = 3000;

export interface BlankWatch {
  since: number | null;
}

/** Focus loss, minimize, and a missing window are skips. */
export function isTransientCaptureError(message: string): boolean {
  return /not focused|minimized|too small|not found|not attached|Capture is not attached|game window could not/i.test(message);
}

/** A single black frame is a skip. A blank fails only after it persists. */
export function noteBlankFrame(
  state: BlankWatch,
  blank: boolean,
  now: number,
  persistMs = BLANK_FAIL_MS,
): { skip: boolean; fail: boolean; state: BlankWatch } {
  if (!blank) return { skip: false, fail: false, state: { since: null } };
  const since = state.since ?? now;
  if (now - since >= persistMs) return { skip: false, fail: true, state: { since } };
  return { skip: true, fail: false, state: { since } };
}
