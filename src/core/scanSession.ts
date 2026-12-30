import { AsyncLocalStorage } from "node:async_hooks";

/** Tracks the scan the overlay is allowed to show. Older sessions cannot draw or clear a newer one. */
export class ScanSessionGate {
  private current = 0;
  private live = false;
  private dismissed = true;
  readonly storage = new AsyncLocalStorage<number>();

  begin(): number {
    this.current += 1;
    this.live = true;
    this.dismissed = false;
    return this.current;
  }

  dismiss(): number {
    this.current += 1;
    this.live = false;
    this.dismissed = true;
    return this.current;
  }

  id(): number {
    return this.current;
  }

  isCurrent(session: number): boolean {
    return session === this.current;
  }

  isLive(): boolean {
    return this.live && !this.dismissed;
  }

  callerSession(): number | undefined {
    return this.storage.getStore();
  }

  canDraw(session: number | undefined): boolean {
    return session != null && session === this.current && this.live && !this.dismissed;
  }

  /** Returns true only when this session is still the one in progress. */
  finish(session: number): boolean {
    if (session !== this.current) return false;
    this.live = false;
    return true;
  }
}

export function workerMessageMatches(messageRequestId: unknown, requestId: number): boolean {
  return messageRequestId === requestId;
}
