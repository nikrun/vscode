import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestStreamEvent } from './cli';
import {
  argumentCost,
  chunkTestRun,
  commandLineBudget,
  commandLineLength,
  runTestChunks,
  splitFilters,
  TestRunChunk
} from './testChunks';
import { planTestRun, PlanNode, testIdKey } from './testPlan';
import { RunEnd, RunSink, TestMessageData } from './testRunState';

class Node implements PlanNode<Node> {
  public readonly list: Node[] = [];

  public get children(): PlanNode<Node>['children'] {
    const list = this.list;
    return { size: list.length, forEach: (callback) => list.forEach((child) => callback(child)) };
  }

  constructor(
    public readonly id: string,
    public readonly parent: Node | undefined = undefined
  ) {
    parent?.list.push(this);
  }
}

/** One unit with one class of `count` methods named like real test ids (about 50 characters). */
function bigClass(count: number) {
  const unit = new Node('Pascaline.Markdown.Render.Test');
  const cls = new Node('Pascaline.Markdown.Render.Test.TRenderTests', unit);
  const methods: Node[] = [];
  for (let i = 0; i < count; i++) {
    methods.push(new Node(`${cls.id}.RendersCase${String(i).padStart(4, '0')}`, cls));
  }
  return { roots: [unit], unit, cls, methods };
}

const winCommand = [
  'C:\\Users\\someone\\.nikrun\\bin\\nik.exe',
  '--no-color',
  'test',
  '--profile',
  'debug',
  '--clean',
  '--json-stream'
];

describe('command line length', () => {
  it('leaves a margin below the Windows limit and allows more elsewhere', () => {
    assert.equal(commandLineBudget('win32'), 30000);
    assert.ok(commandLineBudget('win32') < 32767);
    assert.equal(commandLineBudget('linux'), 128 * 1024);
    assert.equal(commandLineBudget('darwin'), 128 * 1024);
  });

  it('counts a Windows argument with its quotes, escapes and separator', () => {
    assert.equal(argumentCost('win32', 'U.T.M'), 6);
    assert.equal(argumentCost('win32', ''), 3);
    assert.equal(argumentCost('win32', 'C:\\Program Files\\nik.exe'), 24 + 2 + 3);
    assert.equal(argumentCost('win32', 'say "hi"'), 8 + 2 + 3);
    assert.equal(argumentCost('win32', 'tab\there'), 8 + 3);
  });

  it('counts other arguments as UTF-8 bytes with a terminating NUL', () => {
    assert.equal(argumentCost('linux', 'U.T.M'), 6);
    assert.equal(argumentCost('darwin', 'Größe'), 8);
    assert.equal(argumentCost('linux', ''), 1);
  });

  it('adds up the arguments of a command line', () => {
    assert.equal(commandLineLength('win32', ['nik', 'test']), 4 + 5);
    assert.equal(commandLineLength('linux', []), 0);
  });
});

describe('splitFilters', () => {
  it('keeps the run of every test as one run without filters', () => {
    assert.deepEqual(splitFilters('win32', winCommand, []), [[]]);
  });

  it('keeps filters that fit in one run', () => {
    assert.deepEqual(splitFilters('linux', ['nik', 'test'], ['A', 'B.C']), [['A', 'B.C']]);
  });

  it('splits in order where the next filter would exceed the budget', () => {
    // `nik test --` costs 4 + 5 + 3 = 12; each filter costs 4.
    assert.deepEqual(splitFilters('win32', ['nik', 'test'], ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'], 20), [
      ['AAA', 'BBB'],
      ['CCC', 'DDD'],
      ['EEE']
    ]);
  });

  it('gives a filter too long for the budget a run of its own', () => {
    assert.deepEqual(splitFilters('win32', ['nik', 'test'], ['A', 'LONG-LONG-LONG', 'B'], 20), [['A'], ['LONG-LONG-LONG'], ['B']]);
  });

  it('keeps every run of 2000 excluded single tests below the Windows limit', () => {
    const t = bigClass(4000);
    // Every second method is excluded: one filter per remaining method.
    const plan = planTestRun(t.roots, undefined, t.methods.filter((_, i) => i % 2 === 1));
    assert.equal(plan.filters.length, 2000);
    const single = commandLineLength('win32', [...winCommand, '--', ...plan.filters]);
    assert.ok(single > 32767, `one run would need ${single} characters`);

    const groups = splitFilters('win32', winCommand, plan.filters);
    assert.ok(groups.length > 1);
    for (const group of groups) {
      assert.ok(commandLineLength('win32', [...winCommand, '--', ...group]) <= 30000);
    }
    assert.deepEqual(groups.flat(), plan.filters);
  });
});

describe('chunkTestRun', () => {
  it('gives each run the leaves its filters select', () => {
    const t = bigClass(6);
    const u2 = new Node('U2');
    const tc = new Node('U2.TC', u2);
    const tcM1 = new Node('U2.TC.M1', tc);
    // Excluding M0 leaves filters M1..M5 and U2.
    const plan = planTestRun([t.unit, u2], undefined, [t.methods[0]]);
    assert.deepEqual(plan.filters, [...t.methods.slice(1).map((m) => m.id), 'U2']);

    const command = ['nik', 'test'];
    const budget = commandLineLength('linux', [...command, '--', t.methods[1].id, t.methods[2].id, t.methods[3].id]);
    const chunks = chunkTestRun(plan, 'linux', command, budget);
    assert.deepEqual(
      chunks.map((c) => c.filters),
      [
        [t.methods[1].id, t.methods[2].id, t.methods[3].id],
        [t.methods[4].id, t.methods[5].id, 'U2']
      ]
    );
    assert.deepEqual(
      chunks.map((c) => Array.from(c.leaves.values(), (n) => n.id)),
      [
        [t.methods[1].id, t.methods[2].id, t.methods[3].id],
        [t.methods[4].id, t.methods[5].id, tcM1.id]
      ]
    );
    assert.equal(chunks[1].leaves.get(testIdKey(tcM1.id)), tcM1);
  });

  it('runs every leaf in one run when the plan runs everything', () => {
    const t = bigClass(3);
    const plan = planTestRun(t.roots, undefined, undefined);
    const chunks = chunkTestRun(plan, 'win32', winCommand);
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0].filters, []);
    assert.deepEqual(Array.from(chunks[0].leaves.keys()), Array.from(plan.leaves.keys()));
    assert.notEqual(chunks[0].leaves, plan.leaves);
  });
});

interface Item {
  readonly id: string;
}

class RecordingSink implements RunSink<Item> {
  public readonly calls: string[] = [];

  started(item: Item): void {
    this.calls.push(`started ${item.id}`);
  }
  passed(item: Item): void {
    this.calls.push(`passed ${item.id}`);
  }
  failed(item: Item, message: TestMessageData): void {
    this.calls.push(`failed ${item.id} ${message.text}`);
  }
  errored(item: Item, message: TestMessageData): void {
    this.calls.push(`errored ${item.id} ${message.text}`);
  }
  skipped(item: Item): void {
    this.calls.push(`skipped ${item.id}`);
  }
  output(text: string, item?: Item): void {
    this.calls.push(`output${item ? `[${item.id}]` : ''} ${text}`);
  }
}

function chunk(...ids: string[]): TestRunChunk<Item> {
  return { filters: ids, leaves: new Map(ids.map((id) => [testIdKey(id), { id }])) };
}

const ok: RunEnd = { exitCode: 0, stderr: '', cancelled: false };
const okBuild: TestStreamEvent = { event: 'build', success: true, diagnostics: [] };
const okSummary: TestStreamEvent = { event: 'summary', success: true, exitCode: 0 };

/** A `nik test` stand-in: per run index, the events it emits and how it ends. */
function fakeRuns(script: { events: TestStreamEvent[]; end: RunEnd }[]) {
  const started: string[] = [];
  const run = async (c: TestRunChunk<Item>, index: number, onEvent: (event: TestStreamEvent) => void): Promise<RunEnd> => {
    started.push(`${index}: ${c.filters.join(' ')}`);
    script[index].events.forEach(onEvent);
    return script[index].end;
  };
  return { started, run };
}

describe('runTestChunks', () => {
  it('runs the chunks one after the other into the same results', async () => {
    const sink = new RecordingSink();
    const { started, run } = fakeRuns([
      { events: [okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'pass', id: 'U.T.B' }, okSummary], end: ok },
      {
        events: [okBuild, { event: 'fail', id: 'U.T.C', message: 'boom' }, { event: 'summary', success: false, exitCode: 1 }],
        end: { exitCode: 1, stderr: '', cancelled: false }
      }
    ]);
    const failure = await runTestChunks([chunk('U.T.A', 'U.T.B'), chunk('U.T.C')], sink, run);
    assert.equal(failure, undefined);
    assert.deepEqual(started, ['0: U.T.A U.T.B', '1: U.T.C']);
    assert.deepEqual(sink.calls, ['passed U.T.A', 'passed U.T.B', 'failed U.T.C boom']);
  });

  it('settles only the leaves of a chunk with that chunk', async () => {
    const sink = new RecordingSink();
    // The first run ends without reporting U.T.B: errored there, not left for the second run.
    const { run } = fakeRuns([
      { events: [okBuild, { event: 'pass', id: 'U.T.A' }, { event: 'summary', success: false, exitCode: 1 }], end: ok },
      { events: [okBuild, { event: 'pass', id: 'U.T.C' }, okSummary], end: ok }
    ]);
    await runTestChunks([chunk('U.T.A', 'U.T.B'), chunk('U.T.C')], sink, run);
    const notRun = 'Test did not run (nik test failed with exit code 1).';
    assert.deepEqual(sink.calls, ['passed U.T.A', `output ${notRun}\n`, `errored U.T.B ${notRun}`, 'passed U.T.C']);
  });

  it('stops after a build failure and errors the later leaves with its reason', async () => {
    const sink = new RecordingSink();
    const { started, run } = fakeRuns([
      { events: [{ event: 'build', success: false }, { event: 'summary', success: false, exitCode: 1 }], end: ok }
    ]);
    const failure = await runTestChunks([chunk('U.T.A'), chunk('U.T.B'), chunk('U.T.C')], sink, run);
    assert.equal(failure, undefined);
    assert.deepEqual(started, ['0: U.T.A']);
    assert.deepEqual(sink.calls, [
      'output Build failed.\n',
      'errored U.T.A Build failed.',
      'errored U.T.B Build failed.',
      'errored U.T.C Build failed.'
    ]);
  });

  it('stops when cancelled', async () => {
    const sink = new RecordingSink();
    const { started, run } = fakeRuns([{ events: [okBuild, { event: 'pass', id: 'U.T.A' }], end: { exitCode: null, stderr: '', cancelled: true } }]);
    assert.equal(await runTestChunks([chunk('U.T.A', 'U.T.B'), chunk('U.T.C')], sink, run), undefined);
    assert.deepEqual(started, ['0: U.T.A U.T.B']);
    assert.deepEqual(sink.calls, ['passed U.T.A']);
  });

  it('collects the run failures of every chunk once', async () => {
    const sink = new RecordingSink();
    const failedRun: TestStreamEvent = { event: 'summary', success: false, exitCode: 1 };
    const leak: TestStreamEvent = { event: 'summary', success: false, exitCode: 1, leaks: { unfreedBlocks: 2 } };
    const { run } = fakeRuns([
      { events: [okBuild, { event: 'pass', id: 'U.T.A' }, failedRun], end: ok },
      { events: [okBuild, { event: 'pass', id: 'U.T.B' }, failedRun], end: ok },
      { events: [okBuild, { event: 'pass', id: 'U.T.C' }, leak], end: ok }
    ]);
    const failure = await runTestChunks([chunk('U.T.A'), chunk('U.T.B'), chunk('U.T.C')], sink, run);
    assert.equal(
      failure,
      'nik test reported a failed run (exit code 1).\nMemory leak detected: 2 unfreed memory block(s) (heaptrc).'
    );
  });
});
