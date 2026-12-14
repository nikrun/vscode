/**
 * Extension Host tests: run inside a real VS Code by scripts/integration.js, against the workspace
 * it generates (a project in the folder root, one in `example/hello`, a user tasks.json with a
 * default build task for `**\/*.ts` files). Not part of the unit tests: they need VS Code and nik.
 */
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

/** Process id and command line of the `nik lsp` that this Extension Host started, if one runs. */
function lspProcess(): { pid: number; commandLine: string } | undefined {
  const lines =
    process.platform === 'win32'
      ? execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${process.pid}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`
          ],
          { encoding: 'utf8' }
        ).split(/\r?\n/)
      : execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' })
          .split('\n')
          .map((line) => line.trim().split(/\s+/))
          .filter((fields) => Number(fields[1]) === process.pid)
          .map((fields) => [fields[0], ...fields.slice(2)].join(' '));
  for (const line of lines) {
    const match = /^(\d+) (.*)$/.exec(line.trim());
    if (match && /\bnik(\.exe)?\b.*\slsp(\s|$)/i.test(match[2])) {
      return { pid: Number(match[1]), commandLine: match[2] };
    }
  }
  return undefined;
}

/** Process id of the `nik lsp` that this Extension Host started, if one runs. */
function lspPid(): number | undefined {
  return lspProcess()?.pid;
}

/** The `nik lsp` process that replaced `previous`. */
function nextLsp(what: string, previous: number): Promise<number> {
  return waitFor(what, () => {
    const pid = lspPid();
    return pid !== undefined && pid !== previous ? pid : undefined;
  });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The `nik lsp` process once it has run unchanged for three seconds (restarts still pending have happened). */
async function settledLsp(): Promise<number> {
  let pid = await waitFor('nik lsp', lspPid);
  for (;;) {
    await sleep(3000);
    const now = await waitFor('nik lsp', lspPid);
    if (now === pid) {
      return pid;
    }
    pid = now;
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

interface DapMessage {
  readonly type: string;
  readonly event?: string;
  readonly body?: { readonly threadId?: number; readonly exitCode?: number; readonly output?: string };
}

/** Records what `nik dap` sends during the next debug session. */
function watchNikSession(): {
  event: (name: string) => Promise<DapMessage>;
  count: (name: string) => number;
  output: () => string;
  terminated: Promise<void>;
  dispose: () => void;
} {
  const messages: DapMessage[] = [];
  const waiters: { name: string; resolve: (message: DapMessage) => void }[] = [];
  let onTerminated: () => void = () => undefined;
  const terminated = new Promise<void>((resolve) => (onTerminated = resolve));
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory('nik', {
    createDebugAdapterTracker: () => ({
      onDidSendMessage: (message: DapMessage) => {
        messages.push(message);
        for (const waiter of waiters.filter((w) => message.type === 'event' && message.event === w.name)) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(message);
        }
      }
    })
  });
  const end = vscode.debug.onDidTerminateDebugSession(() => onTerminated());
  const events = (name: string): DapMessage[] => messages.filter((m) => m.type === 'event' && m.event === name);
  return {
    event: (name) => {
      const found = events(name)[0];
      return found ? Promise.resolve(found) : new Promise((resolve) => waiters.push({ name, resolve }));
    },
    count: (name) => events(name).length,
    output: () => events('output').map((m) => m.body?.output ?? '').join(''),
    terminated,
    dispose: () => {
      tracker.dispose();
      end.dispose();
    }
  };
}

/** A breakpoint on the WriteLn line of the generated program in the folder root. */
function appBreakpoint(): vscode.SourceBreakpoint {
  const source = vscode.Uri.file(path.join(workspace, 'src', 'app.pas'));
  return new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(3, 0)));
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
    'debugs the project with nik dap: builds, stops at a breakpoint and runs to the end',
    async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(folder, 'the workspace folder');
      const breakpoint = appBreakpoint();
      vscode.debug.addBreakpoints([breakpoint]);
      const seen = watchNikSession();
      try {
        assert.ok(await vscode.debug.startDebugging(folder, { type: 'nik', request: 'launch', name: 'it debug', console: 'internalConsole' }));
        const stopped = await within('the stop at the breakpoint', seen.event('stopped'));
        const session = await waitFor('the debug session', () => vscode.debug.activeDebugSession);
        const stack = await session.customRequest('stackTrace', { threadId: stopped.body?.threadId });
        assert.equal(stack.stackFrames[0].line, 4);
        await session.customRequest('continue', { threadId: stopped.body?.threadId });
        const exited = await within('the end of the program', seen.event('exited'));
        assert.equal(exited.body?.exitCode, 0);
        await within('the end of the session', seen.terminated);
        assert.match(seen.output(), /app/);
      } finally {
        vscode.debug.removeBreakpoints([breakpoint]);
        seen.dispose();
      }
    }
  ],
  [
    'runs the project without debugging through nik dap (noDebug ignores breakpoints)',
    async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(folder, 'the workspace folder');
      const breakpoint = appBreakpoint();
      vscode.debug.addBreakpoints([breakpoint]);
      const seen = watchNikSession();
      try {
        assert.ok(
          await vscode.debug.startDebugging(folder, { type: 'nik', request: 'launch', name: 'it run', console: 'internalConsole' }, { noDebug: true })
        );
        const exited = await within('the end of the program', seen.event('exited'));
        assert.equal(exited.body?.exitCode, 0);
        await within('the end of the session', seen.terminated);
        assert.equal(seen.count('stopped'), 0);
        assert.match(seen.output(), /app/);
      } finally {
        vscode.debug.removeBreakpoints([breakpoint]);
        seen.dispose();
      }
    }
  ],
  [
    'debugs a test from the Test Explorer: builds the runner, stops in the test and runs it to the end',
    async () => {
      await open('src/app.pas');
      await vscode.commands.executeCommand('nikrun.refreshTests');
      const source = vscode.Uri.file(path.join(workspace, 'src', 'Calc.Test.pas'));
      const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(12, 0)));
      vscode.debug.addBreakpoints([breakpoint]);
      const seen = watchNikSession();
      try {
        // The command ends with the test run, which waits at the breakpoint: do not wait for it first
        const debugging = vscode.commands.executeCommand('testing.debugAll');
        const stopped = await within('the stop in the test', seen.event('stopped'));
        const session = await waitFor('the debug session', () => vscode.debug.activeDebugSession);
        const stack = await session.customRequest('stackTrace', { threadId: stopped.body?.threadId });
        assert.equal(stack.stackFrames[0].line, 13);
        assert.match(stack.stackFrames[0].source?.path ?? '', /Calc\.Test\.pas$/i);
        await session.customRequest('continue', { threadId: stopped.body?.threadId });
        const exited = await within('the end of the test runner', seen.event('exited'));
        assert.equal(exited.body?.exitCode, 0);
        await within('the end of the session', seen.terminated);
        await within('the end of the test run', Promise.resolve(debugging));
        assert.match(seen.output(), /@@nik-test \{"event":"pass","unit":"Calc\.Test","class":"TCalcTests","method":"DoublesTwo"/);
      } finally {
        vscode.debug.removeBreakpoints([breakpoint]);
        seen.dispose();
      }
    }
  ],
  [
    'assigns nik.yaml its own nik-yaml language and serves a single hover from nik lsp',
    async () => {
      const editor = await open('nik.yaml');
      assert.equal(editor.document.languageId, 'nik-yaml');
      const entryLine = editor.document
        .getText()
        .split(/\r?\n/)
        .findIndex((line) => /^\s*entry:/.test(line));
      assert.ok(entryLine >= 0, 'nik.yaml has an entry: line');
      const hovers = await waitFor('hover on entry: in nik.yaml', async () => {
        const found = await vscode.commands.executeCommand<vscode.Hover[]>(
          'vscode.executeHoverProvider',
          editor.document.uri,
          new vscode.Position(entryLine, 3)
        );
        return found && found.length > 0 ? found : undefined;
      });
      assert.equal(hovers.length, 1, 'only nik lsp provides hover on nik.yaml');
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
  ],
  [
    'restarts nik lsp for settings that change how it starts, and only for those',
    async () => {
      const settings = vscode.workspace.getConfiguration('nikrun');
      const first = await settledLsp();
      await settings.update('trace.server', 'messages', vscode.ConfigurationTarget.Workspace);
      try {
        await sleep(3000);
        assert.equal(lspPid(), first, 'nikrun.trace.server keeps the running nik lsp');
      } finally {
        await settings.update('trace.server', undefined, vscode.ConfigurationTarget.Workspace);
      }
      await settings.update('lsp.checkProjectOnSave', false, vscode.ConfigurationTarget.Workspace);
      let second: number;
      try {
        second = await nextLsp('nik lsp after nikrun.lsp.checkProjectOnSave', first);
      } finally {
        await settings.update('lsp.checkProjectOnSave', undefined, vscode.ConfigurationTarget.Workspace);
      }
      await nextLsp('nik lsp after resetting nikrun.lsp.checkProjectOnSave', second);
    }
  ],
  [
    'starts nik from the bin folder of nikrun.nikrunHome when nikrun.cliPath is empty',
    async () => {
      const settings = vscode.workspace.getConfiguration('nikrun');
      const cliPath = settings.get<string>('cliPath') ?? '';
      assert.ok(cliPath.length > 0, 'the user settings name nik in nikrun.cliPath');
      const home = path.join(path.dirname(workspace), 'other-nikrun-home');
      const copy = path.join(home, 'bin', process.platform === 'win32' ? 'nik.exe' : 'nik');
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(cliPath, copy);
      fs.chmodSync(copy, 0o755);
      const startedFrom = (folder: string) => (lsp: { commandLine: string } | undefined) =>
        lsp !== undefined && lsp.commandLine.toLowerCase().includes(folder.toLowerCase());
      await waitFor('nik lsp', lspPid);
      await settings.update('nikrunHome', home, vscode.ConfigurationTarget.Workspace);
      await settings.update('cliPath', '', vscode.ConfigurationTarget.Workspace);
      try {
        await waitFor('nik lsp from the bin folder of nikrun.nikrunHome', () => {
          const lsp = lspProcess();
          return startedFrom(path.dirname(copy))(lsp) ? lsp : undefined;
        });
      } finally {
        await settings.update('cliPath', undefined, vscode.ConfigurationTarget.Workspace);
        await settings.update('nikrunHome', undefined, vscode.ConfigurationTarget.Workspace);
      }
      await waitFor('nik lsp from nikrun.cliPath again', () => {
        const lsp = lspProcess();
        return lsp !== undefined && !startedFrom(home)(lsp) ? lsp : undefined;
      });
    }
  ],
  [
    'restarts nik lsp after a crash and gives up after five crashes in a row',
    async () => {
      let pid = await settledLsp();
      for (let crash = 1; crash <= 4; crash++) {
        process.kill(pid);
        pid = await nextLsp(`nik lsp after crash ${crash}`, pid);
      }
      process.kill(pid);
      await sleep(5000);
      assert.equal(lspPid(), undefined, 'no nik lsp after the fifth crash');
      await vscode.commands.executeCommand('nikrun.restartLanguageServer');
      await waitFor('nik lsp after nikrun.restartLanguageServer', lspPid);
    }
  ]
];

/** Checks for the multi-root workspace `multi.code-workspace`: folders `first` and `second`, a project each. */
const multiRootChecks: [string, () => Promise<void>][] = [
  [
    'activates in a multi-root workspace and sees both folders',
    async () => {
      const extension = vscode.extensions.getExtension('nikrun.vscode');
      assert.ok(extension, 'the extension is installed');
      await extension.activate();
      assert.equal(extension.isActive, true);
      assert.deepEqual(
        vscode.workspace.workspaceFolders?.map((folder) => folder.name),
        ['first', 'second']
      );
    }
  ],
  [
    'provides the nik tasks of each folder, scoped to that folder',
    async () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      const builds = await waitFor('a build task in each folder', async () => {
        const found = (await nikTasks()).filter((task) => task.group?.id === vscode.TaskGroup.Build.id);
        return folders.every((folder) => found.some((task) => task.scope === folder)) ? found : undefined;
      });
      for (const folder of folders) {
        const own = builds.filter((task) => (task.scope as vscode.WorkspaceFolder | undefined)?.name === folder.name);
        assert.ok(own.length > 0, `a build task for ${folder.name}`);
        assert.ok(own.every((task) => task.definition.manifest === '.'), `${folder.name}: manifest relative to its folder`);
      }
    }
  ],
  [
    'shows the compiler diagnostics of nik lsp for a file of the second folder',
    async () => {
      const editor = await open('second/src/broken.pas');
      await waitFor('diagnostics of broken.pas', () => {
        const found = vscode.languages.getDiagnostics(editor.document.uri);
        return found.some((diagnostic) => /Undefined2/i.test(diagnostic.message)) ? found : undefined;
      });
      const lsp = await waitFor('nik lsp', lspProcess);
      assert.match(lsp.commandLine.replace(/\\/g, '/'), /second\/nik\.yaml/i);
    }
  ]
];

/** Entry point for @vscode/test-electron: runs the checks of the opened layout and fails when one failed. */
export async function run(): Promise<void> {
  assert.ok(workspace.length > 0, 'NIKRUN_IT_WORKSPACE names the generated workspace');
  const layout = process.env.NIKRUN_IT_LAYOUT ?? 'single';
  assert.ok(layout === 'single' || layout === 'multi-root', `NIKRUN_IT_LAYOUT is single or multi-root, not ${layout}`);
  const selected = layout === 'multi-root' ? multiRootChecks : checks;
  console.log(`Extension Host checks for the ${layout} workspace`);
  const failures: string[] = [];
  for (const [name, check] of selected) {
    const started = Date.now();
    try {
      await check();
      console.log(`  ok   ${name} (${Date.now() - started} ms)`);
    } catch (error) {
      failures.push(name);
      console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`${selected.length - failures.length} of ${selected.length} Extension Host checks passed`);
  if (failures.length > 0) {
    throw new Error(`${failures.length} Extension Host check(s) failed: ${failures.join('; ')}`);
  }
}
