/** How many crashes within the window the language server is restarted after. */
export const MaxRestarts = 4;

/** The window the crashes are counted in. */
export const RestartWindowMs = 3 * 60 * 1000;

/**
 * Decides whether a crashed language server is restarted, like the default error handler of
 * vscode-languageclient: it is restarted unless it crashed more than `maxRestarts` times within
 * `windowMs`. Crashes that lie further back no longer count.
 */
export class CrashRestarts {
  private readonly crashes: number[] = [];

  constructor(
    private readonly maxRestarts = MaxRestarts,
    private readonly windowMs = RestartWindowMs,
    private readonly now: () => number = Date.now
  ) {}

  /** Records a crash and returns true when the server should be restarted. */
  public shouldRestart(): boolean {
    const time = this.now();
    this.crashes.push(time);
    while (this.crashes.length > 0 && time - this.crashes[0] > this.windowMs) {
      this.crashes.shift();
    }
    return this.crashes.length <= this.maxRestarts;
  }
}
