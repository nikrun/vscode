import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RefreshQueue } from './refreshQueue';

/** A refresh whose completion the test controls. */
function controlledWork() {
  const calls: boolean[] = [];
  const pending: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  const work = (manual: boolean): Promise<void> => {
    calls.push(manual);
    return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
  };
  return { calls, pending, work };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('RefreshQueue', () => {
  it('runs one refresh when nothing else is requested', async () => {
    const w = controlledWork();
    const queue = new RefreshQueue(w.work);
    const done = queue.request(true);
    await tick();
    w.pending[0].resolve();
    await done;
    assert.deepEqual(w.calls, [true]);
  });

  it('follows a running refresh with exactly one more for all requests made meanwhile', async () => {
    const w = controlledWork();
    const queue = new RefreshQueue(w.work);
    const first = queue.request(false);
    const second = queue.request(false);
    const third = queue.request(true);
    assert.equal(second, first);
    assert.equal(third, first);
    await tick();
    assert.deepEqual(w.calls, [false]);
    w.pending[0].resolve();
    await tick();
    assert.deepEqual(w.calls, [false, true]); // follow-up is manual because one request was
    w.pending[1].resolve();
    await first;
    assert.deepEqual(w.calls, [false, true]);
  });

  it('starts fresh after the previous refresh finished', async () => {
    const w = controlledWork();
    const queue = new RefreshQueue(w.work);
    const first = queue.request(false);
    await tick();
    w.pending[0].resolve();
    await first;
    const second = queue.request(false);
    assert.notEqual(second, first);
    await tick();
    w.pending[1].resolve();
    await second;
    assert.deepEqual(w.calls, [false, false]);
  });

  it('drops queued requests when a refresh fails and starts clean afterwards', async () => {
    const w = controlledWork();
    const queue = new RefreshQueue(w.work);
    const first = queue.request(false);
    void queue.request(true);
    await tick();
    w.pending[0].reject(new Error('list failed'));
    await assert.rejects(first, { message: 'list failed' });
    assert.deepEqual(w.calls, [false]);

    const next = queue.request(false);
    await tick();
    w.pending[1].resolve();
    await next;
    assert.deepEqual(w.calls, [false, false]);
  });
});
