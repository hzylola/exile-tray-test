export interface StallRecord {
  at: string;
  durationMs: number;
  activity: string;
}

/** Records event-loop stalls. A late timer means the main thread was busy. */
export class EventLoopLagMonitor {
  private timer: NodeJS.Timeout | null = null;
  private expected = 0;
  private activity = "idle";
  private readonly stalls: StallRecord[] = [];
  private readonly intervalMs: number;
  private readonly stallMs: number;

  constructor(intervalMs = 50, stallMs = 40) {
    this.intervalMs = intervalMs;
    this.stallMs = stallMs;
  }

  setActivity(activity: string): void {
    this.activity = activity;
  }

  start(): void {
    if (this.timer) return;
    this.expected = Date.now() + this.intervalMs;
    this.timer = setInterval(() => {
      const now = Date.now();
      const lag = now - this.expected;
      this.expected = now + this.intervalMs;
      if (lag >= this.stallMs) {
        this.stalls.push({
          at: new Date(now).toISOString(),
          durationMs: Math.round(lag),
          activity: this.activity,
        });
        if (this.stalls.length > 40) this.stalls.shift();
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  recent(limit = 8): StallRecord[] {
    return this.stalls.slice(-limit);
  }

  takeRecent(limit = 8): StallRecord[] {
    return this.recent(limit);
  }
}
