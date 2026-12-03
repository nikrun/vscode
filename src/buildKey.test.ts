import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasDefaultBuildTask } from './buildKey';

describe('hasDefaultBuildTask', () => {
  it('finds a default build task in any of the task lists', () => {
    const own = [{ label: 'make', type: 'shell', group: { kind: 'build', isDefault: true } }];
    assert.equal(hasDefaultBuildTask([undefined, own]), true);
    assert.equal(hasDefaultBuildTask([own, undefined, []]), true);
  });

  it('counts a glob default (isDefault as a file pattern) as a default', () => {
    assert.equal(hasDefaultBuildTask([[{ group: { kind: 'build', isDefault: '**/*.pas' } }]]), true);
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
