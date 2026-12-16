import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestStreamEvent } from './cli';
import {
  parseRunnerBuild,
  RunnerOutputParser,
  runnerIdsFileContent,
  runnerSummary,
  testDebugConfiguration,
  TestRunKey
} from './testDebug';

const command = 'nik test --no-run';

describe('parseRunnerBuild', () => {
  it('returns the runner and the project directory of a successful build', () => {
    const out = JSON.stringify({
      success: true,
      project: { projectDir: '/p' },
      build: { success: true, binaryPath: '/p/.nik/cache/x/app-test', diagnostics: [] }
    });
    assert.deepEqual(parseRunnerBuild(out, '', null, command), {
      ok: true,
      binaryPath: '/p/.nik/cache/x/app-test',
      projectDir: '/p'
    });
    assert.deepEqual(parseRunnerBuild(JSON.stringify({ success: true, build: { binaryPath: 'r' } }), '', null, command), {
      ok: true,
      binaryPath: 'r',
      projectDir: undefined
    });
  });

  it('asks for a newer nik when the runner is not named', () => {
    const res = parseRunnerBuild(JSON.stringify({ success: true, build: { success: true } }), '', null, command);
    assert.deepEqual(res, {
      ok: false,
      message: "'nik test --no-run' did not name the test runner (build.binaryPath): update nik to debug tests."
    });
  });

  it('reports build errors, preflight errors and failures without details', () => {
    const diagnostics = [{ file: '/p/a.pas', line: 3, column: 5, severity: 'error', code: 1, message: 'Boom' }];
    assert.deepEqual(
      parseRunnerBuild(JSON.stringify({ success: false, build: { success: false, diagnostics } }), '', null, command),
      { ok: false, message: 'Build failed:\n/p/a.pas(3,5): error: Boom' }
    );
    assert.deepEqual(parseRunnerBuild(JSON.stringify({ success: false, error: ' No SDK ' }), '', null, command), {
      ok: false,
      message: 'No SDK'
    });
    assert.deepEqual(parseRunnerBuild(JSON.stringify({ success: false, exitCode: 2 }), '', null, command), {
      ok: false,
      message: "'nik test --no-run' failed (exit code 2)."
    });
    assert.deepEqual(parseRunnerBuild(JSON.stringify({ build: { success: false } }), '', null, command), {
      ok: false,
      message: "'nik test --no-run' failed."
    });
  });

  it('reports output that is no JSON object', () => {
    assert.deepEqual(parseRunnerBuild('  ', ' crashed ', null, command), { ok: false, message: 'crashed' });
    assert.deepEqual(parseRunnerBuild('', '', new Error('spawn ENOENT'), command), { ok: false, message: 'spawn ENOENT' });
    assert.deepEqual(parseRunnerBuild('', '', null, command), { ok: false, message: "'nik test --no-run' printed no JSON." });
    assert.deepEqual(parseRunnerBuild('nope', 'old nik', null, command), {
      ok: false,
      message: "Failed to parse JSON from 'nik test --no-run': old nik"
    });
    const noStderr = parseRunnerBuild('nope', '', null, command);
    assert.equal(noStderr.ok, false);
    assert.match(noStderr.ok ? '' : noStderr.message, /^Failed to parse JSON from 'nik test --no-run': /);
    for (const json of ['[]', 'null', '7']) {
      assert.deepEqual(parseRunnerBuild(json, '', null, command), {
        ok: false,
        message: "'nik test --no-run' printed JSON that is not an object."
      });
    }
  });
});

describe('runnerIdsFileContent', () => {
  it('writes one lower-case id per line', () => {
    assert.equal(runnerIdsFileContent(['Calc.Test.TCalc.Two', 'A.B.C']), 'calc.test.tcalc.two\na.b.c\n');
    assert.equal(runnerIdsFileContent([]), '');
  });
});

describe('testDebugConfiguration', () => {
  it('launches the runner with the selection and without a build', () => {
    assert.deepEqual(
      testDebugConfiguration({
        runner: '/p/r',
        projectDir: '/p',
        manifest: '/p/nik.yaml',
        profile: 'debug',
        idsFile: '/tmp/ids.txt',
        runId: 'run-1',
        label: 'TCalc.Two'
      }),
      {
        type: 'nik',
        request: 'launch',
        name: 'Debug TCalc.Two',
        program: '/p/r',
        cwd: '/p',
        args: ['--ids-file', '/tmp/ids.txt'],
        profile: 'debug',
        manifest: '/p/nik.yaml',
        buildBeforeLaunch: false,
        console: 'internalConsole',
        [TestRunKey]: 'run-1'
      }
    );
  });

  it('runs every test without a selection file', () => {
    const config = testDebugConfiguration({ runner: 'r', projectDir: 'p', profile: 'release', runId: 'x', label: 'Tests' });
    assert.deepEqual(config.args, []);
    assert.equal('manifest' in config, false);
  });
});

describe('runnerSummary', () => {
  it('derives success from the exit code of the runner', () => {
    assert.deepEqual(runnerSummary(0), { event: 'summary', success: true, exitCode: 0 });
    assert.deepEqual(runnerSummary(1), { event: 'summary', success: false, exitCode: 1 });
  });
});

describe('RunnerOutputParser', () => {
  function parse(chunks: string[], resolve: (file: string, id: string) => string | undefined = () => undefined): TestStreamEvent[] {
    const events: TestStreamEvent[] = [];
    const parser = new RunnerOutputParser((event) => events.push(event), resolve);
    for (const chunk of chunks) {
      parser.push(chunk);
    }
    parser.end();
    return events;
  }

  const head = '"unit":"Calc.Test","class":"TCalc","method":"Two"';

  it('turns runner lines into stream events and keeps split lines together', () => {
    const events = parse([
      `before\r\n@@nik-test {"event":"start",${head}}\r\nins`,
      `ide\r\n@@nik-test {"event":"pass",${head},"durationMs":3}\r\n`,
      'Heap dump'
    ]);
    assert.deepEqual(events, [
      { event: 'output', text: 'before\n' },
      { event: 'start', id: 'Calc.Test.TCalc.Two' },
      { event: 'output', id: 'Calc.Test.TCalc.Two', text: 'inside\n' },
      { event: 'pass', id: 'Calc.Test.TCalc.Two', durationMs: 3 },
      { event: 'output', text: 'Heap dump\n' }
    ]);
  });

  it('passes failures with the resolved source location', () => {
    const seen: string[] = [];
    const events = parse(
      [
        `@@nik-test {"event":"fail",${head},"kind":"failure","message":"Expected 4","exception":"EAssertionFailedError","sourceFile":"calc.test.pas","line":17,"durationMs":2}\n`,
        `@@nik-test {"event":"fail",${head},"kind":"error","message":"AV","exception":"EAccessViolation","sourceFile":"x.pas","line":0}\n`,
        `@@nik-test {"event":"fail",${head},"sourceFile":"gone.pas","line":5}\n`,
        `@@nik-test {"event":"fail",${head},"sourceFile":""}\n`
      ],
      (file, id) => {
        seen.push(`${file}@${id}`);
        return file === 'gone.pas' ? undefined : `/p/${file}`;
      }
    );
    assert.deepEqual(events, [
      {
        event: 'fail',
        id: 'Calc.Test.TCalc.Two',
        kind: 'failure',
        message: 'Expected 4',
        exception: 'EAssertionFailedError',
        file: '/p/calc.test.pas',
        line: 17,
        durationMs: 2
      },
      {
        event: 'fail',
        id: 'Calc.Test.TCalc.Two',
        kind: 'error',
        message: 'AV',
        exception: 'EAccessViolation',
        file: '/p/x.pas',
        line: undefined,
        durationMs: undefined
      },
      { event: 'fail', id: 'Calc.Test.TCalc.Two', kind: 'failure', message: '', exception: '', durationMs: undefined },
      { event: 'fail', id: 'Calc.Test.TCalc.Two', kind: 'failure', message: '', exception: '', durationMs: undefined }
    ]);
    assert.deepEqual(seen, ['calc.test.pas@Calc.Test.TCalc.Two', 'x.pas@Calc.Test.TCalc.Two', 'gone.pas@Calc.Test.TCalc.Two']);
  });

  it('passes ignored tests and ends a test with its result', () => {
    const events = parse([
      `@@nik-test {"event":"start",${head}}\n`,
      `@@nik-test {"event":"ignore",${head},"message":"later"}\n`,
      'after\n'
    ]);
    assert.deepEqual(events.slice(1), [
      { event: 'ignore', id: 'Calc.Test.TCalc.Two', message: 'later' },
      { event: 'output', text: 'after\n' }
    ]);
  });

  it('keeps malformed and unknown runner lines as output', () => {
    const events = parse([
      '@@nik-test {broken\n',
      '@@nik-test 5\n',
      '@@nik-test null\n',
      '@@nik-test {"event":"summary"}\n',
      '@@nik-test {"event":"start","unit":7}\n'
    ]);
    assert.deepEqual(events, [
      { event: 'output', text: '@@nik-test {broken\n' },
      { event: 'output', text: '@@nik-test 5\n' },
      { event: 'output', text: '@@nik-test null\n' },
      { event: 'output', text: '@@nik-test {"event":"summary"}\n' },
      { event: 'start', id: '..' }
    ]);
  });

  it('flushes nothing when the output ended with a line break', () => {
    assert.deepEqual(parse(['done\n']), [{ event: 'output', text: 'done\n' }]);
  });

  it('forwards expected/actual diffs and resolves stack frames on debug failures', () => {
    const events = parse(
      [
        `@@nik-test {"event":"fail",${head},"kind":"failure","message":"diff","exception":"EAssertionFailedError","sourceFile":"calc.test.pas","line":10,"expected":"4","actual":"5","stack":[null,{"symbol":"Helper","file":"calc.pas","unit":"calc","line":42},{"address":"$1234","file":"gone.pas","line":0},{"file":""}]}\n`
      ],
      (file) => (file === 'gone.pas' ? undefined : `/p/${file}`)
    );
    assert.deepEqual(events, [
      {
        event: 'fail',
        id: 'Calc.Test.TCalc.Two',
        kind: 'failure',
        message: 'diff',
        exception: 'EAssertionFailedError',
        file: '/p/calc.test.pas',
        line: 10,
        expected: '4',
        actual: '5',
        stackTrace: [
          { label: 'Helper', symbol: 'Helper', unit: 'calc', file: '/p/calc.pas', line: 42 },
          { label: '$1234' },
          { label: '<frame>' }
        ],
        durationMs: undefined
      }
    ]);
  });
});
