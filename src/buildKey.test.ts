import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { globMatches, hasDefaultBuildTask } from './buildKey';

describe('hasDefaultBuildTask', () => {
  it('finds a default build task in any of the task lists', () => {
    const own = [{ label: 'make', type: 'shell', group: { kind: 'build', isDefault: true } }];
    assert.equal(hasDefaultBuildTask([undefined, own]), true);
    assert.equal(hasDefaultBuildTask([own, undefined, []]), true);
  });

  it('counts a pattern default (isDefault as a file pattern) only for files it matches', () => {
    const tasks = [[{ group: { kind: 'build', isDefault: '**/*.ts' } }]];
    assert.equal(hasDefaultBuildTask(tasks, 'src/extension.ts'), true);
    assert.equal(hasDefaultBuildTask(tasks, 'src/main.pas'), false, 'the pattern does not match the active file');
    assert.equal(hasDefaultBuildTask(tasks), false, 'no active file');
    assert.equal(
      hasDefaultBuildTask([[{ group: { kind: 'build', isDefault: 'SRC/*.PAS' } }]], 'src/main.pas'),
      true,
      'case ignored'
    );
  });

  it('lets a plain default count whatever the active file is', () => {
    const tasks = [[{ group: { kind: 'build', isDefault: '**/*.ts' } }, { group: { kind: 'build', isDefault: true } }]];
    assert.equal(hasDefaultBuildTask(tasks, 'src/main.pas'), true);
    assert.equal(hasDefaultBuildTask(tasks), true);
  });

  it('counts a customised nik task marked as default build task', () => {
    assert.equal(
      hasDefaultBuildTask([[{ type: 'nik', command: 'build', group: { kind: 'build', isDefault: true } }]]),
      true
    );
  });

  it('ignores build tasks that are not the default and defaults of other groups', () => {
    assert.equal(
      hasDefaultBuildTask([
        [
          { group: 'build' },
          { group: { kind: 'build' } },
          { group: { kind: 'build', isDefault: false } },
          { group: { kind: 'build', isDefault: '' } },
          { group: { kind: 'test', isDefault: true } },
          { label: 'no group' }
        ]
      ]),
      false
    );
  });

  it('tolerates missing or malformed task configurations', () => {
    assert.equal(hasDefaultBuildTask([]), false);
    assert.equal(hasDefaultBuildTask([undefined, null, 'tasks', { group: { kind: 'build', isDefault: true } }]), false);
    assert.equal(hasDefaultBuildTask([[null, 42, 'x', { group: null }]]), false);
  });
});

describe('globMatches', () => {
  it('matches folders with **, one folder with * and ?', () => {
    assert.equal(globMatches('**/*.pas', 'main.pas'), true, '**/ also matches no folder');
    assert.equal(globMatches('**/*.pas', 'src/deep/main.pas'), true);
    assert.equal(globMatches('src/*.pas', 'src/deep/main.pas'), false, '* stays in one folder');
    assert.equal(globMatches('src/**', 'src/deep/main.pas'), true);
    assert.equal(globMatches('src/m?in.pas', 'src/main.pas'), true);
    assert.equal(globMatches('src/m?in.pas', 'src/m/in.pas'), false);
    assert.equal(globMatches('src/main.pas', 'src\\main.pas'), true, 'backslashes in the path are separators');
  });

  it('knows alternatives and character classes', () => {
    assert.equal(globMatches('**/*.{pas,pp}', 'src/a.pp'), true);
    assert.equal(globMatches('**/*.{pas,pp}', 'src/a.inc'), false);
    assert.equal(globMatches('src/[ab].pas', 'src/b.pas'), true);
    assert.equal(globMatches('src/[!ab].pas', 'src/b.pas'), false);
    assert.equal(globMatches('src/[!ab].pas', 'src/c.pas'), true);
    assert.equal(globMatches('[\\a].pas', 'a.pas'), true, 'a backslash inside a class is a character of it');
  });

  it('takes other characters literally', () => {
    assert.equal(globMatches('a.b+c(d)|e^$.pas', 'a.b+c(d)|e^$.pas'), true);
    assert.equal(globMatches('a.pas', 'axpas'), false);
    assert.equal(globMatches('{a', '{a'), true, 'an unclosed brace');
    assert.equal(globMatches('[a', '[a'), true, 'an unclosed bracket');
    assert.equal(globMatches('a]', 'a]'), true);
  });
});
