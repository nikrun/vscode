import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestStreamEvent } from './cli';
import type { CoverageReport } from './testCoverage';
import { testIdKey } from './testPlan';
import { formatDiagnostics, RunSink, TestMessageData, TestRunTracker } from './testRunState';

interface Item {
  readonly id: string;
}

/** Records every sink call as a line, e.g. `passed U.T.A 5` or `errored U.T.B Build failed.`. */
class RecordingSink implements RunSink<Item> {
  public readonly calls: string[] = [];
  public readonly messages: TestMessageData[] = [];
  public readonly coverages: CoverageReport[] = [];

  started(item: Item): void {
    this.calls.push(`started ${item.id}`);
  }
  passed(item: Item, durationMs?: number): void {
    this.calls.push(`passed ${item.id} ${durationMs}`);
  }
  failed(item: Item, message: TestMessageData, durationMs?: number): void {
    this.messages.push(message);
    this.calls.push(`failed ${item.id} ${message.text} ${durationMs}`);
  }
  errored(item: Item, message: TestMessageData, durationMs?: number): void {
    this.messages.push(message);
    this.calls.push(`errored ${item.id} ${message.text} ${durationMs}`);
  }
  skipped(item: Item): void {
    this.calls.push(`skipped ${item.id}`);
  }
  output(text: string, item?: Item): void {
    this.calls.push(`output${item ? `[${item.id}]` : ''} ${text}`);
  }
  coverage(report: CoverageReport): void {
    this.coverages.push(report);
  }
}

function setup(...ids: string[]) {
  const leaves = new Map<string, Item>(ids.map((id) => [testIdKey(id), { id }]));
  const sink = new RecordingSink();
  const tracker = new TestRunTracker(leaves, sink);
  const feed = (...events: TestStreamEvent[]): void => events.forEach((ev) => tracker.handle(ev));
  return { sink, tracker, feed };
}

const ok = { exitCode: 0, stderr: '', cancelled: false };
const okBuild: TestStreamEvent = { event: 'build', success: true, durationMs: 10, diagnostics: [] };
const okSummary: TestStreamEvent = { event: 'summary', success: true, exitCode: 0, leaks: { unfreedBlocks: 0 } };

describe('TestRunTracker', () => {
  it('reports start, pass, failure, error and ignore per leaf', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.B', 'U.T.C', 'U.T.D');
    feed(
      okBuild,
      { event: 'start', id: 'U.T.A' },
      { event: 'output', id: 'U.T.A', text: 'hello\n' },
      { event: 'output', text: 'global\n' },
      { event: 'output', id: 'Other.T.X', text: 'unknown id\n' },
      { event: 'pass', id: 'U.T.A', durationMs: 5 },
      { event: 'fail', id: 'U.T.B', kind: 'failure', message: 'expected 1', exception: 'EAssertionFailed', file: '/src/u.pas', line: 12, durationMs: 7 },
      { event: 'fail', id: 'U.T.C', kind: 'error', durationMs: 1 },
      { event: 'ignore', id: 'U.T.D', message: 'not on this OS' },
      { event: 'summary', success: false, exitCode: 1, leaks: { unfreedBlocks: 0 } }
    );
    assert.equal(tracker.finish({ exitCode: 1, stderr: '', cancelled: false }), undefined);
    assert.deepEqual(sink.calls, [
      'started U.T.A',
      'output[U.T.A] hello\n',
      'output global\n',
      'output unknown id\n',
      'passed U.T.A 5',
      'failed U.T.B EAssertionFailed: expected 1 7',
      'errored U.T.C Test failed 1',
      'skipped U.T.D',
      'output[U.T.D] U.T.D: ignored: not on this OS\n'
    ]);
    assert.deepEqual(sink.messages[0], { text: 'EAssertionFailed: expected 1', file: '/src/u.pas', line: 12 });
    assert.deepEqual(sink.messages[1], { text: 'Test failed' });
  });

  it('matches stream ids to listed ids without regard to letter case', () => {
    const { sink, tracker, feed } = setup('Pascaline.Term.Test.TTermTests.Width');
    feed(okBuild, { event: 'pass', id: 'PASCALINE.TERM.TEST.TTERMTESTS.WIDTH' }, okSummary);
    tracker.finish(ok);
    assert.deepEqual(sink.calls, ['passed Pascaline.Term.Test.TTermTests.Width undefined']);
  });

  it('ignores events for unknown leaves and repeated results', () => {
    const { sink, tracker, feed } = setup('U.T.A');
    feed(
      okBuild,
      { event: 'start', id: 'X.Y.Z' },
      { event: 'pass', id: 'X.Y.Z' },
      { event: 'fail', id: 'X.Y.Z' },
      { event: 'ignore', id: 'X.Y.Z' },
      { event: 'pass', id: 'U.T.A' },
      { event: 'start', id: 'U.T.A' },
      { event: 'fail', id: 'U.T.A' },
      { event: 'ignore', id: 'U.T.A' },
      okSummary
    );
    tracker.finish(ok);
    assert.deepEqual(sink.calls, ['passed U.T.A undefined']);
  });

  it('skips leaves the CLI did not run when it reports success (stale list)', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.Gone');
    feed(okBuild, { event: 'pass', id: 'U.T.A' }, okSummary);
    assert.equal(tracker.finish(ok), undefined);
    assert.deepEqual(sink.calls, ['passed U.T.A undefined', 'skipped U.T.Gone']);
  });

  it('errors leaves that did not run when the CLI reports failure (they used to be skipped)', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.B');
    feed(okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'summary', success: false, exitCode: 1 });
    assert.equal(tracker.finish({ exitCode: 1, stderr: '', cancelled: false }), undefined);
    const reason = 'Test did not run (nik test failed with exit code 1).';
    assert.deepEqual(sink.calls, ['passed U.T.A undefined', `output ${reason}\n`, `errored U.T.B ${reason} undefined`]);
  });

  it('falls back to the process exit code when the summary has none', () => {
    const { sink, tracker, feed } = setup('U.T.B');
    feed(okBuild, { event: 'summary', success: false });
    tracker.finish({ exitCode: 9, stderr: '', cancelled: false });
    assert.deepEqual(sink.calls.at(-1), 'errored U.T.B Test did not run (nik test failed with exit code 9). undefined');
  });

  it('reports a failed run with all tests green as a run failure (runner exit, timeout)', () => {
    const { sink, tracker, feed } = setup('U.T.A');
    feed(okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'summary', success: false, exitCode: 1, leaks: { unfreedBlocks: 0 } });
    const failure = tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.equal(failure, 'nik test reported a failed run (exit code 1).');
    assert.deepEqual(sink.calls, ['passed U.T.A undefined', `output ${failure}\n`]);
  });

  it('uses the process exit code for a run failure when the summary has none', () => {
    const { tracker, feed } = setup('U.T.A');
    feed(okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'summary', success: false });
    assert.equal(tracker.finish({ exitCode: 4, stderr: '', cancelled: false }), 'nik test reported a failed run (exit code 4).');
  });

  it('reports a counted leak as a run failure instead of blaming the first unit', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'V.T.B');
    feed(
      okBuild,
      { event: 'pass', id: 'U.T.A' },
      { event: 'pass', id: 'V.T.B' },
      { event: 'summary', success: false, exitCode: 1, leaks: { unfreedBlocks: 3 } }
    );
    const failure = tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.equal(failure, 'Memory leak detected: 3 unfreed memory block(s) (heaptrc).');
    assert.deepEqual(sink.calls, ['passed U.T.A undefined', 'passed V.T.B undefined', `output ${failure}\n`]);
  });

  it('only mentions a leak the CLI did not count, and one next to failing tests', () => {
    const notCounted = setup('U.T.A');
    notCounted.feed(okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'summary', success: true, exitCode: 0, leaks: { unfreedBlocks: 2 } });
    assert.equal(notCounted.tracker.finish(ok), undefined);
    assert.equal(notCounted.sink.calls.at(-1), 'output Memory leak detected: 2 unfreed memory block(s) (heaptrc).\n');

    const withFailure = setup('U.T.A');
    withFailure.feed(okBuild, { event: 'fail', id: 'U.T.A' }, { event: 'summary', success: false, exitCode: 1, leaks: { unfreedBlocks: 1 } });
    assert.equal(withFailure.tracker.finish({ exitCode: 1, stderr: '', cancelled: false }), undefined);
    assert.equal(withFailure.sink.calls.at(-1), 'output Memory leak detected: 1 unfreed memory block(s) (heaptrc).\n');
  });

  it('errors all leaves with the diagnostics when the build fails', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.B');
    feed(
      {
        event: 'build',
        success: false,
        diagnostics: [
          { file: '/src/u.pas', line: 3, column: 5, severity: 'error', code: 3001, message: 'Identifier not found' },
          { file: '/src/u.pas', line: 4, column: 1, severity: 'warning', code: 5025, message: 'unused' }
        ]
      },
      { event: 'summary', success: false, exitCode: 1 }
    );
    assert.equal(tracker.finish({ exitCode: 1, stderr: '', cancelled: false }), undefined);
    const reason = 'Build failed:\n/src/u.pas(3,5): error: Identifier not found';
    assert.deepEqual(sink.calls, [`output ${reason}\n`, `errored U.T.A ${reason} undefined`, `errored U.T.B ${reason} undefined`]);
  });

  it('says only "Build failed." when the build fails without parsed diagnostics', () => {
    const { sink, tracker, feed } = setup('U.T.A');
    feed({ event: 'build', success: false }, { event: 'summary', success: false, exitCode: 1 });
    tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.deepEqual(sink.calls.at(-1), 'errored U.T.A Build failed. undefined');
  });

  it('reports a preflight error as such, not as "Build failed" (filter without match)', () => {
    const { sink, tracker, feed } = setup('U.T.A');
    feed(
      {
        event: 'build',
        success: false,
        diagnostics: [{ file: null, line: 0, column: 0, severity: 'error', code: 0, message: 'No tests match the given filter.' }]
      },
      { event: 'summary', success: false, exitCode: 2, error: 'No tests match the given filter.' }
    );
    tracker.finish({ exitCode: 2, stderr: '', cancelled: false });
    const reason = 'nik test: No tests match the given filter.';
    assert.deepEqual(sink.calls, [`output ${reason}\n`, `errored U.T.A ${reason} undefined`]);
  });

  it('keeps passed tests green when a second build event fails after the tests ran', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.B');
    feed(
      okBuild,
      { event: 'pass', id: 'U.T.A' },
      { event: 'build', success: false, diagnostics: [{ file: null, line: 0, column: 0, severity: 'error', code: 0, message: 'runner gone' }] },
      { event: 'summary', success: false, exitCode: 1, error: 'runner gone' }
    );
    tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.deepEqual(sink.calls, [
      'passed U.T.A undefined',
      'output nik test: runner gone\n',
      'errored U.T.B nik test: runner gone undefined'
    ]);
  });

  it('returns a preflight error as run failure when no leaf can show it', () => {
    const { sink, tracker, feed } = setup();
    feed({ event: 'build', success: false }, { event: 'summary', success: false, exitCode: 2, error: 'SDK 3.2.2 is not installed.' });
    assert.equal(tracker.finish({ exitCode: 2, stderr: '', cancelled: false }), 'nik test: SDK 3.2.2 is not installed.');
    assert.deepEqual(sink.calls, ['output nik test: SDK 3.2.2 is not installed.\n']);
  });

  it('errors leaves with stderr when nik ends without a summary', () => {
    const { sink, tracker, feed } = setup('U.T.A');
    feed(okBuild);
    assert.equal(tracker.finish({ exitCode: 2, stderr: 'error: unknown option --x\n', cancelled: false }), undefined);
    assert.deepEqual(sink.calls, [
      'output error: unknown option --x\n',
      'errored U.T.A error: unknown option --x undefined'
    ]);
  });

  it('names the exit code when nik ends without summary and stderr', () => {
    const { sink, tracker } = setup('U.T.A');
    tracker.finish({ exitCode: null, stderr: '  ', cancelled: false });
    const reason = 'nik test terminated unexpectedly (exit code null).';
    assert.deepEqual(sink.calls, [`output ${reason}\n`, `errored U.T.A ${reason} undefined`]);
  });

  it('settles nothing after a cancellation, but still shows stderr', () => {
    const { sink, tracker, feed } = setup('U.T.A', 'U.T.B');
    feed(okBuild, { event: 'pass', id: 'U.T.A' });
    assert.equal(tracker.finish({ exitCode: null, stderr: 'killed', cancelled: true }), undefined);
    assert.deepEqual(sink.calls, ['passed U.T.A undefined', 'output killed\n']);
  });

  it('runs green without a run failure for an empty successful run', () => {
    const { sink, tracker, feed } = setup();
    feed(okBuild, okSummary);
    assert.equal(tracker.finish(ok), undefined);
    assert.deepEqual(sink.calls, []);
  });

  it('tells after finish whether the run stopped before or between its tests', () => {
    const failedBuild = setup('U.T.A');
    failedBuild.feed({ event: 'build', success: false }, { event: 'summary', success: false, exitCode: 1 });
    assert.equal(failedBuild.tracker.haltReason, undefined);
    failedBuild.tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.equal(failedBuild.tracker.haltReason, 'Build failed.');

    const crashed = setup('U.T.A');
    crashed.feed(okBuild);
    crashed.tracker.finish({ exitCode: 3, stderr: '', cancelled: false });
    assert.equal(crashed.tracker.haltReason, 'nik test terminated unexpectedly (exit code 3).');

    const failedTest = setup('U.T.A');
    failedTest.feed(okBuild, { event: 'fail', id: 'U.T.A' }, { event: 'summary', success: false, exitCode: 1 });
    failedTest.tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.equal(failedTest.tracker.haltReason, undefined);

    const cancelled = setup('U.T.A');
    cancelled.tracker.finish({ exitCode: null, stderr: '', cancelled: true });
    assert.equal(cancelled.tracker.haltReason, undefined);
  });

  it('forwards expected/actual diffs, stack traces and coverage events', () => {
    const { sink, tracker, feed } = setup('U.T.Diff');
    const cov: CoverageReport = { statements: { covered: 1, total: 2 }, files: [] };
    feed(
      okBuild,
      {
        event: 'fail',
        id: 'U.T.Diff',
        kind: 'failure',
        message: 'expected: <1> but was: <2>',
        exception: 'EAssertionFailedError',
        file: '/src/u.pas',
        line: 9,
        expected: '1',
        actual: '2',
        stackTrace: [{ label: 'TTest.Diff', file: '/src/u.pas', line: 9 }]
      },
      { event: 'coverage', coverage: cov },
      { event: 'summary', success: false, exitCode: 1 }
    );
    tracker.finish({ exitCode: 1, stderr: '', cancelled: false });
    assert.deepEqual(sink.messages[0], {
      text: 'EAssertionFailedError: expected: <1> but was: <2>',
      file: '/src/u.pas',
      line: 9,
      expected: '1',
      actual: '2',
      stackTrace: [{ label: 'TTest.Diff', file: '/src/u.pas', line: 9 }]
    });
    assert.deepEqual(sink.coverages, [cov]);
  });
});

describe('formatDiagnostics', () => {
  it('keeps errors and fatals, with location when known', () => {
    assert.equal(
      formatDiagnostics([
        { file: null, line: 0, column: 0, severity: 'fatal', code: 0, message: 'Compilation aborted' },
        { file: 'a.pas', line: 1, column: 2, severity: 'hint', code: 5023, message: 'unused unit' }
      ]),
      'fatal: Compilation aborted'
    );
    assert.equal(formatDiagnostics(undefined), '');
    assert.equal(formatDiagnostics([]), '');
  });
});
