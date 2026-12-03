/**
 * Runs an asynchronous refresh at most once at a time. A request that arrives while a refresh
 * is running is not dropped: one more refresh follows, covering every request made meanwhile.
 * `manual` is true when a user asked for the refresh (errors are then shown, not only logged);
 * the follow-up refresh is manual when any of the requests it covers was.
 */
export class RefreshQueue {
  private running: Promise<void> | undefined;
  private queued = false;
  private queuedManual = false;

  constructor(private readonly work: (manual: boolean) => Promise<void>) {}

  /** Resolves when no refresh is running or queued any more. */
  public request(manual: boolean): Promise<void> {
    if (this.running) {
      this.queued = true;
      this.queuedManual = this.queuedManual || manual;
      return this.running;
    }
    this.running = this.loop(manual).finally(() => {
      // After a failed refresh the requests made meanwhile are dropped with it.
      this.running = undefined;
      this.queued = false;
      this.queuedManual = false;
    });
    return this.running;
  }

  private async loop(manual: boolean): Promise<void> {
    let next = manual;
    for (;;) {
      await this.work(next);
      if (!this.queued) {
        return;
      }
      next = this.queuedManual;
      this.queued = false;
      this.queuedManual = false;
    }
  }
}
