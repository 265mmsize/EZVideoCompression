/** Serializes project snapshots so an older, slower save cannot overwrite a newer edit. */
export class ProjectAutosave<T> {
  private pending: { revision: number; value: T } | null = null;
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<boolean> | null = null;

  constructor(
    private readonly save: (value: T) => Promise<boolean>,
    private readonly delayMs: number,
  ) {}

  schedule(value: T): void {
    this.pending = { revision: ++this.revision, value };
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  get dirty(): boolean {
    return this.pending !== null;
  }

  /** Flush immediately before leaving. Failure retains the latest snapshot for another attempt. */
  flush(): Promise<boolean> {
    this.clearTimer();
    if (this.running) return this.running;
    if (!this.pending) return Promise.resolve(true);
    this.running = this.drain().finally(() => {
      this.running = null;
      this.clearTimer();
    });
    return this.running;
  }

  /** Only use after a completed delete, once all pending writes have been flushed. */
  discard(): void {
    this.pending = null;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private async drain(): Promise<boolean> {
    while (this.pending) {
      const snapshot = this.pending;
      try {
        if (!(await this.save(snapshot.value))) return false;
      } catch {
        return false;
      }
      if (this.pending.revision === snapshot.revision) this.pending = null;
    }
    return true;
  }
}
