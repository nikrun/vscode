import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildDapAdapterArgs,
  finalNikLaunch,
  isZeroConfigDebugRequest,
  launchConfigProblem,
  NikDebugType,
  normalizeNikLaunchConfig,
  parseNikBuildOutput,
  profileLaunchConfigs,
  zeroConfigLaunch
} from './dapConfig';
import type { Project } from './projectRoot';

const sampleProject: Project = {
  manifestPath: path.resolve('workspace', 'app', 'nik.yaml'),
  dir: path.resolve('workspace', 'app'),
  folder: path.resolve('workspace'),
  relativeDir: 'app',
  key: 'workspace/app'
};

describe('isZeroConfigDebugRequest & zeroConfigLaunch', () => {
  it('detects empty configs and builds a launch config from the active project', () => {
    assert.equal(isZeroConfigDebugRequest({}), true);
    assert.equal(isZeroConfigDebugRequest({ type: 'nik' }), false);
    assert.equal(isZeroConfigDebugRequest({ request: 'launch' }), false);
    assert.equal(isZeroConfigDebugRequest({ name: 'Run' }), false);

    assert.equal(zeroConfigLaunch(undefined), undefined);
    assert.deepEqual(zeroConfigLaunch(sampleProject), {
      type: NikDebugType,
      request: 'launch',
      name: 'Debug Nikrun Project',
      cwd: sampleProject.dir,
      manifest: sampleProject.manifestPath
    });
  });

  it('keeps what VS Code put into the empty request, such as noDebug for Run Without Debugging', () => {
    assert.deepEqual(zeroConfigLaunch(sampleProject, { noDebug: true }), {
      noDebug: true,
      type: NikDebugType,
      request: 'launch',
      name: 'Debug Nikrun Project',
      cwd: sampleProject.dir,
      manifest: sampleProject.manifestPath
    });
  });
});

describe('normalizeNikLaunchConfig', () => {
  it('applies defaults from the active project and profile', () => {
    const normalized = normalizeNikLaunchConfig(
      {},
      { workspaceDir: path.resolve('workspace'), project: sampleProject, activeProfile: 'release' }
    );
    assert.deepEqual(normalized, {
      name: 'Debug Nikrun Project',
      profile: 'release',
      manifest: sampleProject.manifestPath,
      program: undefined,
      cwd: sampleProject.dir,
      args: [],
      env: {},
      noDebug: false,
      stopOnEntry: false,
      buildBeforeLaunch: true,
      console: 'externalTerminal'
    });
  });

  it('falls back to debug profile and workspace dir when project and activeProfile are blank', () => {
    const normalized = normalizeNikLaunchConfig(
      { profile: '  ', program: '  ', name: 123 },
      { workspaceDir: path.resolve('workspace'), activeProfile: '   ' }
    );
    assert.deepEqual(normalized, {
      name: 'Debug Nikrun Project',
      profile: 'debug',
      manifest: undefined,
      program: undefined,
      cwd: path.resolve('workspace'),
      args: [],
      env: {},
      noDebug: false,
      stopOnEntry: false,
      buildBeforeLaunch: true,
      console: 'externalTerminal'
    });
  });

  it('resolves relative manifests against workspaceDir and uses workspaceDir as default cwd', () => {
    const workspaceDir = path.resolve('workspace');
    const normalized = normalizeNikLaunchConfig(
      {
        name: ' Custom Launch ',
        profile: ' dev ',
        manifest: 'sub/nik.yaml',
        args: ['--flag', 42],
        env: { KEEP: 'yes', NUM: 7, FLAG: true, SKIP_OBJ: { nested: 1 }, SKIP_NULL: null },
        stopOnEntry: true,
        console: 'internalConsole'
      },
      { workspaceDir, project: sampleProject, activeProfile: 'debug' }
    );
    assert.deepEqual(normalized, {
      name: 'Custom Launch',
      profile: 'dev',
      manifest: path.resolve(workspaceDir, 'sub/nik.yaml'),
      program: undefined,
      cwd: workspaceDir,
      args: ['--flag', '42'],
      env: { KEEP: 'yes', NUM: '7', FLAG: 'true' },
      noDebug: false,
      stopOnEntry: true,
      buildBeforeLaunch: true,
      console: 'internalConsole'
    });
  });

  it('keeps absolute manifests verbatim and skips pre-build by default when program is explicit', () => {
    const absManifest = path.resolve('other', 'nik.yaml');
    const normalized = normalizeNikLaunchConfig(
      {
        manifest: absManifest,
        program: 'bin/app.exe',
        cwd: ' /custom/cwd ',
        env: ['not', 'an', 'object'],
        noDebug: true,
        stopOnEntry: true
      },
      { activeProfile: 'debug', defaultConsole: 'internalConsole' }
    );
    assert.deepEqual(normalized, {
      name: 'Debug Nikrun Project',
      profile: 'debug',
      manifest: absManifest,
      program: 'bin/app.exe',
      cwd: '/custom/cwd',
      args: [],
      env: {},
      noDebug: true,
      stopOnEntry: false,
      buildBeforeLaunch: false,
      console: 'internalConsole'
    });
  });

  it('honors explicit buildBeforeLaunch even when program is set', () => {
    const normalized = normalizeNikLaunchConfig(
      { program: 'bin/app.exe', buildBeforeLaunch: true },
      { activeProfile: 'debug' }
    );
    assert.equal(normalized.buildBeforeLaunch, true);
  });
});

describe('buildDapAdapterArgs', () => {
  it('builds args with optional manifest and log-file flags', () => {
    assert.deepEqual(buildDapAdapterArgs({ profile: '   ' }), ['dap', '--stdio', '--profile', 'debug']);
    assert.deepEqual(
      buildDapAdapterArgs({ profile: ' dev ', manifest: ' app/nik.yaml ', logFile: ' .nik/dap.log ' }),
      ['dap', '--stdio', '--profile', 'dev', '--manifest', 'app/nik.yaml', '--log-file', '.nik/dap.log']
    );
  });
});

describe('parseNikBuildOutput', () => {
  it('parses a valid program build result with warnings and sdkInstalled', () => {
    const json = JSON.stringify({
      success: true,
      project: { kind: 'program', name: 'hello', projectDir: '/proj/hello' },
      toolchain: { sdkInstalled: true },
      output: { binaryPath: '/proj/hello/.nik/bin/hello.exe' },
      warnings: [{ message: 'deprecated key' }, { message: '' }, 'raw-string', null]
    });
    assert.deepEqual(parseNikBuildOutput(json, '', null, 'nik build'), {
      ok: true,
      binaryPath: '/proj/hello/.nik/bin/hello.exe',
      projectDir: '/proj/hello',
      sdkInstalled: true,
      warnings: ['deprecated key']
    });
  });

  it('derives projectDir from binaryPath when omitted and tolerates non-array warnings', () => {
    const binPath = path.resolve('proj', '.nik', 'bin', 'app');
    const json = JSON.stringify({
      success: true,
      project: { kind: 'program' },
      output: { binaryPath: binPath }
    });
    assert.deepEqual(parseNikBuildOutput(json, '', null, 'nik build'), {
      ok: true,
      binaryPath: binPath,
      projectDir: path.dirname(binPath),
      sdkInstalled: false,
      warnings: []
    });
  });

  it('rejects non-program projects and missing output.binaryPath', () => {
    assert.deepEqual(
      parseNikBuildOutput(
        JSON.stringify({ success: true, project: { kind: 'package', name: 'mylib' }, output: { binaryPath: '/x' } }),
        '',
        null,
        'nik build'
      ),
      {
        ok: false,
        message: "Cannot debug 'mylib': nik.yaml declares a package, not an executable program.",
        formattedDiagnostics: ''
      }
    );

    assert.deepEqual(
      parseNikBuildOutput(JSON.stringify({ success: true, project: {}, output: {} }), '', null, 'nik build'),
      {
        ok: false,
        message: "Cannot debug 'project': nik.yaml is not a program, not an executable program.",
        formattedDiagnostics: ''
      }
    );

    assert.deepEqual(
      parseNikBuildOutput(JSON.stringify({ success: true, project: { kind: 'program' } }), '', null, 'nik build'),
      {
        ok: false,
        message: "'nik build' succeeded without reporting output.binaryPath.",
        formattedDiagnostics: ''
      }
    );
  });

  it('formats compiler failure diagnostics, explicit errors, and exit codes', () => {
    assert.deepEqual(
      parseNikBuildOutput(
        JSON.stringify({
          success: false,
          exitCode: 1,
          diagnostics: [{ file: 'src/Main.pas', line: 10, column: 3, severity: 'error', code: 1, message: 'Syntax error' }]
        }),
        '',
        new Error('exit 1'),
        'nik build'
      ),
      {
        ok: false,
        message: 'src/Main.pas(10,3): error: Syntax error',
        formattedDiagnostics: 'src/Main.pas(10,3): error: Syntax error'
      }
    );

    assert.deepEqual(
      parseNikBuildOutput(
        JSON.stringify({ success: false, error: 'Missing SDK 3.3.1', diagnostics: [] }),
        '',
        new Error('exit 2'),
        'nik build'
      ),
      {
        ok: false,
        message: 'Missing SDK 3.3.1',
        formattedDiagnostics: ''
      }
    );

    assert.deepEqual(
      parseNikBuildOutput(JSON.stringify({ success: false, exitCode: 4 }), '', null, 'nik build'),
      {
        ok: false,
        message: "'nik build' failed (exit code 4).",
        formattedDiagnostics: ''
      }
    );

    assert.deepEqual(
      parseNikBuildOutput(JSON.stringify({ success: false }), '', null, 'nik build'),
      {
        ok: false,
        message: "'nik build' failed.",
        formattedDiagnostics: ''
      }
    );
  });

  it('handles empty stdout, invalid JSON, and non-object JSON', () => {
    assert.deepEqual(parseNikBuildOutput('', ' fatal stderr \n', new Error('exit 1'), 'nik build'), {
      ok: false,
      message: 'fatal stderr',
      formattedDiagnostics: ''
    });
    assert.deepEqual(parseNikBuildOutput(' ', '', new Error('spawn ENOENT'), 'nik build'), {
      ok: false,
      message: 'spawn ENOENT',
      formattedDiagnostics: ''
    });
    assert.deepEqual(parseNikBuildOutput('', '', null, 'nik build'), {
      ok: false,
      message: "'nik build' printed no JSON.",
      formattedDiagnostics: ''
    });
    assert.deepEqual(parseNikBuildOutput('not-json', 'extra stderr', null, 'nik build'), {
      ok: false,
      message: "Failed to parse JSON from 'nik build': extra stderr",
      formattedDiagnostics: ''
    });
    const invalidJsonNoStderr = parseNikBuildOutput('not-json', '', null, 'nik build');
    assert.equal(invalidJsonNoStderr.ok, false);
    assert.ok(invalidJsonNoStderr.message.startsWith("Failed to parse JSON from 'nik build': "));

    for (const nonObj of ['null', '[]', '123']) {
      assert.deepEqual(parseNikBuildOutput(nonObj, '', null, 'nik build'), {
        ok: false,
        message: "'nik build' printed JSON that is not an object.",
        formattedDiagnostics: ''
      });
    }
  });
});

describe('launchConfigProblem', () => {
  it('accepts launch requests and rejects attach instead of launching the program', () => {
    assert.equal(launchConfigProblem({}), undefined);
    assert.equal(launchConfigProblem({ request: 'launch' }), undefined);
    assert.equal(
      launchConfigProblem({ request: 'attach' }),
      "nik dap starts programs (\"request\": \"launch\"); \"attach\" is not supported."
    );
    assert.equal(launchConfigProblem({ console: 'externalTerminal' }), undefined);
    assert.equal(launchConfigProblem({ console: 'internalConsole' }), undefined);
    assert.equal(launchConfigProblem({ console: '  ' }), undefined);
    assert.equal(
      launchConfigProblem({ console: 'integratedTerminal' }),
      'Unsupported "console" mode "integratedTerminal": expected "externalTerminal" or "internalConsole".'
    );
  });
});

describe('normalizeNikLaunchConfig paths and pre-launch tasks', () => {
  it('resolves a relative cwd against the workspace folder', () => {
    const workspaceDir = path.resolve('workspace');
    assert.equal(
      normalizeNikLaunchConfig({ cwd: 'app/run' }, { workspaceDir, activeProfile: 'debug' }).cwd,
      path.resolve(workspaceDir, 'app/run')
    );
    assert.equal(normalizeNikLaunchConfig({ cwd: 'app/run' }, { activeProfile: 'debug' }).cwd, 'app/run');
  });

  it('leaves building to a preLaunchTask unless buildBeforeLaunch asks for it', () => {
    assert.equal(
      normalizeNikLaunchConfig({ preLaunchTask: 'nik: build' }, { activeProfile: 'debug' }).buildBeforeLaunch,
      false
    );
    assert.equal(
      normalizeNikLaunchConfig({ preLaunchTask: '  ' }, { activeProfile: 'debug' }).buildBeforeLaunch,
      true
    );
    assert.equal(
      normalizeNikLaunchConfig({ preLaunchTask: 'nik: build', buildBeforeLaunch: true }, { activeProfile: 'debug' })
        .buildBeforeLaunch,
      true
    );
  });
});

describe('parseNikBuildOutput with an explicit program', () => {
  it('accepts the build of a library when the configuration names the program that loads it', () => {
    const json = JSON.stringify({
      success: true,
      project: { kind: 'library', name: 'shapes', projectDir: '/proj' },
      toolchain: { sdkInstalled: true }
    });
    assert.deepEqual(parseNikBuildOutput(json, '', null, 'nik build', true), {
      ok: true,
      binaryPath: '',
      projectDir: '/proj',
      sdkInstalled: true,
      warnings: []
    });
    const noDir = JSON.stringify({ success: true, project: { kind: 'library' } });
    assert.equal((parseNikBuildOutput(noDir, '', null, 'nik build', true) as { projectDir: string }).projectDir, '');
  });
});

describe('finalNikLaunch', () => {
  const normalized = normalizeNikLaunchConfig(
    { name: 'Run', args: ['a b'], env: { K: 'v' }, stopOnEntry: true },
    { project: sampleProject, activeProfile: 'debug' }
  );

  it('takes program and cwd from the build when the configuration names none', () => {
    const noCwd = { ...normalized, cwd: undefined };
    assert.deepEqual(
      finalNikLaunch({ type: 'nik', preLaunchTask: 'x' }, noCwd, { binaryPath: '/b/app', projectDir: '/b' }),
      {
        type: NikDebugType,
        preLaunchTask: 'x',
        request: 'launch',
        name: 'Run',
        program: '/b/app',
        profile: 'debug',
        manifest: sampleProject.manifestPath,
        cwd: '/b',
        args: ['a b'],
        env: { K: 'v' },
        stopOnEntry: true,
        noDebug: false,
        console: 'externalTerminal'
      }
    );
  });

  it('keeps an explicit program and cwd, and leaves the program to nik dap without a build', () => {
    const explicit = { ...normalized, program: '/x/host' };
    const withBuild = finalNikLaunch({}, explicit, { binaryPath: '', projectDir: '/b' });
    assert.equal(withBuild.program, '/x/host');
    assert.equal(withBuild.cwd, sampleProject.dir);

    const noBuild = finalNikLaunch({ program: 'stale' }, normalized, undefined);
    assert.equal(noBuild.program, undefined, 'nik dap resolves the program from nik.yaml');
    assert.equal(noBuild.cwd, sampleProject.dir);
    assert.equal(finalNikLaunch({}, { ...normalized, cwd: undefined }, undefined).cwd, undefined);
  });
});

describe('profileLaunchConfigs', () => {
  it('offers the active profile first and one configuration per other profile', () => {
    assert.deepEqual(profileLaunchConfigs(undefined, ['debug'], 'debug'), []);
    const configs = profileLaunchConfigs(sampleProject, ['debug', 'release', 'ci'], 'debug');
    assert.deepEqual(
      configs.map((c) => c.name),
      ['Debug Nikrun Project', 'Debug Nikrun Project (release)', 'Debug Nikrun Project (ci)']
    );
    assert.deepEqual(configs[2], {
      type: NikDebugType,
      request: 'launch',
      name: 'Debug Nikrun Project (ci)',
      profile: 'ci',
      cwd: sampleProject.dir,
      manifest: sampleProject.manifestPath
    });
  });
});
