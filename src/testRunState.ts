/**
 * Applies the events of `nik test --json-stream` to the leaves of a test run.
 * Kept free of the `vscode` API: results go to a `RunSink`, which the Test Explorer adapts.
 *
 * Stream contract (nik CLI): one `build` event first, test events, one `summary` event last.
 * A failure before the tests run (bad filter, missing SDK, runner setup) arrives as a `build`
 * event with `success: false` followed by a `summary` with `error`; it may come after a
 * successful `build` event. `summary.success` is the CLI's verdict on the whole run: false also
 * for tests that did not run, a non-zero runner exit, a timeout or a counted memory leak.
 */
import type { TestBuildDiagnostic, TestStackFrameItem, TestStreamEvent } from './cli';
import type { CoverageReport } from './testCoverage';
import { testIdKey } from './testPlan';

export interface TestMessageData {
  readonly text: string;
  readonly file?: string;
  readonly line?: number;
  readonly expected?: string;
  readonly actual?: string;
  readonly stackTrace?: readonly TestStackFrameItem[];
}

export interface RunSink<T> {
  started(item: T): void;
  passed(item: T, durationMs?: number): void;
  failed(item: T, message: TestMessageData, durationMs?: number): void;
  errored(item: T, message: TestMessageData, durationMs?: number): void;
  skipped(item: T): void;
  /** Output text with `\n` line ends; attached to `item` when given. */
  output(text: string, item?: T): void;
  /** Coverage report emitted before `summary` on `nik test --coverage --json-stream`. */
  coverage?(report: CoverageReport): void;
}

export interface RunEnd {
  /** Exit code of `nik`, null when it was killed or did not start. */
  readonly exitCode: number | null;
  /** Everything `nik` wrote to stderr, plus a start error if any. */
  readonly stderr: string;
  readonly cancelled: boolean;
}

export function formatDiagnostics(diagnostics: readonly TestBuildDiagnostic[] | undefined): string {
  return (diagnostics ?? [])
    .filter((d) => d.severity === 'error' || d.severity === 'fatal')
    .map((d) => `${d.file ? `${d.file}(${d.line},${d.column}): ` : ''}${d.severity}: ${d.message}`)
    .join('\n');
}

type SummaryEvent = Extract<TestStreamEvent, { event: 'summary' }>;
type FailEvent = Extract<TestStreamEvent, { event: 'fail' }>;

export class TestRunTracker<T extends { readonly id: string }> {
  private readonly done = new Set<string>();
  private buildFailed = false;
  private buildText = '';
  private summary: SummaryEvent | undefined;
  private testsFailed = false;
  private halted: string | undefined;

  constructor(
    private readonly leaves: ReadonlyMap<string, T>,
    private readonly sink: RunSink<T>
  ) {}

  /**
   * Set by `finish` when the run stopped before or between its tests (build failure, preflight
   * error, `nik` crash): the reason, which the leaves without a result were errored with.
   */
  public get haltReason(): string | undefined {
    return this.halted;
  }

  public handle(ev: TestStreamEvent): void {
    switch (ev.event) {
      case 'build':
        if (!ev.success) {
          this.buildFailed = true;
          this.buildText = formatDiagnostics(ev.diagnostics);
        }
        break;
      case 'start': {
        const item = this.pending(ev.id);
        if (item) {
          this.sink.started(item);
        }
        break;
      }
      case 'output':
        this.sink.output(ev.text, ev.id ? this.leaves.get(testIdKey(ev.id)) : undefined);
        break;
      case 'pass': {
        const item = this.pending(ev.id);
        if (item) {
          this.sink.passed(item, ev.durationMs);
          this.done.add(item.id);
        }
        break;
      }
      case 'fail': {
        const item = this.pending(ev.id);
        if (item) {
          this.fail(item, ev);
          this.done.add(item.id);
          this.testsFailed = true;
        }
        break;
      }
      case 'ignore': {
        const item = this.pending(ev.id);
        if (item) {
          this.sink.skipped(item);
          this.done.add(item.id);
          if (ev.message) {
            this.sink.output(`${ev.id}: ignored: ${ev.message}\n`, item);
          }
        }
        break;
      }
      case 'coverage':
        this.sink.coverage?.(ev.coverage);
        break;
      case 'summary':
        this.summary = ev;
        break;
    }
  }

  /**
   * Settles every leaf without a result and returns a message when the run as a whole failed
   * although no single test shows it (memory leak, runner exit, timeout), else undefined.
   */
  public finish(end: RunEnd): string | undefined {
    const stderr = end.stderr.trim();
    if (stderr.length > 0) {
      this.sink.output(`${stderr}\n`);
    }
    if (end.cancelled) {
      return undefined;
    }

    const summary = this.summary;
    // Without a summary there is always a stop reason, so `summary` is set wherever it is undefined.
    const reason = this.stopReason(summary, stderr, end.exitCode);
    this.halted = reason;
    if (reason !== undefined && reason !== stderr) {
      this.sink.output(`${reason}\n`); // stderr is already in the output
    }

    const unfinished = Array.from(this.leaves.values()).filter((leaf) => !this.done.has(leaf.id));
    if (unfinished.length > 0) {
      let why = reason;
      if (why === undefined && !summary!.success) {
        why = `Test did not run (nik test failed with exit code ${summary!.exitCode ?? end.exitCode}).`;
        this.sink.output(`${why}\n`);
      }
      for (const leaf of unfinished) {
        if (why === undefined) {
          this.sink.skipped(leaf); // the CLI ran everything it selected: the list was stale
        } else {
          this.sink.errored(leaf, { text: why });
        }
      }
    }

    const leaked = summary?.leaks?.unfreedBlocks ?? 0;
    const leakText = `Memory leak detected: ${leaked} unfreed memory block(s) (heaptrc).`;
    if (unfinished.length === 0 && !this.testsFailed) {
      if (reason !== undefined) {
        return reason;
      }
      if (!summary!.success) {
        const text =
          leaked > 0 ? leakText : `nik test reported a failed run (exit code ${summary!.exitCode ?? end.exitCode}).`;
        this.sink.output(`${text}\n`);
        return text;
      }
    }
    if (leaked > 0) {
      this.sink.output(`${leakText}\n`);
    }
    return undefined;
  }

  private pending(id: string): T | undefined {
    const item = this.leaves.get(testIdKey(id));
    return item && !this.done.has(item.id) ? item : undefined;
  }

  private fail(item: T, ev: FailEvent): void {
    const text = [ev.exception, ev.message].filter((s) => s && s.length > 0).join(': ') || 'Test failed';
    const hasDiff = typeof ev.expected === 'string' && typeof ev.actual === 'string';
    const message: TestMessageData = {
      text,
      ...(ev.file ? { file: ev.file, line: ev.line } : {}),
      ...(hasDiff ? { expected: ev.expected, actual: ev.actual } : {}),
      ...(ev.stackTrace && ev.stackTrace.length > 0 ? { stackTrace: ev.stackTrace } : {})
    };
    if (ev.kind === 'error') {
      this.sink.errored(item, message, ev.durationMs);
    } else {
      this.sink.failed(item, message, ev.durationMs);
    }
  }

  /** Why the run stopped before or between the tests (preflight error, build, crash), if it did. */
  private stopReason(summary: SummaryEvent | undefined, stderr: string, exitCode: number | null): string | undefined {
    if (summary?.error) {
      return `nik test: ${summary.error}`;
    }
    if (this.buildFailed) {
      return this.buildText.length > 0 ? `Build failed:\n${this.buildText}` : 'Build failed.';
    }
    if (!summary) {
      return stderr || `nik test terminated unexpectedly (exit code ${exitCode}).`;
    }
    return undefined;
  }
}
