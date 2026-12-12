import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DefaultBlockEndingMinLines,
  DefaultInlayHintOptions,
  InlayHintsSettings,
  MinBlockEndingMinLines,
  normalizeInlayHintOptions
} from './inlayHints';

describe('inlayHints', () => {
  it('exposes all inlay hint settings keys', () => {
    assert.deepEqual(InlayHintsSettings, [
      'nikrun.inlayHints.parameterNames',
      'nikrun.inlayHints.parameterPassMode',
      'nikrun.inlayHints.blockEndings',
      'nikrun.inlayHints.blockEndingMinLines',
      'nikrun.inlayHints.enumValues',
      'nikrun.inlayHints.constTypes',
      'nikrun.inlayHints.manifestHints'
    ]);
  });

  it('returns defaults for non-object inputs', () => {
    assert.deepEqual(normalizeInlayHintOptions(undefined), DefaultInlayHintOptions);
    assert.deepEqual(normalizeInlayHintOptions(null), DefaultInlayHintOptions);
    assert.deepEqual(normalizeInlayHintOptions([]), DefaultInlayHintOptions);
    assert.deepEqual(normalizeInlayHintOptions('invalid'), DefaultInlayHintOptions);
  });

  it('normalizes valid and invalid option values', () => {
    assert.deepEqual(
      normalizeInlayHintOptions({
        parameterNames: 'all',
        parameterPassMode: false,
        blockEndings: false,
        blockEndingMinLines: 24.9,
        enumValues: false,
        constTypes: false,
        manifestHints: false
      }),
      {
        parameterNames: 'all',
        parameterPassMode: false,
        blockEndings: false,
        blockEndingMinLines: 24,
        enumValues: false,
        constTypes: false,
        manifestHints: false
      }
    );

    assert.deepEqual(
      normalizeInlayHintOptions({
        parameterNames: 'none',
        parameterPassMode: 'yes',
        blockEndings: 1,
        blockEndingMinLines: 0,
        enumValues: null,
        constTypes: undefined,
        manifestHints: 'true'
      }),
      {
        parameterNames: 'none',
        parameterPassMode: true,
        blockEndings: true,
        blockEndingMinLines: MinBlockEndingMinLines,
        enumValues: true,
        constTypes: true,
        manifestHints: true
      }
    );

    assert.deepEqual(
      normalizeInlayHintOptions({
        parameterNames: 'invalid',
        blockEndingMinLines: Number.NaN
      }),
      {
        ...DefaultInlayHintOptions,
        parameterNames: 'literals',
        blockEndingMinLines: DefaultBlockEndingMinLines
      }
    );

    assert.equal(normalizeInlayHintOptions({ parameterNames: 'literals' }).parameterNames, 'literals');
  });
});
