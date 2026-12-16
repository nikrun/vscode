import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isIgnoredWatchedPath,
  LspFileChangeType,
  toRenamedWatchedFileEvents,
  toWatchedFileEvents,
  WatchedUriLike
} from './watchedPaths';

function fileUri(fsPath: string): WatchedUriLike {
  const norm = fsPath.replace(/\\/g, '/');
  const uri = norm.startsWith('/') ? `file://${norm}` : `file:///${norm}`;
  return { scheme: 'file', fsPath, uri };
}

describe('watchedPaths', () => {
  it('ignores .nik, .git, and node_modules paths on both Unix and Windows separators', () => {
    assert.equal(isIgnoredWatchedPath('C:\\proj\\.nik\\cache\\units'), true);
    assert.equal(isIgnoredWatchedPath('/work/proj/.git/index'), true);
    assert.equal(isIgnoredWatchedPath('/work/proj/node_modules/pkg'), true);
    assert.equal(isIgnoredWatchedPath('C:\\proj\\components\\lazdebuggers'), false);
  });

  it('converts directory create and delete operations for file: URIs only', () => {
    const events = toWatchedFileEvents(
      [
        fileUri('/proj/components/lazdebuggers'),
        { scheme: 'untitled', fsPath: '/proj/src', uri: 'untitled:Untitled-1' },
        fileUri('/proj/.nik/cache/slot')
      ],
      LspFileChangeType.Created
    );
    assert.deepEqual(events, [
      {
        uri: 'file:///proj/components/lazdebuggers',
        type: LspFileChangeType.Created
      }
    ]);
  });

  it('emits Deleted followed by Created when a directory is renamed', () => {
    const events = toRenamedWatchedFileEvents([
      {
        oldUri: fileUri('/proj/components/azdebuggers'),
        newUri: fileUri('/proj/components/lazdebuggers')
      }
    ]);
    assert.deepEqual(events, [
      {
        uri: 'file:///proj/components/azdebuggers',
        type: LspFileChangeType.Deleted
      },
      {
        uri: 'file:///proj/components/lazdebuggers',
        type: LspFileChangeType.Created
      }
    ]);
  });
});
