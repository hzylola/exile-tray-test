export type WatchTarget = "expedition" | "altars" | "logbook" | "map";

export interface ConfirmState {
  pending: WatchTarget | null;
  backoffUntil: number;
  backoffTarget: WatchTarget | null;
}

export function emptyConfirm(): ConfirmState {
  return { pending: null, backoffUntil: 0, backoffTarget: null };
}

/** A positive cheap check waits for a second fresh frame before the target scan. */
export function noteCheapCheck(state: ConfirmState, target: WatchTarget | null, now: number): { state: ConfirmState; action: "idle" | "confirm" | "scan" } {
  if (target && state.backoffTarget === target && now < state.backoffUntil) {
    return { state: { ...state, pending: null }, action: "idle" };
  }
  if (!target) return { state: { ...state, pending: null }, action: "idle" };
  if (state.pending === target) return { state: { ...state, pending: null }, action: "scan" };
  return { state: { ...state, pending: target }, action: "confirm" };
}

export function noteFalseTrigger(state: ConfirmState, target: WatchTarget, now: number, backoffMs = 1500): ConfirmState {
  return { pending: null, backoffUntil: now + backoffMs, backoffTarget: target };
}

export const CONFIRM_WAIT_MS = 70;
