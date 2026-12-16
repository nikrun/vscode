/**
 * Debounced, non-overlapping loop for `TestRunRequest.continuous` ("Start Continuous Run" in the
 * VS Code Test Explorer), kept free of the `vscode` API.
 *
 * Starting a continuous session runs the selected tests once right away, then watches for source
 * or manifest edits. Multiple rapid saves coalesce into one debounced run; edits arriving while a
 * run is still executing schedule at most one follow-up run as soon as it finishes.
 */

export interface ContinuousTimerApi {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const defaultTimers: ContinuousTimerApi = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout)
};

export class ContinuousRunCoordinator {
  private stopped = false;
  private running = false;
  private pendingAfterRun = false;
  private timer: unknown = undefined;
  private resolveDone: (() => void) | undefined;
  private readonly donePromise: Promise<void>;

  constructor(
    private readonly executeOnce: () => Promise<void>,
    private readonly debounceMs = 300,
    private readonly timers: ContinuousTimerApi = defaultTimers
  ) {
    this.donePromise = new Promise<void>((resolve) => {
      this.resolveDone = resolve;
    });
  }

  public get isStopped(): boolean {
    return this.stopped;
  }

  /** Runs the initial pass immediately and resolves once `stop()` is called and all runs finish. */
  public start(): Promise<void> {
    if (this.stopped || this.running) {
      this.finishIfIdle();
      return this.donePromise;
    }
    void this.kick();
    return this.donePromise;
  }

  /** Schedules a debounced rerun after a watched file changed. */
  public trigger(): void {
    if (this.stopped) {
      return;
    }
    if (this.timer !== undefined) {
      this.timers.clear(this.timer);
    }
    this.timer = this.timers.set(() => {
      this.timer = undefined;
      if (this.stopped) {
        return;
      }
      if (this.running) {
        this.pendingAfterRun = true;
      } else {
        void this.kick();
      }
    }, this.debounceMs);
  }

  /** Stops scheduling further runs and resolves `start()` as soon as any active run finishes. */
  public stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.pendingAfterRun = false;
    if (this.timer !== undefined) {
      this.timers.clear(this.timer);
      this.timer = undefined;
    }
    this.finishIfIdle();
  }

  private async kick(): Promise<void> {
    this.running = true;
    try {
      do {
        this.pendingAfterRun = false;
        await this.executeOnce();
      } while (this.pendingAfterRun && !this.stopped);
    } finally {
      this.running = false;
      this.finishIfIdle();
    }
  }

  private finishIfIdle(): void {
    if (this.stopped && !this.running && this.resolveDone) {
      const done = this.resolveDone;
      this.resolveDone = undefined;
      done();
    }
  }
}
