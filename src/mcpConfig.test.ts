import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  McpEnabledSetting,
  McpProviderId,
  McpServerLabel,
  McpSettings,
  nikMcpStdioArgs,
  resolveMcpServerSpec
} from './mcpConfig';

describe('mcpConfig', () => {
  it('exports the provider id, label and watched settings', () => {
    assert.equal(McpProviderId, 'nikrun.mcp');
    assert.equal(McpServerLabel, 'Nikrun');
    assert.equal(McpEnabledSetting, 'nikrun.mcp.enabled');
    assert.ok(McpSettings.includes('nikrun.mcp.enabled'));
    assert.ok(McpSettings.includes('nikrun.profile'));
  });

  it('builds nik mcp --stdio arguments with optional nikrunHome and manifest', () => {
    assert.deepEqual(
      nikMcpStdioArgs({
        nikrunHome: ' C:/home/.nikrun ',
        profile: ' release ',
        manifest: ' C:/proj/nik.yaml '
      }),
      [
        '--no-color',
        '--nikrun-home',
        'C:/home/.nikrun',
        'mcp',
        '--stdio',
        '--profile',
        'release',
        '--manifest',
        'C:/proj/nik.yaml'
      ]
    );
    assert.deepEqual(nikMcpStdioArgs({ profile: '   ' }), ['--no-color', 'mcp', '--stdio', '--profile', 'debug']);
  });

  it('returns undefined when disabled, missing nik, or outside a nik.yaml project', () => {
    const base = {
      enabled: true,
      nikExecutable: 'C:/home/.nikrun/bin/nik.exe',
      profile: 'debug',
      projectDir: 'C:/proj',
      manifestPath: 'C:/proj/nik.yaml',
      extensionVersion: '0.6.0'
    };
    assert.equal(resolveMcpServerSpec({ ...base, enabled: false }), undefined);
    assert.equal(resolveMcpServerSpec({ ...base, nikExecutable: undefined }), undefined);
    assert.equal(resolveMcpServerSpec({ ...base, manifestPath: '  ' }), undefined);
    assert.equal(resolveMcpServerSpec({ ...base, manifestPath: undefined }), undefined);
    assert.equal(resolveMcpServerSpec({ ...base, projectDir: '' }), undefined);
    assert.equal(resolveMcpServerSpec({ ...base, projectDir: undefined }), undefined);

    const spec = resolveMcpServerSpec({ ...base, profile: '' })!;
    assert.deepEqual(spec, {
      label: 'Nikrun',
      command: 'C:/home/.nikrun/bin/nik.exe',
      args: ['--no-color', 'mcp', '--stdio', '--profile', 'debug', '--manifest', 'C:/proj/nik.yaml'],
      cwd: 'C:/proj',
      version: '0.6.0:debug'
    });
  });
});
