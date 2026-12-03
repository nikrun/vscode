/**
 * Splits a Test Explorer run into several `nik test` runs when its filters would not fit on one
 * command line, and runs them one after the other into the same result. Kept free of the `vscode` API.
 *
 * A run with many single-test exclusions passes one filter per test that takes part (see
 * testPlan.ts). On Windows a command line holds at most 32767 characters (CreateProcess), so such a
 * run could fail to start. `nik test` reads its filters only from the command line, so the filters
 * are split into groups that each fit, and every group gets its own `nik test` run. Each run builds
 * the test runner again; its units come from the build cache, so only the runner program is
 * compiled. `--clean` belongs to the first run only.
 */
import type { TestStreamEvent } from './cli';
import type { PlanNode, TestPlan } from './testPlan';
import { RunEnd, RunSink, TestRunTracker } from './testRunState';

/**
 * The longest command line a run may use. Windows allows 32767 characters, of which the budget
 * leaves a margin; elsewhere the arguments share `ARG_MAX` (1 MiB on macOS, more on Linux) with
 * the environment, of which a fraction suffices.
 */
export function commandLineBudget(platform: string): number {
  return platform === 'win32' ? 30000 : 128 * 1024;
}

/**
 * What `arg` adds to the command line, its separator included. On Windows Node quotes an argument
 * with a space, tab or quote and escapes its quotes and backslashes; the count assumes every
 * backslash is escaped. Elsewhere arguments are UTF-8 strings with a terminating NUL.
 */
export function argumentCost(platform: string, arg: string): number {
  if (platform !== 'win32') {
    return Buffer.byteLength(arg, 'utf8') + 1;
  }
  if (arg.length === 0) {
    return 3; // `""` and a space
  }
  if (!/[ \t"]/.test(arg)) {
    return arg.length + 1;
  }
  let escapes = 0;
  for (const ch of arg) {
    if (ch === '"' || ch === '\\') {
      escapes++;
    }
  }
  return arg.length + escapes + 3; // quotes and a space
}

/** The length of the command line of `argv` (program first), as `argumentCost` counts it. */
export function commandLineLength(platform: string, argv: readonly string[]): number {
  return argv.reduce((sum, arg) => sum + argumentCost(platform, arg), 0);
}

/**
 * Splits `filters` into groups, in their order, so that `command` followed by `--` and one group
 * fits `budget`. A filter too long on its own forms a group of its own. Without filters there is one
 * group without filters: the run of every test.
 */
export function splitFilters(
  platform: string,
  command: readonly string[],
  filters: readonly string[],
  budget = commandLineBudget(platform)
): string[][] {
  if (filters.length === 0) {
    return [[]];
  }
  const base = commandLineLength(platform, [...command, '--']);
  const groups: string[][] = [];
  let group: string[] = [];
  let length = base;
  for (const filter of filters) {
    const cost = argumentCost(platform, filter);
    if (group.length > 0 && length + cost > budget) {
      groups.push(group);
      group = [];
      length = base;
    }
    group.push(filter);
    length += cost;
  }
  groups.push(group);
  return groups;
}

export interface TestRunChunk<T> {
  /** The filters of this `nik test` run; empty for the run of every test. */
  readonly filters: string[];
  /** The leaves the filters select, keyed like `TestPlan.leaves`. */
  readonly leaves: Map<string, T>;
}

/** The `nik test` runs of `plan`; `command` is the command line without filters. */
export function chunkTestRun<T extends PlanNode<T>>(
  plan: TestPlan<T>,
  platform: string,
  command: readonly string[],
  budget = commandLineBudget(platform)
): TestRunChunk<T>[] {
  return splitFilters(platform, command, plan.filters, budget).map((filters) => {
    if (filters.length === 0) {
      return { filters, leaves: new Map(plan.leaves) };
    }
    // The filters are ids of plan nodes, each covering its subtree.
    const ids = new Set(filters);
    const leaves = new Map<string, T>();
    for (const [key, leaf] of plan.leaves) {
      for (let node: T | undefined = leaf; node; node = node.parent) {
        if (ids.has(node.id)) {
          leaves.set(key, leaf);
          break;
        }
      }
    }
    return { filters, leaves };
  });
}

/** Starts `nik test` for `chunk`, passes its events to `onEvent` and resolves with how it ended. */
export type ChunkRunner<T> = (
  chunk: TestRunChunk<T>,
  index: number,
  onEvent: (event: TestStreamEvent) => void
) => Promise<RunEnd>;

/**
 * Runs `chunks` one after the other, each settling its own leaves. A run that stops before or
 * between its tests (build failure, preflight error, `nik` crash) ends the series: the leaves of the
 * runs left out are errored with the same reason. Cancelling ends the series too.
 * Returns the messages of runs that failed without a failing test (see `TestRunTracker.finish`),
 * one per line, or undefined.
 */
export async function runTestChunks<T extends { readonly id: string }>(
  chunks: readonly TestRunChunk<T>[],
  sink: RunSink<T>,
  run: ChunkRunner<T>
): Promise<string | undefined> {
  const failures: string[] = [];
  for (let index = 0; index < chunks.length; index++) {
    const tracker = new TestRunTracker(chunks[index].leaves, sink);
    const end = await run(chunks[index], index, (event) => tracker.handle(event));
    const failure = tracker.finish(end);
    if (failure !== undefined && !failures.includes(failure)) {
      failures.push(failure);
    }
    if (end.cancelled) {
      break;
    }
    const halted = tracker.haltReason;
    if (halted !== undefined) {
      for (const later of chunks.slice(index + 1)) {
        for (const leaf of later.leaves.values()) {
          sink.errored(leaf, { text: halted });
        }
      }
      break;
    }
  }
  return failures.length > 0 ? failures.join('\n') : undefined;
}
