/**
 * Debugging tests from the Test Explorer, kept free of the `vscode` API.
 *
 * `nik test --no-run --json` builds the test runner and names it in `build.binaryPath`. The
 * extension starts that runner under `nik dap` (with `--ids-file` for a selection) and reads the
 * runner's own report from the debug output: one `@@nik-test {...}` line per test event (see
 * internal-notes/specs/nik-test.md §3). This module interprets the build response, writes the
 * selection file, and turns the runner lines into the events of `nik test --json-stream`, so the
 * Test Explorer settles the tests of a debug run like those of a normal run.
 */
import { NikDebugType } from './dapConfig';
import type { TestBuildDiagnostic, TestStackFrameItem, TestStreamEvent } from './cli';
import { errorMessage } from './nikJson';
import { formatDiagnostics } from './testRunState';

/** The prefix of the event lines the test runner prints. */
export const RunnerEventPrefix = '@@nik-test ';

/** The launch configuration key that ties a debug session to its Test Explorer run. */
export const TestRunKey = 'nikTestRun';

export type RunnerBuild =
  | { readonly ok: true; readonly binaryPath: string; readonly projectDir: string | undefined }
  | { readonly ok: false; readonly message: string };

interface RawTestBuild {
  readonly success?: unknown;
  readonly exitCode?: unknown;
  readonly error?: unknown;
  readonly project?: { readonly projectDir?: unknown };
  readonly build?: { readonly success?: unknown; readonly binaryPath?: unknown; readonly diagnostics?: unknown };
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/** Interprets the output of `nik test --no-run --json`. */
export function parseRunnerBuild(stdout: string, stderr: string, runError: Error | null, command: string): RunnerBuild {
  const out = stdout.trim();
  if (out.length === 0) {
    return { ok: false, message: stderr.trim() || runError?.message || `'${command}' printed no JSON.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch (err) {
    return { ok: false, message: `Failed to parse JSON from '${command}': ${stderr.trim() || errorMessage(err)}` };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, message: `'${command}' printed JSON that is not an object.` };
  }
  const res = parsed as RawTestBuild;
  if (res.success === false || res.build?.success === false) {
    const diagnostics = Array.isArray(res.build?.diagnostics) ? (res.build?.diagnostics as TestBuildDiagnostic[]) : [];
    const text = formatDiagnostics(diagnostics);
    const exitCode = typeof res.exitCode === 'number' ? ` (exit code ${res.exitCode})` : '';
    return {
      ok: false,
      message: nonEmpty(res.error) ?? (text.length > 0 ? `Build failed:\n${text}` : `'${command}' failed${exitCode}.`)
    };
  }
  const binaryPath = nonEmpty(res.build?.binaryPath);
  if (!binaryPath) {
    return {
      ok: false,
      message: `'${command}' did not name the test runner (build.binaryPath): update nik to debug tests.`
    };
  }
  return { ok: true, binaryPath, projectDir: nonEmpty(res.project?.projectDir) };
}

/** The selection file of the runner: one lower-case test id per line. */
export function runnerIdsFileContent(ids: Iterable<string>): string {
  return Array.from(ids, (id) => `${id.toLowerCase()}\n`).join('');
}

export interface TestDebugLaunch {
  readonly runner: string;
  readonly projectDir: string;
  readonly manifest?: string;
  readonly profile: string;
  /** The selection file; undefined runs every test. */
  readonly idsFile?: string;
  readonly runId: string;
  readonly label: string;
}

/** The `nik` launch configuration that debugs the test runner. */
export function testDebugConfiguration(launch: TestDebugLaunch): Record<string, unknown> {
  return {
    type: NikDebugType,
    request: 'launch',
    name: `Debug ${launch.label}`,
    program: launch.runner,
    cwd: launch.projectDir,
    args: launch.idsFile ? ['--ids-file', launch.idsFile] : [],
    profile: launch.profile,
    ...(launch.manifest ? { manifest: launch.manifest } : {}),
    buildBeforeLaunch: false,
    console: 'internalConsole',
    [TestRunKey]: launch.runId
  };
}

/** The summary of a debug run: the runner exits with 1 when a selected test failed. */
export function runnerSummary(exitCode: number): TestStreamEvent {
  return { event: 'summary', success: exitCode === 0, exitCode };
}

interface RawRunnerStackFrame {
  readonly symbol?: unknown;
  readonly file?: unknown;
  readonly unit?: unknown;
  readonly line?: unknown;
  readonly address?: unknown;
}

interface RawRunnerEvent {
  readonly event?: unknown;
  readonly unit?: unknown;
  readonly class?: unknown;
  readonly method?: unknown;
  readonly kind?: unknown;
  readonly message?: unknown;
  readonly exception?: unknown;
  readonly sourceFile?: unknown;
  readonly line?: unknown;
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly stack?: unknown;
  readonly durationMs?: unknown;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/**
 * Turns the debug output of the test runner into `nik test --json-stream` events. Output arrives in
 * chunks that may split lines; `push` keeps the incomplete rest until the next chunk or `end`.
 * Text between the start and the result of a test belongs to that test, other text to the run.
 * `resolveFile` maps the source file of a failure (as the runner names it) to a file to show.
 */
export class RunnerOutputParser {
  private rest = '';
  private current: string | undefined;

  constructor(
    private readonly onEvent: (event: TestStreamEvent) => void,
    private readonly resolveFile: (sourceFile: string, id: string) => string | undefined
  ) {}

  public push(text: string): void {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() as string; // split always returns at least one element
    for (const line of lines) {
      this.line(line.replace(/\r$/, ''));
    }
  }

  public end(): void {
    if (this.rest.length > 0) {
      const last = this.rest;
      this.rest = '';
      this.line(last.replace(/\r$/, ''));
    }
  }

  private line(text: string): void {
    const event = text.startsWith(RunnerEventPrefix) ? this.runnerEvent(text.slice(RunnerEventPrefix.length)) : undefined;
    if (event) {
      this.onEvent(event);
    } else {
      this.onEvent(this.current ? { event: 'output', id: this.current, text: `${text}\n` } : { event: 'output', text: `${text}\n` });
    }
  }

  private runnerEvent(json: string): TestStreamEvent | undefined {
    let raw: RawRunnerEvent;
    try {
      raw = JSON.parse(json) as RawRunnerEvent;
    } catch {
      return undefined;
    }
    if (typeof raw !== 'object' || raw === null) {
      return undefined;
    }
    const id = `${str(raw.unit)}.${str(raw.class)}.${str(raw.method)}`;
    switch (raw.event) {
      case 'start':
        this.current = id;
        return { event: 'start', id };
      case 'pass':
        this.current = undefined;
        return { event: 'pass', id, durationMs: num(raw.durationMs) };
      case 'fail': {
        this.current = undefined;
        const sourceFile = str(raw.sourceFile);
        const line = num(raw.line) ?? 0;
        const file = sourceFile.length > 0 ? this.resolveFile(sourceFile, id) : undefined;
        const hasDiff = typeof raw.expected === 'string' && typeof raw.actual === 'string';
        const stackTrace = this.parseStack(raw.stack, id);
        return {
          event: 'fail',
          id,
          kind: raw.kind === 'error' ? 'error' : 'failure',
          message: str(raw.message),
          exception: str(raw.exception),
          ...(file ? { file, line: line > 0 ? line : undefined } : {}),
          ...(hasDiff ? { expected: raw.expected as string, actual: raw.actual as string } : {}),
          ...(stackTrace.length > 0 ? { stackTrace } : {}),
          durationMs: num(raw.durationMs)
        };
      }
      case 'ignore':
        this.current = undefined;
        return { event: 'ignore', id, message: str(raw.message) };
      default:
        return undefined;
    }
  }

  private parseStack(rawStack: unknown, id: string): TestStackFrameItem[] {
    if (!Array.isArray(rawStack)) {
      return [];
    }
    const frames: TestStackFrameItem[] = [];
    for (const item of rawStack) {
      if (typeof item !== 'object' || item === null) {
        continue;
      }
      const f = item as RawRunnerStackFrame;
      const symbol = str(f.symbol);
      const address = str(f.address);
      const rawFile = str(f.file);
      const unit = str(f.unit);
      const line = num(f.line) ?? 0;
      const resolved = rawFile.length > 0 ? this.resolveFile(rawFile, id) : undefined;
      const label = symbol || address || '<frame>';
      frames.push({
        label,
        ...(symbol ? { symbol } : {}),
        ...(unit ? { unit } : {}),
        ...(resolved ? { file: resolved } : {}),
        ...(line > 0 ? { line } : {})
      });
    }
    return frames;
  }
}
