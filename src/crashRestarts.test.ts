import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CrashRestarts, MaxRestarts, RestartWindowMs } from './crashRestarts';

/** A clock the test moves by hand. */
function manualClock() {
  let time = 1_000_000;
  return {
    now: (): number => time,
    advance: (ms: number): void => {
      time += ms;
    }
  };
}

describe('CrashRestarts', () => {
  it('restarts like the languageclient default: four times within three minutes', () => {
    assert.equal(MaxRestarts, 4);
    assert.equal(RestartWindowMs, 180_000);
    const clock = manualClock();
    const restarts = new CrashRestarts(undefined, undefined, clock.now);
    for (let i = 0; i < MaxRestarts; i++) {
      assert.equal(restarts.shouldRestart(), true, `crash ${i + 1}`);
      clock.advance(1000);
    }
    assert.equal(restarts.shouldRestart(), false);
  });

  it('keeps restarting when the crashes lie further apart than the window', () => {
    const clock = manualClock();
    const restarts = new CrashRestarts(2, 60_000, clock.now);
    for (let i = 0; i < 10; i++) {
      assert.equal(restarts.shouldRestart(), true, `crash ${i + 1}`);
      clock.advance(60_001);
    }
  });

  it('forgets only the crashes that left the window', () => {
    const clock = manualClock();
    const restarts = new CrashRestarts(2, 60_000, clock.now);
    assert.equal(restarts.shouldRestart(), true);
    clock.advance(40_000);
    assert.equal(restarts.shouldRestart(), true);
    clock.advance(20_000);
    // Exactly at the window edge the first crash still counts.
    assert.equal(restarts.shouldRestart(), false);
    clock.advance(1);
    // The first crash has left the window; the two others and this one remain.
    assert.equal(restarts.shouldRestart(), false);
    clock.advance(40_000);
    // Now only the crashes at +60 000, +60 001 and this one are in the window.
    assert.equal(restarts.shouldRestart(), false);
    clock.advance(60_000);
    // Only this one and the previous one (60 000 ago) remain.
    assert.equal(restarts.shouldRestart(), true);
  });

  it('uses the wall clock by default', () => {
    const restarts = new CrashRestarts();
    assert.equal(restarts.shouldRestart(), true);
  });
});
