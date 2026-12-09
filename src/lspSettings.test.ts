import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LspClientId, settingsImpact, TraceServerSetting } from './lspSettings';

/** Mimics `ConfigurationChangeEvent.affectsConfiguration` for a change of `changed`. */
function changeOf(changed: string): (section: string) => boolean {
  return (section) => changed === section || changed.startsWith(`${section}.`);
}

describe('lspSettings', () => {
  it('names the trace setting vscode-languageclient reads for the client id', () => {
    assert.equal(LspClientId, 'nikrun');
    assert.equal(TraceServerSetting, 'nikrun.trace.server');
  });

  for (const key of ['nikrun.cliPath', 'nikrun.nikrunHome']) {
    it(`looks up nik again, refreshes and restarts the server for ${key}`, () => {
      assert.deepEqual(settingsImpact(changeOf(key)), {
        binary: true,
        toolchain: true,
        server: true,
        inactiveRegions: false
      });
    });
  }

  it('refreshes and restarts the server for nikrun.profile', () => {
    assert.deepEqual(settingsImpact(changeOf('nikrun.profile')), {
      binary: false,
      toolchain: true,
      server: true,
      inactiveRegions: false
    });
  });

  for (const key of ['nikrun.lsp.enabled', 'nikrun.lsp.logFile', 'nikrun.lsp.checkProjectOnSave']) {
    it(`restarts only the server for ${key}`, () => {
      assert.deepEqual(settingsImpact(changeOf(key)), {
        binary: false,
        toolchain: false,
        server: true,
        inactiveRegions: false
      });
    });
  }

  for (const key of ['nikrun.inactiveRegions.enabled', 'nikrun.inactiveRegions.opacity']) {
    it(`refreshes only inactive regions for ${key}`, () => {
      assert.deepEqual(settingsImpact(changeOf(key)), {
        binary: false,
        toolchain: false,
        server: false,
        inactiveRegions: true
      });
    });
  }

  for (const key of ['nikrun.trace.server', 'nikrun.test.autoRefresh', 'editor.tabSize']) {
    it(`neither refreshes nor restarts for ${key}`, () => {
      assert.deepEqual(settingsImpact(changeOf(key)), {
        binary: false,
        toolchain: false,
        server: false,
        inactiveRegions: false
      });
    });
  }
});
