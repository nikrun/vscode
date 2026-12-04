/**
 * Extension Host tests: run inside a real VS Code by scripts/integration.js, against the workspace
 * it generates (a project in the folder root, one in `example/hello`, a user tasks.json with a
 * default build task for `**\/*.ts` files). Not part of the unit tests: they need VS Code and nik.
 */
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

const workspace = process.env.NIKRUN_IT_WORKSPACE ?? '';
const TimeoutMs = 120_000;

/** Resolves with the first value `probe` returns, polling until the timeout. */
async function waitFor<T>(what: string, probe: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + TimeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** `promise`, or a failure naming `what` after the timeout. */
function within<T>(what: string, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), TimeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The next task start for which `accept` holds, and the exit code of its process. */
function nextTask(accept: (task: vscode.Task) => boolean): { started: Promise<vscode.Task>; exitCode: Promise<number | undefined> } {
  let onStart: (task: vscode.Task) => void = () => undefined;
  let onExit: (code: number | undefined) => void = () => undefined;
  const started = new Promise<vscode.Task>((resolve) => (onStart = resolve));
  const exitCode = new Promise<number | undefined>((resolve) => (onExit = resolve));
  const start = vscode.tasks.onDidStartTask((event) => {
    if (accept(event.execution.task)) {
      start.dispose();
      onStart(event.execution.task);
      const end = vscode.tasks.onDidEndTaskProcess((ended) => {
        if (ended.execution === event.execution) {
          end.dispose();
          onExit(ended.exitCode);
        }
      });
    }
  });
  return { started, exitCode };
}

async function open(relative: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(path.join(workspace, relative));
  return vscode.window.showTextDocument(document);
}

function nikTasks(): Thenable<vscode.Task[]> {
  return vscode.tasks.fetchTasks({ type: 'nik' });
}

const checks: [string, () => Promise<void>][] = [
  [
    'activates in a workspace with nik.yaml',
    async () => {
      const extension = vscode.extensions.getExtension('nikrun.vscode');
      assert.ok(extension, 'the extension is installed');
      await extension.activate();
      assert.equal(extension.isActive, true);
    }
  ],
  [
    'registers every command it contributes',
    async () => {
      const contributed = (vscode.extensions.getExtension('nikrun.vscode')?.packageJSON.contributes.commands ?? []) as {
        command: string;
      }[];
      const registered = new Set(await vscode.commands.getCommands(true));
      const missing = contributed.map((entry) => entry.command).filter((command) => !registered.has(command));
      assert.deepEqual(missing, []);
    }
  ],
  [
    'sees the tasks of the user tasks.json in the tasks setting',
    async () => {
      const user = vscode.workspace.getConfiguration('tasks').inspect<{ label?: string }[]>('tasks')?.globalValue;
      assert.ok(Array.isArray(user), `the user tasks: ${JSON.stringify(user)}`);
      assert.deepEqual(
        user.map((task) => task.label),
        ['user ts build']
      );
    }
  ],
  [
    'provides the nik tasks for each project',
    async () => {
      const tasks = await waitFor('the tasks of both projects', async () => {
        const all = await nikTasks();
        return all.length === 8 ? all : undefined;
      });
      const byLabel = new Map(tasks.map((task) => [task.name, task]));
      const root = byLabel.get('build (debug) - workspace');
      const hello = byLabel.get('build (debug) - example/hello');
      assert.ok(root && hello, `labels: ${[...byLabel.keys()].join(', ')}`);
      assert.equal(root.definition.manifest, '.');
      assert.equal(hello.definition.manifest, 'example/hello');
      assert.equal((hello.scope as vscode.WorkspaceFolder).uri.fsPath, vscode.workspace.workspaceFolders?.[0].uri.fsPath);
    }
  ],
  [
    'builds with nik build on Ctrl+Shift+B when the default build task is for other files',
    async () => {
      await open('src/app.pas');
      const run = nextTask((task) => task.source === 'nik');
      await vscode.commands.executeCommand('nikrun.runBuildTask');
      const task = await within('the nik build task', run.started);
      assert.equal(task.name, 'build (debug)');
      assert.equal(await within('the end of nik build', run.exitCode), 0);
      const exe = path.join(workspace, '.nik', 'bin', process.platform === 'win32' ? 'app.exe' : 'app');
      assert.ok(fs.existsSync(exe), `${exe} was built`);
    }
  ],
  [
    'leaves Ctrl+Shift+B to the default build task of the active file',
    async () => {
      await open('tool.ts');
      const run = nextTask((task) => task.name === 'user ts build');
      await vscode.commands.executeCommand('nikrun.runBuildTask');
      await within('the user task', run.started);
      assert.equal(await within('the end of the user task', run.exitCode), 0);
    }
  ],
  [
    'shows the compiler diagnostics of nik lsp for a file of the subfolder project',
    async () => {
      const editor = await open('example/hello/src/broken.pas');
      const diagnostics = await waitFor('diagnostics of broken.pas', () => {
        const found = vscode.languages.getDiagnostics(editor.document.uri);
        return found.some((diagnostic) => /Undefined1/i.test(diagnostic.message)) ? found : undefined;
      });
      assert.ok(diagnostics.some((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Error));
    }
  ]
];

/** Entry point for @vscode/test-electron: runs every check and fails when one failed. */
export async function run(): Promise<void> {
  assert.ok(workspace.length > 0, 'NIKRUN_IT_WORKSPACE names the generated workspace');
  const failures: string[] = [];
  for (const [name, check] of checks) {
    const started = Date.now();
    try {
      await check();
      console.log(`  ok   ${name} (${Date.now() - started} ms)`);
    } catch (error) {
      failures.push(name);
      console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`${checks.length - failures.length} of ${checks.length} Extension Host checks passed`);
  if (failures.length > 0) {
    throw new Error(`${failures.length} Extension Host check(s) failed: ${failures.join('; ')}`);
  }
}
