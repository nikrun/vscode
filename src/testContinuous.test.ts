import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ContinuousRunCoordinator, ContinuousTimerApi } from './testContinuous';

class FakeTimers implements ContinuousTimerApi {
  private nextId = 1;
  private readonly callbacks = new Map<number, () => void>();

  set(callback: () => void): unknown {
    const id = this.nextId++;
    this.callbacks.set(id, callback);
    return id;
  }

  clear(handle: unknown): void {
    this.callbacks.delete(handle as number);
  }

  get count(): number {
    return this.callbacks.size;
  }

  flushAll(): void {
    const current = Array.from(this.callbacks.entries());
    this.callbacks.clear();
    for (const [, cb] of current) {
      cb();
    }
  }
}

describe('ContinuousRunCoordinator', () => {
  it('runs immediately on start, coalesces debounced triggers, and stops cleanly', async () => {
    const timers = new FakeTimers();
    let runs = 0;
    let releaseRun: (() => void) | undefined;

    const coord = new ContinuousRunCoordinator(
      () => {
        runs++;
        return new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
      },
      250,
      timers
    );

    const done = coord.start();
    // Calling start() again while already running returns the same promise
    assert.equal(coord.start(), done);
    assert.equal(runs, 1);
    assert.equal(coord.isStopped, false);

    // Two rapid edits while run #1 is active coalesce into one timer, then one queued follow-up run
    coord.trigger();
    coord.trigger();
    assert.equal(timers.count, 1);
    timers.flushAll();
    assert.equal(runs, 1);

    const finishFirst = releaseRun!;
    finishFirst();
    await Promise.resolve();
    assert.equal(runs, 2);

    // Finish run #2, then trigger an idle rerun
    releaseRun!();
    await Promise.resolve();
    await Promise.resolve();

    coord.trigger();
    timers.flushAll();
    assert.equal(runs, 3);

    // Stopping while run #3 is active cancels pending work and resolves once run #3 ends
    coord.trigger();
    assert.equal(timers.count, 1);
    coord.stop();
    coord.stop(); // idempotent
    coord.trigger(); // ignored after stop
    assert.equal(coord.isStopped, true);
    assert.equal(timers.count, 0);

    releaseRun!();
    await done;
    assert.equal(runs, 3);
  });

  it('resolves immediately when stopped before start or when idle with real timers', async () => {
    let runs = 0;
    const preStopped = new ContinuousRunCoordinator(async () => {
      runs++;
    }, 5);
    preStopped.stop();
    await preStopped.start();
    assert.equal(runs, 0);

    // Default timers path + timer firing after stop guard
    let capturedCallback: (() => void) | undefined;
    const customTimers: ContinuousTimerApi = {
      set: (cb) => {
        capturedCallback = cb;
        return 1;
      },
      clear: () => {
        // leave capturedCallback so we can invoke it post-stop
      }
    };
    const coord = new ContinuousRunCoordinator(async () => {
      runs++;
    }, 5, customTimers);
    const done = coord.start();
    await Promise.resolve();
    assert.equal(runs, 1);
    coord.trigger();
    coord.stop();
    capturedCallback?.();
    // Calling kick indirectly when already stopped is a no-op
    await coord.start();
    await done;
    assert.equal(runs, 1);

    // Exercise defaultTimers set & clear
    const realTimerCoord = new ContinuousRunCoordinator(async () => {
      runs++;
    }, 50);
    const realDone = realTimerCoord.start();
    await Promise.resolve();
    realTimerCoord.trigger();
    realTimerCoord.stop();
    await realDone;
    assert.equal(runs, 2);
  });
});
