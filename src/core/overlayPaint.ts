export const OVERLAY_PAINT_FALLBACK_MS = 180;

/**
 * Waits until the overlay renderer has painted a frame. A newer frame or a
 * clear makes an older wait stale. Showing content does not wait: the native
 * window stays on screen, so the painted pixels replace the previous frame.
 */
export class OverlayPaintGate {
  private latest = 0;
  private resolvers = new Map<number, () => void>();

  nextFrame(): number {
    return ++this.latest;
  }

  isLatest(id: number): boolean {
    return id === this.latest;
  }

  cancel(): number {
    const id = ++this.latest;
    for (const resolve of this.resolvers.values()) resolve();
    this.resolvers.clear();
    return id;
  }

  ack(id: number): void {
    const resolve = this.resolvers.get(id);
    if (!resolve) return;
    this.resolvers.delete(id);
    resolve();
  }

  async waitFor(
    id: number,
    wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    fallbackMs = OVERLAY_PAINT_FALLBACK_MS,
  ): Promise<"painted" | "stale"> {
    if (id !== this.latest) return "stale";
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.resolvers.delete(id);
        resolve();
      };
      this.resolvers.set(id, finish);
      void wait(fallbackMs).then(finish);
    });
    return id === this.latest ? "painted" : "stale";
  }
}
