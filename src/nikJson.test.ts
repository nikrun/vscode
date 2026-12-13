import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { errorMessage, NikCommandError, parseNikJson } from './nikJson';

describe('parseNikJson', () => {
  it('returns the parsed response', () => {
    const res = parseNikJson<{ compilers: string[] }>('  {"compilers":["a"]}\n', '', null, 'nik sdk list');
    assert.deepEqual(res, { compilers: ['a'] });
  });

  it('keeps a response with success: true', () => {
    const res = parseNikJson<{ success: boolean }>('{"success":true}', '', null, 'nik init');
    assert.equal(res.success, true);
  });

  it('rejects a failure object with its error text and exit code', () => {
    // `nik sdk list --remote --json` without network: failure object on stdout, exit 1
    assert.throws(
      () => parseNikJson('{"success":false,"exitCode":3,"error":"Could not fetch the SDK index"}', '', new Error('exit 3'), 'nik sdk list --remote'),
      (err: unknown) =>
        err instanceof NikCommandError && err.message === 'Could not fetch the SDK index' && err.exitCode === 3
    );
  });

  it('names the command when a failure object has no error text', () => {
    assert.throws(
      () => parseNikJson('{"success":false,"exitCode":2}', '', null, 'nik test --list'),
      (err: unknown) =>
        err instanceof NikCommandError && err.message === "'nik test --list' failed (exit code 2)." && err.exitCode === 2
    );
    assert.throws(
      () => parseNikJson('{"success":false,"error":""}', '', null, 'nik init'),
      (err: unknown) => err instanceof NikCommandError && err.message === "'nik init' failed." && err.exitCode === undefined
    );
  });

  it('uses stderr, else the process error, when stdout is empty after a failure', () => {
    assert.throws(() => parseNikJson('', ' boom \n', new Error('exit 1'), 'nik x'), { message: 'boom' });
    assert.throws(() => parseNikJson('  ', '', new Error('spawn ENOENT'), 'nik x'), { message: 'spawn ENOENT' });
  });

  it('rejects empty stdout without a process error', () => {
    assert.throws(() => parseNikJson('', '', null, 'nik x'), { message: "'nik x' printed no JSON." });
    assert.throws(() => parseNikJson('', 'note', null, 'nik x'), { message: "'nik x' printed no JSON: note" });
  });

  it('rejects text that is not JSON', () => {
    assert.throws(() => parseNikJson('hello', 'warning: old nik', null, 'nik x'), {
      message: "Failed to parse JSON from 'nik x': warning: old nik"
    });
    assert.throws(() => parseNikJson('hello', '', null, 'nik x'), (err: unknown) =>
      err instanceof NikCommandError && err.message.startsWith("Failed to parse JSON from 'nik x': ")
    );
  });

  it('rejects JSON that is not an object', () => {
    assert.throws(() => parseNikJson('42', '', null, 'nik x'), { message: "'nik x' printed JSON that is not an object." });
    assert.throws(() => parseNikJson('null', '', null, 'nik x'), { message: "'nik x' printed JSON that is not an object." });
  });
});

describe('errorMessage', () => {
  it('drops the Error prefix and stringifies anything else', () => {
    assert.equal(errorMessage(new Error('bad')), 'bad');
    assert.equal(errorMessage('plain'), 'plain');
    assert.equal(errorMessage(7), '7');
  });
});
