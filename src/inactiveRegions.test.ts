import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DefaultInactiveRegionsOpacity,
  InactiveRegionsNotification,
  InactiveRegionsSettings,
  InactiveRegionsStore,
  MaxInactiveRegionsOpacity,
  MinInactiveRegionsOpacity,
  normalizeInactiveOpacity,
  parseInactiveRegionsParams
} from './inactiveRegions';

describe('inactiveRegions', () => {
  it('exposes the notification method and settings keys', () => {
    assert.equal(InactiveRegionsNotification, 'nikrun/inactiveRegions');
    assert.deepEqual(InactiveRegionsSettings, [
      'nikrun.inactiveRegions.enabled',
      'nikrun.inactiveRegions.opacity'
    ]);
  });

  it('normalizes and clamps opacity values', () => {
    assert.equal(normalizeInactiveOpacity(undefined), DefaultInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity('0.5'), DefaultInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(Number.NaN), DefaultInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(Number.POSITIVE_INFINITY), DefaultInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(0.01), MinInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(-1), MinInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(1.5), MaxInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(0.35), 0.35);
    assert.equal(normalizeInactiveOpacity(MinInactiveRegionsOpacity), MinInactiveRegionsOpacity);
    assert.equal(normalizeInactiveOpacity(MaxInactiveRegionsOpacity), MaxInactiveRegionsOpacity);
  });

  it('rejects malformed notification payloads', () => {
    assert.equal(parseInactiveRegionsParams(null), undefined);
    assert.equal(parseInactiveRegionsParams([]), undefined);
    assert.equal(parseInactiveRegionsParams('bad'), undefined);
    assert.equal(parseInactiveRegionsParams({ uri: '', ranges: [] }), undefined);
    assert.equal(parseInactiveRegionsParams({ uri: 123, ranges: [] }), undefined);
    assert.equal(parseInactiveRegionsParams({ uri: 'file:///a.pas', ranges: 'not-array' }), undefined);
  });

  it('filters invalid ranges and preserves valid ones', () => {
    const parsed = parseInactiveRegionsParams({
      uri: 'file:///a.pas',
      ranges: [
        null,
        [],
        { start: null, end: { line: 0, character: 0 } },
        { start: { line: 0, character: 0 }, end: 'bad' },
        { start: { line: '0', character: 0 }, end: { line: 0, character: 1 } },
        { start: { line: 0, character: '0' }, end: { line: 0, character: 1 } },
        { start: { line: 0.5, character: 0 }, end: { line: 1, character: 0 } },
        { start: { line: 0, character: 1.5 }, end: { line: 1, character: 0 } },
        { start: { line: -1, character: 0 }, end: { line: 1, character: 0 } },
        { start: { line: 0, character: -1 }, end: { line: 1, character: 0 } },
        { start: { line: 5, character: 0 }, end: { line: 4, character: 10 } },
        { start: { line: 2, character: 8 }, end: { line: 2, character: 3 } },
        { start: { line: 2, character: 0 }, end: { line: 4, character: 12 } },
        { start: { line: 7, character: 3 }, end: { line: 7, character: 3 } }
      ]
    });
    assert.deepEqual(parsed, {
      uri: 'file:///a.pas',
      ranges: [
        { start: { line: 2, character: 0 }, end: { line: 4, character: 12 } },
        { start: { line: 7, character: 3 }, end: { line: 7, character: 3 } }
      ]
    });
  });

  it('stores, normalizes keys, updates, deletes and clears ranges', () => {
    const store = new InactiveRegionsStore();
    assert.equal(store.size, 0);
    assert.deepEqual(store.get('file:///a.pas'), []);

    const sample = [{ start: { line: 1, character: 0 }, end: { line: 3, character: 4 } }];
    assert.equal(store.set('file:///a.pas', sample), 'file:///a.pas');
    assert.equal(store.size, 1);
    assert.deepEqual(store.get('file:///a.pas'), sample);

    // Setting empty ranges deletes the entry
    assert.equal(store.set('file:///a.pas', []), 'file:///a.pas');
    assert.equal(store.size, 0);
    assert.deepEqual(store.get('file:///a.pas'), []);

    // Custom key normalizer
    const normStore = new InactiveRegionsStore((uri) => uri.toLowerCase());
    normStore.set('file:///C:/Demo.pas', sample);
    assert.deepEqual(normStore.get('FILE:///c:/demo.pas'), sample);
    assert.equal(normStore.delete('FILE:///c:/demo.pas'), true);
    assert.equal(normStore.delete('file:///missing.pas'), false);

    normStore.set('file:///x.pas', sample);
    assert.equal(normStore.size, 1);
    normStore.clear();
    assert.equal(normStore.size, 0);
  });
});
