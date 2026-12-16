import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  execNikJson,
  getActiveProfile,
  nikTestStreamArgs,
  resolveNikExecutable,
  runNikTestBuildRaw,
  spawnNikTestStream,
  TestListItem,
  TestListResponse
} from './cli';
import { NikDebugType } from './dapConfig';
import { errorMessage } from './nikJson';
import { ManifestGlob, Project } from './projectRoot';
import { RefreshQueue } from './refreshQueue';
import { chunkTestRun, runTestChunks } from './testChunks';
import { ContinuousRunCoordinator } from './testContinuous';
import {
  coverageDetailsForFile,
  coverageDetailsForTest,
  CoverageFileReport,
  CoverageReport,
  includedTestKeysForFile,
  mergeCoverageReports,
  NormalizedFileCoverageDetails,
  ZeroBasedSpan
} from './testCoverage';
import {
  parseRunnerBuild,
  RunnerOutputParser,
  runnerIdsFileContent,
  runnerSummary,
  testDebugConfiguration,
  TestRunKey
} from './testDebug';
import { affectsTestList } from './testFiles';
import { planTestRun, testIdKey } from './testPlan';
import { RunSink, TestMessageData, TestRunTracker } from './testRunState';

const REFRESH_THROTTLE_MS = 300;

function toCrLf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

/** The parts of a DAP message from `nik dap` a test debug run reads. */
interface DapMessage {
  readonly type?: string;
  readonly event?: string;
  readonly body?: { readonly category?: string; readonly output?: string; readonly exitCode?: number };
}

function lineToPosition(line: number | undefined): vscode.Position {
  const zeroBased = Math.max(0, (line ?? 1) - 1);
  return new vscode.Position(zeroBased, 0);
}

function spanToLocation(span: ZeroBasedSpan): vscode.Position | vscode.Range {
  const start = new vscode.Position(span.startLine, span.startCharacter);
  if (!span.isRange) {
    return start;
  }
  return new vscode.Range(start, new vscode.Position(span.endLine, span.endCharacter));
}

function toVsCodeCoverageDetails(norm: NormalizedFileCoverageDetails): vscode.FileCoverageDetail[] {
  const out: vscode.FileCoverageDetail[] = [];
  for (const decl of norm.declarations) {
    out.push(new vscode.DeclarationCoverage(decl.name, decl.count, spanToLocation(decl.span)));
  }
  for (const stmt of norm.statements) {
    const branches = stmt.branches.map(
      (br) => new vscode.BranchCoverage(br.count, br.span ? spanToLocation(br.span) : undefined, br.label)
    );
    out.push(new vscode.StatementCoverage(stmt.count, spanToLocation(stmt.span), branches));
  }
  return out;
}

function toTestMessage(data: TestMessageData): vscode.TestMessage {
  const hasDiff =
    data.expected !== undefined &&
    data.actual !== undefined &&
    typeof vscode.TestMessage.diff === 'function';
  const message = hasDiff
    ? vscode.TestMessage.diff(data.text, data.expected!, data.actual!)
    : new vscode.TestMessage(data.text);
  if (data.file) {
    message.location = new vscode.Location(vscode.Uri.file(data.file), lineToPosition(data.line));
  }
  if (data.stackTrace && data.stackTrace.length > 0 && typeof vscode.TestMessageStackFrame === 'function') {
    message.stackTrace = data.stackTrace.map(
      (frame) =>
        new vscode.TestMessageStackFrame(
          frame.label,
          frame.file ? vscode.Uri.file(frame.file) : undefined,
          frame.line && frame.line > 0 ? lineToPosition(frame.line) : undefined
        )
    );
  }
  return message;
}

function runSink(
  run: vscode.TestRun,
  onCoverage?: (report: CoverageReport) => void
): RunSink<vscode.TestItem> {
  return {
    started: (item) => run.started(item),
    passed: (item, durationMs) => run.passed(item, durationMs),
    failed: (item, message, durationMs) => run.failed(item, toTestMessage(message), durationMs),
    errored: (item, message, durationMs) => run.errored(item, toTestMessage(message), durationMs),
    skipped: (item) => run.skipped(item),
    output: (text, item) => run.appendOutput(toCrLf(text), undefined, item),
    coverage: (report) => onCoverage?.(report)
  };
}

export class NikTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly runProfile: vscode.TestRunProfile;
  private readonly cleanRunProfile: vscode.TestRunProfile;
  private readonly coverageProfile: vscode.TestRunProfile | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly refreshQueue = new RefreshQueue((manual) => this.doRefresh(manual));
  private refreshTimer: NodeJS.Timeout | undefined;
  /** Associates emitted `vscode.FileCoverage` objects with their detailed statement/per-test payload. */
  private readonly fileCoverageData = new WeakMap<vscode.FileCoverage, CoverageFileReport>();
  /** The DAP message handlers of the running test debug sessions, by run id. */
  private readonly debugRuns = new Map<string, (message: DapMessage) => void>();
  private nextDebugRun = 0;

  /** `project` returns the active Nikrun project; its directory is where `nik test` runs. */
  constructor(private readonly project: () => Project | undefined) {
    this.controller = vscode.tests.createTestController('nikrun', 'Nikrun');
    this.controller.refreshHandler = () => this.refresh(true);

    const runProfile = this.controller.createRunProfile(
      'Run Tests',
      vscode.TestRunProfileKind.Run,
      (request, token) => this.runHandler(request, token, false, false),
      true,
      undefined,
      true
    );
    runProfile.supportsContinuousRun = true;

    const cleanRunProfile = this.controller.createRunProfile(
      'Clean & Run Tests',
      vscode.TestRunProfileKind.Run,
      (request, token) => this.runHandler(request, token, true, false),
      false
    );

    const debugProfile = this.controller.createRunProfile(
      'Debug Tests',
      vscode.TestRunProfileKind.Debug,
      (request, token) => this.debugHandler(request, token),
      true
    );

    this.runProfile = runProfile;
    this.cleanRunProfile = cleanRunProfile;
    this.disposables.push(this.controller, runProfile, cleanRunProfile, debugProfile);

    if (vscode.TestRunProfileKind.Coverage !== undefined) {
      const coverageProfile = this.controller.createRunProfile(
        'Run with Coverage',
        vscode.TestRunProfileKind.Coverage,
        (request, token) => this.runHandler(request, token, false, true),
        true,
        undefined,
        true
      );
      coverageProfile.supportsContinuousRun = true;
      coverageProfile.loadDetailedCoverage = async (_testRun, fileCoverage) =>
        this.loadDetailedCoverage(fileCoverage);
      coverageProfile.loadDetailedCoverageForTest = async (_testRun, fileCoverage, fromTestItem) =>
        this.loadDetailedCoverage(fileCoverage, fromTestItem.id);
      this.coverageProfile = coverageProfile;
      this.disposables.push(coverageProfile);
    }

    // The test runner reports its tests in the debug output; the run of the session reads them.
    this.disposables.push(
      vscode.debug.registerDebugAdapterTrackerFactory(NikDebugType, {
        createDebugAdapterTracker: (session) => {
          const handler = this.debugRuns.get(String(session.configuration[TestRunKey] ?? ''));
          return handler ? { onDidSendMessage: (message: DapMessage) => handler(message) } : undefined;
        }
      })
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
      const methodUri = vscode.Uri.file(t.file);
      const unitUri = vscode.Uri.file(t.unitFile ?? t.file);

      let unitItem = units.get(t.unit);
      if (!unitItem) {
        unitItem = this.controller.createTestItem(t.unit, t.unit, unitUri);
        units.set(t.unit, unitItem);
      }
      if (t.unitLine && t.unitLine > 0 && !unitItem.range) {
        const unitPos = lineToPosition(t.unitLine);
        unitItem.range = new vscode.Range(unitPos, unitPos);
      }

      const classId = `${t.unit}.${t.class}`;
      let classItem = classes.get(classId);
      if (!classItem) {
        classItem = this.controller.createTestItem(classId, t.class, unitUri);
        classes.set(classId, classItem);
        unitItem.children.add(classItem);
      }
      if (t.classLine && t.classLine > 0 && !classItem.range) {
        const classPos = lineToPosition(t.classLine);
        classItem.range = new vscode.Range(classPos, classPos);
      }

      const methodItem = this.controller.createTestItem(t.id, t.method, methodUri);
      const pos = lineToPosition(t.line);
      methodItem.range = new vscode.Range(pos, pos);
      classItem.children.add(methodItem);
    }

    this.controller.items.replace(Array.from(units.values()));
  }

  public async runAll(clean: boolean, coverage = false): Promise<void> {
    const profile = coverage
      ? this.coverageProfile
      : clean
        ? this.cleanRunProfile
        : this.runProfile;
    const request = new vscode.TestRunRequest(undefined, undefined, profile);
    const source = new vscode.CancellationTokenSource();
    try {
      await this.runOnce(request, source.token, clean, coverage);
    } finally {
      source.dispose();
    }
  }

  private async runHandler(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean,
    coverage: boolean
  ): Promise<void> {
    if (request.continuous) {
      await this.runContinuous(request, token, coverage);
      return;
    }
    await this.runOnce(request, token, clean, coverage);
  }

  private async runContinuous(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    coverage: boolean
  ): Promise<void> {
    let firstPass = true;
    const coordinator = new ContinuousRunCoordinator(async () => {
      if (token.isCancellationRequested) {
        return;
      }
      if (!firstPass) {
        await this.refresh(false);
      }
      firstPass = false;
      if (token.isCancellationRequested) {
        return;
      }
      const resolvedInclude = request.include
        ?.map((item) => this.findItemById(item.id))
        .filter((item): item is vscode.TestItem => item !== undefined);
      if (request.include && request.include.length > 0 && (!resolvedInclude || resolvedInclude.length === 0)) {
        return;
      }
      const resolvedExclude = request.exclude
        ?.map((item) => this.findItemById(item.id))
        .filter((item): item is vscode.TestItem => item !== undefined);
      const passRequest = new vscode.TestRunRequest(
        resolvedInclude,
        resolvedExclude,
        request.profile,
        true
      );
      await this.runOnce(passRequest, token, false, coverage, true);
    }, REFRESH_THROTTLE_MS);

    const subs: vscode.Disposable[] = [];
    const unitWatcher = vscode.workspace.createFileSystemWatcher('**/*.{pas,pp}');
    const onUnit = (uri: vscode.Uri): void => {
      const dir = this.project()?.dir;
      if (dir && affectsTestList(uri.fsPath, dir, process.platform)) {
        coordinator.trigger();
      }
    };
    const manifestWatcher = vscode.workspace.createFileSystemWatcher(ManifestGlob);
    const onManifest = (): void => coordinator.trigger();

    for (const [watcher, handler] of [
      [unitWatcher, onUnit],
      [manifestWatcher, onManifest]
    ] as const) {
      watcher.onDidCreate(handler, null, subs);
      watcher.onDidChange(handler, null, subs);
      watcher.onDidDelete(handler, null, subs);
      subs.push(watcher);
    }
    subs.push(token.onCancellationRequested(() => coordinator.stop()));

    try {
      await coordinator.start();
    } finally {
      coordinator.stop();
      for (const s of subs) {
        s.dispose();
      }
    }
  }

  private async runOnce(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean,
    coverage: boolean,
    quietFailurePopup = false
  ): Promise<void> {
    const run = this.controller.createTestRun(request);
    let runFailure: string | undefined;
    try {
      runFailure = await this.execute(run, request, token, clean, coverage);
    } finally {
      run.end();
    }
    if (runFailure && !quietFailurePopup) {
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
    clean: boolean,
    coverage: boolean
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

    const coverageReports: CoverageReport[] = [];
    const profile = getActiveProfile();
    const command = [nikExe, ...nikTestStreamArgs({ profile, clean, coverage })];
    const chunks = chunkTestRun(plan, process.platform, command);
    const failure = await runTestChunks(
      chunks,
      runSink(run, (report) => coverageReports.push(report)),
      async (chunk, index, onEvent) => {
        let exitCode: number | null = null;
        let stderr = '';
        try {
          exitCode = await spawnNikTestStream(
            nikExe,
            // Clean once: a later run reuses the build of the first.
            { profile, clean: clean && index === 0, coverage, filters: chunk.filters },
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
      }
    );

    if (coverage && typeof run.addCoverage === 'function') {
      const merged = mergeCoverageReports(coverageReports);
      if (merged) {
        this.attachCoverageToRun(run, merged);
      }
    }
    return failure;
  }

  private attachCoverageToRun(run: vscode.TestRun, report: CoverageReport): void {
    const leavesByKey = this.collectLeavesByKey();
    for (const file of report.files) {
      const uri = vscode.Uri.file(file.file);
      const statements = new vscode.TestCoverageCount(file.statements.covered, file.statements.total);
      const branches = file.branches
        ? new vscode.TestCoverageCount(file.branches.covered, file.branches.total)
        : undefined;
      const declarations = file.declarations
        ? new vscode.TestCoverageCount(file.declarations.covered, file.declarations.total)
        : undefined;
      const included = includedTestKeysForFile(file)
        .map((key) => leavesByKey.get(key))
        .filter((item): item is vscode.TestItem => item !== undefined);
      const fc = new vscode.FileCoverage(
        uri,
        statements,
        branches,
        declarations,
        included.length > 0 ? included : undefined
      );
      this.fileCoverageData.set(fc, file);
      run.addCoverage(fc);
    }
  }

  private loadDetailedCoverage(
    fileCoverage: vscode.FileCoverage,
    testId?: string
  ): vscode.FileCoverageDetail[] {
    const file = this.fileCoverageData.get(fileCoverage);
    if (!file) {
      return [];
    }
    const normalized =
      testId !== undefined ? coverageDetailsForTest(file, testId) : coverageDetailsForFile(file);
    return toVsCodeCoverageDetails(normalized);
  }

  private collectLeavesByKey(): Map<string, vscode.TestItem> {
    const map = new Map<string, vscode.TestItem>();
    const visit = (item: vscode.TestItem): void => {
      if (item.children.size === 0) {
        map.set(testIdKey(item.id), item);
      } else {
        item.children.forEach(visit);
      }
    };
    this.controller.items.forEach(visit);
    return map;
  }

  private findItemById(targetId: string): vscode.TestItem | undefined {
    const key = testIdKey(targetId);
    let found: vscode.TestItem | undefined;
    const visit = (item: vscode.TestItem): void => {
      if (found) {
        return;
      }
      if (testIdKey(item.id) === key) {
        found = item;
        return;
      }
      item.children.forEach(visit);
    };
    this.controller.items.forEach(visit);
    return found;
  }

  private async debugHandler(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
    const run = this.controller.createTestRun(request);
    let runFailure: string | undefined;
    try {
      runFailure = await this.debug(run, request, token);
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

  /**
   * Debugs the request: builds the test runner (`nik test --no-run`), starts it under `nik dap` with
   * the selected tests, and settles them from the runner's report in the debug output. Returns a
   * message when the run failed without a failing test.
   */
  private async debug(
    run: vscode.TestRun,
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken
  ): Promise<string | undefined> {
    const roots: vscode.TestItem[] = [];
    this.controller.items.forEach((item) => roots.push(item));
    const plan = planTestRun(roots, request.include, request.exclude);
    if (!plan.runsEverything && plan.filters.length === 0) {
      return undefined; // everything requested is excluded
    }
    const leaves = Array.from(plan.leaves.values());
    const failAll = (text: string): string => {
      run.appendOutput(`${toCrLf(text)}\r\n`);
      for (const leaf of leaves) {
        run.errored(leaf, new vscode.TestMessage(text));
      }
      return text;
    };

    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      return failAll('`nik` executable was not found. Configure `nikrun.cliPath`.');
    }
    const project = this.project();
    if (!project) {
      return 'No nik.yaml found in the workspace.';
    }
    for (const leaf of leaves) {
      run.enqueued(leaf);
    }

    const profile = getActiveProfile();
    run.appendOutput(`Building the test runner (nik test --no-run --profile ${profile})...\r\n`);
    const raw = await runNikTestBuildRaw(nikExe, { profile, cwd: project.dir }, token);
    if (raw.cancelled || token.isCancellationRequested) {
      return undefined;
    }
    const build = parseRunnerBuild(raw.stdout, raw.stderr, raw.runError, 'nik test --no-run');
    if (!build.ok) {
      return failAll(build.message);
    }

    const runId = `nik-test-debug-${process.pid}-${++this.nextDebugRun}`;
    let idsFile: string | undefined;
    if (!plan.runsEverything) {
      idsFile = path.join(os.tmpdir(), `${runId}.txt`);
      fs.writeFileSync(idsFile, runnerIdsFileContent(leaves.map((leaf) => leaf.id)));
    }

    const tracker = new TestRunTracker(plan.leaves, runSink(run));
    const parser = new RunnerOutputParser(
      (event) => tracker.handle(event),
      (sourceFile, id) => this.testSourceFile(sourceFile, id, project.dir)
    );
    let exitCode: number | undefined;
    this.debugRuns.set(runId, (message) => {
      if (message.type !== 'event') {
        return;
      }
      if (message.event === 'output' && message.body?.category !== 'telemetry') {
        parser.push(message.body?.output ?? '');
      } else if (message.event === 'exited' && typeof message.body?.exitCode === 'number') {
        exitCode = message.body.exitCode;
      }
    });

    const label = leaves.length === 1 ? leaves[0].label : 'Tests';
    const config = testDebugConfiguration({
      runner: build.binaryPath,
      projectDir: build.projectDir ?? project.dir,
      manifest: project.manifestPath,
      profile,
      idsFile,
      runId,
      label
    }) as vscode.DebugConfiguration;
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(project.dir));

    let session: vscode.DebugSession | undefined;
    let onEnd: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => (onEnd = resolve));
    const subscriptions = [
      vscode.debug.onDidStartDebugSession((started) => {
        if (started.configuration[TestRunKey] === runId) {
          session = started;
        }
      }),
      vscode.debug.onDidTerminateDebugSession((terminated) => {
        if (terminated.configuration[TestRunKey] === runId) {
          onEnd();
        }
      }),
      token.onCancellationRequested(() => {
        if (session) {
          void vscode.debug.stopDebugging(session);
        }
      })
    ];
    try {
      const started = await vscode.debug.startDebugging(folder, config, { testRun: run });
      if (!started) {
        return failAll('The debug session for the tests did not start (see the Nikrun output).');
      }
      await ended;
      parser.end();
      if (exitCode !== undefined) {
        tracker.handle(runnerSummary(exitCode));
      }
      return tracker.finish({
        exitCode: exitCode ?? null,
        stderr: '',
        cancelled: token.isCancellationRequested || exitCode === undefined
      });
    } finally {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      this.debugRuns.delete(runId);
      if (idsFile) {
        fs.rmSync(idsFile, { force: true });
      }
    }
  }

  /**
   * The file a failure of test `id` points at: the runner names it as the line info has it (often
   * only the file name). An existing absolute path is taken as is, else a test unit of that name,
   * else the unit of the test itself.
   */
  private testSourceFile(sourceFile: string, id: string, projectDir: string): string | undefined {
    const absolute = path.isAbsolute(sourceFile) ? sourceFile : path.join(projectDir, sourceFile);
    if (fs.existsSync(absolute)) {
      return absolute;
    }
    const name = path.basename(sourceFile).toLowerCase();
    let byName: string | undefined;
    let ofTest: string | undefined;
    const visit = (item: vscode.TestItem): void => {
      const file = item.uri?.fsPath;
      if (file && !byName && path.basename(file).toLowerCase() === name) {
        byName = file;
      }
      if (file && item.id.toLowerCase() === id.toLowerCase()) {
        ofTest = file;
      }
      item.children.forEach(visit);
    };
    this.controller.items.forEach(visit);
    return byName ?? ofTest;
  }
}
