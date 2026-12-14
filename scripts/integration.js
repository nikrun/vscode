// Runs the Extension Host tests (out/integration) in a real VS Code against a generated workspace.
//
//   node scripts/integration.js
//
// VS Code: NIKRUN_VSCODE_EXE (the Code executable) if set, else the stable build that
// @vscode/test-electron downloads into .vscode-test. nik: NIKRUN_NIK_EXE if set, else the one on
// PATH; it needs the Free Pascal compiler of `toolchain.fpc` below (it builds the generated project).
// The run uses its own user data and extensions folders and a user tasks.json of its own.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runTests } = require('@vscode/test-electron');

const root = path.join(__dirname, '..');
const fpc = process.env.NIKRUN_TEST_FPC || '3.3.1';

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function findNik() {
  if (process.env.NIKRUN_NIK_EXE) {
    return process.env.NIKRUN_NIK_EXE;
  }
  const lookup = process.platform === 'win32' ? 'where' : 'which';
  return execFileSync(lookup, ['nik'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
}

function manifest(name) {
  return `# yaml-language-server: $schema=https://nikrun.dev/schemas/nik-v1.schema.json\nprogram:\n  name: ${name}\n  entry: src/${name}.pas\n  toolchain:\n    fpc: ${fpc}\n`;
}

function program(name) {
  return `program ${name};\n{$mode objfpc}{$H+}\nbegin\n  WriteLn('${name}');\nend.\n`;
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nikrun-it-'));
  // A project in the folder root and one in a subfolder
  const workspace = path.join(base, 'workspace');
  write(path.join(workspace, 'nik.yaml'), manifest('app'));
  write(path.join(workspace, 'src', 'app.pas'), program('app'));
  write(path.join(workspace, 'example', 'hello', 'nik.yaml'), manifest('hello'));
  write(path.join(workspace, 'example', 'hello', 'src', 'hello.pas'), program('hello'));
  write(path.join(workspace, 'tool.ts'), 'export const tool = 1;\n');
  write(path.join(workspace, 'example', 'hello', 'src', 'broken.pas'), 'unit broken;\ninterface\nimplementation\nbegin\n  Undefined1 := 1;\nend.\n');
  // A unit with a test unit in the root project, for debugging a test from the Test Explorer
  write(
    path.join(workspace, 'src', 'Calc.pas'),
    'unit Calc;\n{$mode objfpc}{$H+}\ninterface\nfunction Twice(N: Integer): Integer;\nimplementation\nfunction Twice(N: Integer): Integer;\nbegin\n  Result := N * 2;\nend;\nend.\n'
  );
  write(
    path.join(workspace, 'src', 'Calc.Test.pas'),
    [
      'unit Calc.Test;',
      '{$mode objfpc}{$H+}',
      'interface',
      'uses fpcunit, testregistry, Calc;',
      'type',
      '  TCalcTests = class(TTestCase)',
      '  published',
      '    procedure DoublesTwo;',
      '  end;',
      'implementation',
      'procedure TCalcTests.DoublesTwo;',
      'begin',
      '  AssertEquals(4, Twice(2));',
      'end;',
      'initialization',
      '  RegisterTest(TCalcTests);',
      'end.',
      ''
    ].join('\n')
  );

  const userData = path.join(base, 'user-data');
  write(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify(
      {
        'security.workspace.trust.enabled': false,
        'nikrun.cliPath': findNik(),
        'extensions.autoUpdate': false,
        'update.mode': 'none',
        'telemetry.telemetryLevel': 'off'
      },
      null,
      2
    )
  );
  // A user (profile) tasks.json with a default build task for other files only
  write(
    path.join(userData, 'User', 'tasks.json'),
    JSON.stringify(
      {
        version: '2.0.0',
        tasks: [
          {
            label: 'user ts build',
            type: 'shell',
            command: 'echo user-task',
            group: { kind: 'build', isDefault: '**/*.ts' }
          }
        ]
      },
      null,
      2
    )
  );

  // A multi-root workspace: two folders with a project each
  const multi = path.join(base, 'multi');
  for (const name of ['first', 'second']) {
    write(path.join(multi, name, 'nik.yaml'), manifest(name));
    write(path.join(multi, name, 'src', `${name}.pas`), program(name));
  }
  write(path.join(multi, 'second', 'src', 'broken.pas'), 'unit broken;\ninterface\nimplementation\nbegin\n  Undefined2 := 1;\nend.\n');
  const multiFile = path.join(multi, 'multi.code-workspace');
  write(multiFile, JSON.stringify({ folders: [{ path: 'first' }, { path: 'second' }] }, null, 2));

  const run = (opened, env) =>
    runTests({
      vscodeExecutablePath: process.env.NIKRUN_VSCODE_EXE || undefined,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(root, 'out', 'integration', 'index.js'),
      extensionTestsEnv: env,
      launchArgs: [
        opened,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${path.join(base, 'extensions')}`,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes'
      ]
    });

  try {
    await run(workspace, { NIKRUN_IT_WORKSPACE: workspace, NIKRUN_IT_LAYOUT: 'single' });
    await run(multiFile, { NIKRUN_IT_WORKSPACE: multi, NIKRUN_IT_LAYOUT: 'multi-root' });
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
