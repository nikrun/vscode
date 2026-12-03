import * as vscode from 'vscode';
import {
  execNikJson,
  getActiveProfile,
  nikTestStreamArgs,
  resolveNikExecutable,
  spawnNikTestStream,
  TestListItem,
  TestListResponse
} from './cli';
import { errorMessage } from './nikJson';
import { ManifestGlob, Project } from './projectRoot';
import { RefreshQueue } from './refreshQueue';
import { chunkTestRun, runTestChunks } from './testChunks';
import { affectsTestList } from './testFiles';
import { planTestRun } from './testPlan';
import { RunSink, TestMessageData } from './testRunState';

const REFRESH_THROTTLE_MS = 300;

function toCrLf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

function lineToPosition(line: number | undefined): vscode.Position {
  const zeroBased = Math.max(0, (line ?? 1) - 1);
  return new vscode.Position(zeroBased, 0);
}

function toTestMessage(data: TestMessageData): vscode.TestMessage {
  const message = new vscode.TestMessage(data.text);
  if (data.file) {
    message.location = new vscode.Location(vscode.Uri.file(data.file), lineToPosition(data.line));
  }
  return message;
}

function runSink(run: vscode.TestRun): RunSink<vscode.TestItem> {
  return {
    started: (item) => run.started(item),
    passed: (item, durationMs) => run.passed(item, durationMs),
    failed: (item, message, durationMs) => run.failed(item, toTestMessage(message), durationMs),
    errored: (item, message, durationMs) => run.errored(item, toTestMessage(message), durationMs),
    skipped: (item) => run.skipped(item),
    output: (text, item) => run.appendOutput(toCrLf(text), undefined, item)
  };
}

export class NikTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly refreshQueue = new RefreshQueue((manual) => this.doRefresh(manual));
  private refreshTimer: NodeJS.Timeout | undefined;

  /** `project` returns the active Nikrun project; its directory is where `nik test` runs. */
  constructor(private readonly project: () => Project | undefined) {
    this.controller = vscode.tests.createTestController('nikrun', 'Nikrun');
    this.controller.refreshHandler = () => this.refresh(true);

    this.disposables.push(
      this.controller,
      this.controller.createRunProfile(
        'Run Tests',
        vscode.TestRunProfileKind.Run,
        (request, token) => this.runHandler(request, token, false),
        true
      ),
      this.controller.createRunProfile(
        'Clean & Run Tests',
        vscode.TestRunProfileKind.Run,
        (request, token) => this.runHandler(request, token, true),
        false
      )
    );

    // Test units and the support units they build on (`*.TestKit.pas`): any Pascal source of the project.
    const unitWatcher = vscode.workspace.createFileSystemWatcher('**/*.{pas,pp}');
    const onUnit = (uri: vscode.Uri): void => {
      const dir = this.project()?.dir;
      if (dir && affectsTestList(uri.fsPath, dir, process.platform)) {
        this.scheduleRefresh();
      }
    };
    const manifestWatcher = vscode.workspace.createFileSystemWatcher(ManifestGlob);
    const onManifest = (): void => this.scheduleRefresh();
    for (const [watcher, handler] of [
      [unitWatcher, onUnit],
      [manifestWatcher, onManifest]
    ] as const) {
      watcher.onDidCreate(handler, null, this.disposables);
      watcher.onDidChange(handler, null, this.disposables);
      watcher.onDidDelete(handler, null, this.disposables);
      this.disposables.push(watcher);
    }

    void this.refresh(false);
  }

  public dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }

  /** Throttled refresh, honouring `nikrun.test.autoRefresh` unless forced. */
  public scheduleRefresh(force = false): void {
    if (!force) {
      const auto = vscode.workspace
        .getConfiguration('nikrun')
        .get<boolean>('test.autoRefresh', true);
      if (!auto) {
        return;
      }
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh(false);
    }, REFRESH_THROTTLE_MS);
  }

  /** Lists the tests again; a request during a running refresh is followed by one more. */
  public refresh(manual: boolean): Promise<void> {
    return this.refreshQueue.request(manual);
  }

  private async doRefresh(manual: boolean): Promise<void> {
    const nikExe = resolveNikExecutable();
    const cwd = this.project()?.dir;
    if (!nikExe || !cwd) {
      this.controller.items.replace([]);
      return;
    }
    try {
      // Same profile as the run: profiles may change `entry` or `unitPaths`, and so the tests.
      const res = await execNikJson<TestListResponse>(
        nikExe,
        ['test', '--list', '--profile', getActiveProfile()],
        cwd
      );
      this.populate(res.tests ?? []);
    } catch (err) {
      this.controller.items.replace([]);
      if (manual) {
        void vscode.window.showWarningMessage(`Nikrun: nik test --list failed: ${errorMessage(err)}`);
      }
    }
  }

  private populate(tests: TestListItem[]): void {
    const units = new Map<string, vscode.TestItem>();
    const classes = new Map<string, vscode.TestItem>();

    for (const t of tests) {
      const uri = vscode.Uri.file(t.file);

      let unitItem = units.get(t.unit);
      if (!unitItem) {
        unitItem = this.controller.createTestItem(t.unit, t.unit, uri);
        units.set(t.unit, unitItem);
      }

      const classId = `${t.unit}.${t.class}`;
      let classItem = classes.get(classId);
      if (!classItem) {
        classItem = this.controller.createTestItem(classId, t.class, uri);
        classes.set(classId, classItem);
        unitItem.children.add(classItem);
      }

      const methodItem = this.controller.createTestItem(t.id, t.method, uri);
      const pos = lineToPosition(t.line);
      methodItem.range = new vscode.Range(pos, pos);
      classItem.children.add(methodItem);
    }

    this.controller.items.replace(Array.from(units.values()));
  }

  public async runAll(clean: boolean): Promise<void> {
    const request = new vscode.TestRunRequest();
    const source = new vscode.CancellationTokenSource();
    try {
      await this.runHandler(request, source.token, clean);
    } finally {
      source.dispose();
    }
  }

  private async runHandler(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean
  ): Promise<void> {
    const run = this.controller.createTestRun(request);
    let runFailure: string | undefined;
    try {
      runFailure = await this.execute(run, request, token, clean);
    } finally {
      run.end();
    }
    if (runFailure) {
      const choice = await vscode.window.showErrorMessage(`Nikrun: ${runFailure}`, 'Show Output');
      if (choice === 'Show Output') {
        await vscode.commands.executeCommand('testing.showMostRecentOutput');
      }
    }
  }

  /** Runs the request; returns a message when the run failed without a failing test. */
  private async execute(
    run: vscode.TestRun,
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean
  ): Promise<string | undefined> {
    const roots: vscode.TestItem[] = [];
    this.controller.items.forEach((item) => roots.push(item));
    const plan = planTestRun(roots, request.include, request.exclude);

    if (!plan.runsEverything && plan.filters.length === 0) {
      return undefined; // everything requested is excluded
    }

    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      run.appendOutput('Nikrun: `nik` executable was not found. Configure `nikrun.cliPath`.\r\n');
      for (const leaf of plan.leaves.values()) {
        run.errored(leaf, new vscode.TestMessage('`nik` executable was not found.'));
      }
      return undefined;
    }

    const projectDir = this.project()?.dir;
    if (!projectDir) {
      return 'No nik.yaml found in the workspace.';
    }

    for (const leaf of plan.leaves.values()) {
      run.enqueued(leaf);
    }

    // Too many filters for one command line are split over several `nik test` runs.
    const profile = getActiveProfile();
    const command = [nikExe, ...nikTestStreamArgs({ profile, clean })];
    const chunks = chunkTestRun(plan, process.platform, command);
    return runTestChunks(chunks, runSink(run), async (chunk, index, onEvent) => {
      let exitCode: number | null = null;
      let stderr = '';
      try {
        exitCode = await spawnNikTestStream(
          nikExe,
          // Clean once: a later run reuses the build of the first.
          { profile, clean: clean && index === 0, filters: chunk.filters },
          projectDir,
          onEvent,
          token,
          (text) => {
            stderr += text;
          }
        );
      } catch (err) {
        stderr += errorMessage(err);
      }
      return { exitCode, stderr, cancelled: token.isCancellationRequested };
    });
  }
}
