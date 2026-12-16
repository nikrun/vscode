import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nikCommandArgs, nikLspArgs, nikTaskArgs } from './nikArgs';

describe('nikLspArgs', () => {
  it('starts nik lsp over stdio with the profile and the active project', () => {
    assert.deepEqual(nikLspArgs({ profile: 'debug', manifest: 'C:/p/nik.yaml' }), [
      'lsp',
      '--stdio',
      '--profile',
      'debug',
      '--manifest',
      'C:/p/nik.yaml'
    ]);
  });

  it('passes the log file and turns the project check off only when the setting is false', () => {
    assert.deepEqual(nikLspArgs({ profile: 'release', logFile: ' lsp.log ', checkProjectOnSave: false }), [
      'lsp',
      '--stdio',
      '--profile',
      'release',
      '--log-file',
      'lsp.log',
      '--no-project-check'
    ]);
    // The default adds no option, so a nik without --no-project-check still starts
    assert.deepEqual(nikLspArgs({ profile: 'debug', checkProjectOnSave: true }), ['lsp', '--stdio', '--profile', 'debug']);
  });

  it('drops a blank project and log file', () => {
    assert.deepEqual(nikLspArgs({ profile: 'debug', manifest: ' ', logFile: '' }), ['lsp', '--stdio', '--profile', 'debug']);
  });
});

describe('nikCommandArgs', () => {
  it('puts the options first and the test filters after an end-of-options marker', () => {
    assert.deepEqual(
      nikCommandArgs('test', {
        profile: 'debug',
        clean: true,
        coverage: true,
        manifest: 'sub/nik.yaml',
        flags: ['--json-stream'],
        filters: ['Math.Test', '-Leading.Dash']
      }),
      ['test', '--profile', 'debug', '--clean', '--coverage', '--manifest', 'sub/nik.yaml', '--json-stream', '--', 'Math.Test', '-Leading.Dash']
    );
  });

  it('keeps a filter that starts with a dash away from the options', () => {
    const args = nikCommandArgs('test', { filters: ['--clean'] });
    assert.deepEqual(args, ['test', '--', '--clean']);
  });

  it('adds no marker without filters and drops blank filters, profiles and manifests', () => {
    assert.deepEqual(nikCommandArgs('test', { profile: '  ', manifest: ' ', filters: ['', '  '] }), ['test']);
    assert.deepEqual(nikCommandArgs('build', {}), ['build']);
  });

  it('trims profile, manifest and filters', () => {
    assert.deepEqual(nikCommandArgs('test', { profile: ' release ', manifest: ' nik.yaml ', filters: [' A.B '] }), [
      'test',
      '--profile',
      'release',
      '--manifest',
      'nik.yaml',
      '--',
      'A.B'
    ]);
  });
});

describe('nikTaskArgs', () => {
  it('passes the filters and coverage of a test task behind the marker', () => {
    assert.deepEqual(nikTaskArgs({ command: 'test', coverage: true, filter: ['-x'] }, 'debug'), [
      'test',
      '--profile',
      'debug',
      '--coverage',
      '--',
      '-x'
    ]);
  });

  it('ignores filters and coverage of a build task and prefers the task profile', () => {
    assert.deepEqual(
      nikTaskArgs({ command: 'build', profile: 'release', clean: true, coverage: true, filter: ['A'] }, 'debug'),
      ['build', '--profile', 'release', '--clean']
    );
  });
});
