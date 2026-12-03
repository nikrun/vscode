import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTestUnitFileName } from './testFiles';

describe('isTestUnitFileName', () => {
  it('accepts the four suffixes in any letter case and directory form', () => {
    for (const name of [
      'math_test.pas',
      'math_test.pp',
      'nik.archive.test.pas',
      'nik.archive.test.pp',
      'C:\\repo\\tests\\Pascaline.Term.Test.pas',
      '/repo/tests/Pascaline.Term.Test.pas',
      'MATH_TEST.PAS',
      'Foo_Test.PP'
    ]) {
      assert.equal(isTestUnitFileName(name), true, name);
    }
  });

  it('rejects other units, support units and the bare suffix', () => {
    for (const name of [
      'math.pas',
      'Pascaline.Cli.TestKit.pas',
      'test.pas',
      '_test.pas',
      '.test.pp',
      '/repo/_test.pas',
      'math_test.inc',
      'C:\\x_test.pas\\main.pas'
    ]) {
      assert.equal(isTestUnitFileName(name), false, name);
    }
  });
});
