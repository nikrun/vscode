import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { affectsTestList, isPascalSourceFileName } from './testFiles';

describe('isPascalSourceFileName', () => {
  it('accepts .pas and .pp in any letter case', () => {
    for (const name of ['math.pas', 'math.pp', 'C:\\repo\\tests\\Pascaline.Term.Test.PAS', '/repo/Foo.Pp']) {
      assert.equal(isPascalSourceFileName(name), true, name);
    }
  });

  it('rejects include files, programs of other languages and look-alikes', () => {
    for (const name of ['math.inc', 'math.lpr', 'math.pas.bak', 'nik.yaml', '/repo/pas']) {
      assert.equal(isPascalSourceFileName(name), false, name);
    }
  });
});

describe('affectsTestList', () => {
  it('refreshes for a support unit that test classes inherit from, not only for test units', () => {
    assert.equal(affectsTestList('/repo/tests/Pascaline.Cli.TestKit.pas', '/repo', 'linux'), true);
    assert.equal(affectsTestList('/repo/tests/Pascaline.Cli.Test.pas', '/repo', 'linux'), true);
  });

  it('refreshes for any Pascal source of the project, a discovery root or not', () => {
    for (const file of ['/repo/src/Greeter.pas', '/repo/Main.pp', '/repo/a/b/c/Deep.pas']) {
      assert.equal(affectsTestList(file, '/repo', 'linux'), true, file);
    }
  });

  it('ignores include files and other files', () => {
    assert.equal(affectsTestList('/repo/src/defines.inc', '/repo', 'linux'), false);
    assert.equal(affectsTestList('/repo/src/notes.txt', '/repo', 'linux'), false);
  });

  it('ignores sources outside the project', () => {
    for (const file of ['/other/src/Greeter.pas', '/repo-two/Greeter.Test.pas', '/Greeter.pas']) {
      assert.equal(affectsTestList(file, '/repo', 'linux'), false, file);
    }
    assert.equal(affectsTestList('D:\\repo\\src\\Greeter.pas', 'C:\\repo', 'win32'), false);
    assert.equal(affectsTestList('/repo/x.pas', '/repo/x.pas', 'linux'), false);
  });

  it('ignores the build cache with the generated runner, fetched packages and git data', () => {
    for (const file of [
      '/repo/.nik/cache/test-runner-debug/nik_test_runner.pas',
      '/repo/.nik/packages/lib/src/Lib.Test.pas',
      '/repo/node_modules/x/y.pas',
      '/repo/src/.git/z.pas',
      '/repo/.NIK/cache/a.pas'
    ]) {
      assert.equal(affectsTestList(file, '/repo', 'linux'), false, file);
    }
  });

  it('keeps a folder that only resembles an excluded one', () => {
    assert.equal(affectsTestList('/repo/my.nik/a.pas', '/repo', 'linux'), true);
    assert.equal(affectsTestList('/repo/..nik/a.pas', '/repo', 'linux'), true);
  });

  it('compares Windows paths without regard to letter case', () => {
    assert.equal(affectsTestList('c:\\Repo\\Tests\\Kit.TestKit.pas', 'C:\\repo', 'win32'), true);
    assert.equal(affectsTestList('C:\\repo\\.Nik\\cache\\a.pas', 'C:\\repo', 'win32'), false);
    assert.equal(affectsTestList('C:\\other\\a.pas', 'C:\\repo', 'win32'), false);
  });
});
