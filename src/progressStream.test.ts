import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  formatByteSize,
  parseProgressStreamLine,
  ProgressStreamTracker,
  resolveStreamOutcome,
  splitNdjsonBuffer,
  summarizeDoneMessage
} from './progressStream';

describe('progressStream', () => {
  it('formats byte sizes cleanly across B, KB, MB and GB', () => {
    assert.equal(formatByteSize(-5), '0 B');
    assert.equal(formatByteSize(512), '512 B');
    assert.equal(formatByteSize(1536), '1.5 KB');
    assert.equal(formatByteSize(17.2 * 1024 * 1024), '17.2 MB');
    assert.equal(formatByteSize(1.5 * 1024 * 1024 * 1024), '1.50 GB');
  });

  it('splits NDJSON buffers across chunk boundaries and CRLF endings', () => {
    assert.deepEqual(splitNdjsonBuffer(''), { lines: [], rest: '' });
    assert.deepEqual(splitNdjsonBuffer('{"event":"step"}\r\n{"event":"pro'), {
      lines: ['{"event":"step"}'],
      rest: '{"event":"pro'
    });
    assert.deepEqual(splitNdjsonBuffer('a\nb\n'), {
      lines: ['a', 'b'],
      rest: ''
    });
  });

  it('parses valid events and rejects blank, invalid or malformed lines', () => {
    assert.equal(parseProgressStreamLine('   '), undefined);
    assert.equal(parseProgressStreamLine('{not json'), undefined);
    assert.equal(parseProgressStreamLine('123'), undefined);
    assert.equal(parseProgressStreamLine('{"event":42}'), undefined);
    assert.equal(parseProgressStreamLine('{"event":"unknown"}'), undefined);

    assert.equal(parseProgressStreamLine('{"event":"step","phase":1}'), undefined);
    assert.deepEqual(parseProgressStreamLine('{"event":"step","phase":"index","message":"Fetching"}'), {
      event: 'step',
      phase: 'index',
      message: 'Fetching'
    });

    assert.equal(parseProgressStreamLine('{"event":"progress","phase":"download"}'), undefined);
    assert.equal(
      parseProgressStreamLine(
        '{"event":"progress","phase":"download","title":"DL","bytesRead":10,"totalBytes":100,"percent":"bad"}'
      ),
      undefined
    );
    assert.deepEqual(
      parseProgressStreamLine(
        '{"event":"progress","phase":"download","title":"DL","bytesRead":10,"totalBytes":0,"percent":null}'
      ),
      {
        event: 'progress',
        phase: 'download',
        title: 'DL',
        bytesRead: 10,
        totalBytes: 0,
        percent: null
      }
    );
    assert.deepEqual(
      parseProgressStreamLine(
        '{"event":"progress","phase":"download","title":"DL","bytesRead":50,"totalBytes":100,"percent":50}'
      ),
      {
        event: 'progress',
        phase: 'download',
        title: 'DL',
        bytesRead: 50,
        totalBytes: 100,
        percent: 50
      }
    );

    assert.equal(parseProgressStreamLine('{"event":"log","level":"debug","message":"x"}'), undefined);
    assert.deepEqual(parseProgressStreamLine('{"event":"log","level":"warn","message":"Careful"}'), {
      event: 'log',
      level: 'warn',
      message: 'Careful'
    });

    assert.equal(parseProgressStreamLine('{"event":"done","success":false}'), undefined);
    assert.deepEqual(parseProgressStreamLine('{"event":"done","success":true,"updatedCount":1}'), {
      event: 'done',
      success: true,
      updatedCount: 1
    });

    assert.equal(parseProgressStreamLine('{"event":"error","success":true}'), undefined);
    assert.deepEqual(
      parseProgressStreamLine('{"event":"error","success":false,"exitCode":2,"error":"bad flag"}'),
      { event: 'error', success: false, exitCode: 2, error: 'bad flag' }
    );
  });

  it('tracks incremental progress without negative deltas and completes to 100%', () => {
    const tracker = new ProgressStreamTracker();
    assert.deepEqual(tracker.handleEvent({ event: 'step', phase: 'download', message: 'Downloading SDK' }), {
      message: 'Downloading SDK'
    });
    assert.deepEqual(
      tracker.handleEvent({
        event: 'progress',
        phase: 'download',
        title: 'Downloading',
        bytesRead: 256,
        totalBytes: 1024,
        percent: 25
      }),
      { message: 'Downloading (256 B / 1.0 KB — 25%)', increment: 25 }
    );
    // Repeated or lower percent in a multi-archive install must not produce negative increment
    assert.deepEqual(
      tracker.handleEvent({
        event: 'progress',
        phase: 'download',
        title: 'Downloading',
        bytesRead: 100,
        totalBytes: 1000,
        percent: 10
      }),
      { message: 'Downloading (100 B / 1000 B — 10%)' }
    );
    // Unknown total bytes falls back to byte-only caption without increment
    assert.deepEqual(
      tracker.handleEvent({
        event: 'progress',
        phase: 'download',
        title: 'Downloading',
        bytesRead: 2048,
        totalBytes: 0,
        percent: null
      }),
      { message: 'Downloading (2.0 KB)' }
    );
    assert.equal(tracker.handleEvent({ event: 'log', level: 'info', message: 'Verified' }), undefined);
    assert.deepEqual(tracker.logs, [{ level: 'info', message: 'Verified' }]);
    assert.deepEqual(tracker.handleEvent({ event: 'done', success: true }), { increment: 75 });
    // Calling done when already at 100% emits no extra increment
    assert.equal(tracker.handleEvent({ event: 'done', success: true }), undefined);

    const errTracker = new ProgressStreamTracker();
    assert.equal(
      errTracker.handleEvent({ event: 'error', success: false, exitCode: 1, error: 'failed' }),
      undefined
    );
    assert.equal(errTracker.errorEvent?.error, 'failed');
  });

  it('resolves stream outcomes across cancellation, errors and exit codes', () => {
    const tracker = new ProgressStreamTracker();
    assert.deepEqual(resolveStreamOutcome(tracker, null, '', null, true, 'nik sdk update'), {
      kind: 'cancelled'
    });

    tracker.handleEvent({ event: 'error', success: false, exitCode: 2, error: 'invalid flag' });
    assert.deepEqual(resolveStreamOutcome(tracker, 2, 'noise', null, false, 'nik sdk update'), {
      kind: 'error',
      message: 'invalid flag',
      exitCode: 2
    });

    const spawnErrTracker = new ProgressStreamTracker();
    assert.deepEqual(
      resolveStreamOutcome(spawnErrTracker, null, '', new Error('ENOENT'), false, 'nik sdk update'),
      { kind: 'error', message: 'ENOENT' }
    );

    const okTracker = new ProgressStreamTracker();
    assert.deepEqual(resolveStreamOutcome(okTracker, 0, '', null, false, 'nik pkg fetch'), {
      kind: 'ok'
    });
    okTracker.handleEvent({ event: 'done', success: true });
    assert.deepEqual(resolveStreamOutcome(okTracker, 0, '', null, false, 'nik pkg fetch'), {
      kind: 'ok',
      done: { event: 'done', success: true }
    });

    assert.deepEqual(resolveStreamOutcome(spawnErrTracker, 1, ' boom \n', null, false, 'nik pkg fetch'), {
      kind: 'error',
      message: 'boom',
      exitCode: 1
    });
    assert.deepEqual(resolveStreamOutcome(spawnErrTracker, null, '', null, false, 'nik pkg fetch'), {
      kind: 'error',
      message: 'nik pkg fetch exited with code unknown.'
    });
  });

  it('summarizes done messages for sdk and pkg operations', () => {
    assert.equal(
      summarizeDoneMessage('sdk-install', {
        event: 'done',
        success: true,
        compilers: [{ id: 'fpc-3.3.1' }]
      }),
      'Installed Compiler: fpc-3.3.1.'
    );
    assert.equal(
      summarizeDoneMessage('sdk-install', {
        event: 'done',
        success: true,
        compilers: [{ id: 'fpc-3.3.1' }],
        targetUnits: [{ id: 't1' }],
        crossTools: [{ id: 'ct1' }]
      }),
      'Installed Compiler: fpc-3.3.1 (+2 SDK component(s)).'
    );
    assert.equal(
      summarizeDoneMessage('sdk-install', {
        event: 'done',
        success: true,
        targetUnits: [{ id: 't1' }]
      }),
      'Installed 1 SDK component(s).'
    );
    assert.equal(summarizeDoneMessage('sdk-install'), 'SDK installation completed.');

    assert.equal(
      summarizeDoneMessage('sdk-update', {
        event: 'done',
        success: true,
        updatedCount: 1,
        upToDateCount: 2
      }),
      'Updated 1 compiler(s) (2 already up to date).'
    );
    assert.equal(
      summarizeDoneMessage('sdk-update', {
        event: 'done',
        success: true,
        updatedCount: 0,
        upToDateCount: 2
      }),
      'All 2 installed compiler(s) are already up to date.'
    );
    assert.equal(summarizeDoneMessage('sdk-update'), 'No installed compilers matched for update.');

    assert.equal(
      summarizeDoneMessage('pkg-fetch', { event: 'done', success: true, packages: [], lockUpdated: false }),
      'No dependencies declared in nik.yaml.'
    );
    assert.equal(
      summarizeDoneMessage('pkg-fetch', { event: 'done', success: true, packages: [{}], lockUpdated: true }),
      'Fetched 1 package(s) and updated nik.lock.'
    );
    assert.equal(
      summarizeDoneMessage('pkg-fetch', { event: 'done', success: true, packages: [{}], lockUpdated: false }),
      'Verified 1 package(s) up to date.'
    );

    assert.equal(summarizeDoneMessage('pkg-update'), 'No dependencies declared in nik.yaml.');
    assert.equal(
      summarizeDoneMessage('pkg-update', { event: 'done', success: true, packages: [{}], lockUpdated: true }),
      'Updated nik.lock (1 package(s) resolved).'
    );
    assert.equal(
      summarizeDoneMessage('pkg-update', { event: 'done', success: true, packages: [{}], lockUpdated: false }),
      'All locked packages already match the latest compatible versions.'
    );
  });
});
