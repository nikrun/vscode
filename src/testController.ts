import * as vscode from 'vscode';
import {
  execNikJson,
  getActiveProfile,
  resolveNikExecutable,
  spawnNikTestStream,
  TestBuildDiagnostic,
  TestListItem,
  TestListResponse,
  TestStreamEvent
} from './cli';

const REFRESH_THROTTLE_MS = 300;

function toCrLf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

function workspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function lineToPosition(line: number | undefined): vscode.Position {
  const zeroBased = Math.max(0, (line ?? 1) - 1);
  return new vscode.Position(zeroBased, 0);
}

function formatDiagnostics(diagnostics: TestBuildDiagnostic[] | undefined): string {
  if (!diagnostics || diagnostics.length === 0) {
    return '';
  }
  return diagnostics
    .filter((d) => d.severity === 'error' || d.severity === 'fatal')
    .map((d) => {
      const where = d.file ? `${d.file}(${d.line},${d.column}): ` : '';
      return `${where}${d.severity}: ${d.message}`;
    })
    .join('\n');
}

export class NikTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly disposables: vscode.Disposable[] = [];
  private refreshTimer: NodeJS.Timeout | undefined;
  private refreshing: Promise<void> | undefined;

  constructor() {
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

    const watchers = [
      vscode.workspace.createFileSystemWatcher('**/*_test.{pas,pp}'),
      vscode.workspace.createFileSystemWatcher('**/*.test.{pas,pp}'),
      vscode.workspace.createFileSystemWatcher('**/nik.{yaml,yml}')
    ];
    for (const watcher of watchers) {
      watcher.onDidCreate(() => this.scheduleRefresh(), null, this.disposables);
      watcher.onDidChange(() => this.scheduleRefresh(), null, this.disposables);
      watcher.onDidDelete(() => this.scheduleRefresh(), null, this.disposables);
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

  /** Throttled refresh, honouring `nikrun.test.autoRefresh`. */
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

  public refresh(manual: boolean): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh(manual).finally(() => {
        this.refreshing = undefined;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(manual: boolean): Promise<void> {
    const nikExe = resolveNikExecutable();
    const cwd = workspaceRoot();
    if (!nikExe || !cwd) {
      this.controller.items.replace([]);
      return;
    }
    try {
      const res = await execNikJson<TestListResponse>(nikExe, ['test', '--list'], cwd);
      if (!res.success) {
        this.controller.items.replace([]);
        if (manual) {
          void vscode.window.showWarningMessage(
            `Nikrun: nik test --list failed: ${res.error ?? 'unknown error'}`
          );
        }
        return;
      }
      this.populate(res.tests ?? []);
    } catch (err) {
      this.controller.items.replace([]);
      if (manual) {
        void vscode.window.showWarningMessage(`Nikrun: nik test --list failed: ${String(err)}`);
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

  private collectLeaves(item: vscode.TestItem, out: Map<string, vscode.TestItem>): void {
    if (item.children.size === 0) {
      out.set(item.id, item);
      return;
    }
    item.children.forEach((child) => this.collectLeaves(child, out));
  }

  private async runHandler(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean
  ): Promise<void> {
    const run = this.controller.createTestRun(request);
    try {
      await this.execute(run, request, token, clean);
    } finally {
      run.end();
    }
  }

  private async execute(
    run: vscode.TestRun,
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    clean: boolean
  ): Promise<void> {
    const excluded = new Set((request.exclude ?? []).map((i) => i.id));

    // Requested roots (everything when no include list is given).
    const allRoots: vscode.TestItem[] = [];
    this.controller.items.forEach((i) => allRoots.push(i));
    const runAll = !request.include || request.include.length === 0;
    let requested = runAll ? allRoots : [...request.include!];
    requested = requested.filter((i) => !excluded.has(i.id));

    // Drop items whose ancestor is also requested.
    const requestedIds = new Set(requested.map((i) => i.id));
    requested = requested.filter((i) => {
      for (let p = i.parent; p; p = p.parent) {
        if (requestedIds.has(p.id)) {
          return false;
        }
      }
      return true;
    });

    const leaves = new Map<string, vscode.TestItem>();
    for (const item of requested) {
      this.collectLeaves(item, leaves);
    }
    for (const id of excluded) {
      leaves.delete(id);
    }

    const nikExe = resolveNikExecutable();
    const cwd = workspaceRoot();
    if (!nikExe) {
      run.appendOutput('Nikrun: `nik` executable was not found. Configure `nikrun.cliPath`.\r\n');
      for (const leaf of leaves.values()) {
        run.errored(leaf, new vscode.TestMessage('`nik` executable was not found.'));
      }
      return;
    }

    for (const leaf of leaves.values()) {
      run.enqueued(leaf);
    }

    // Lookup by id: leaves plus their ancestors (for unit/class level output).
    const done = new Set<string>();
    const useFilter = !runAll && excluded.size === 0;
    const subArgs: string[] = ['--profile', getActiveProfile()];
    if (clean) {
      subArgs.push('--clean');
    }
    if (useFilter) {
      subArgs.push(...requested.map((i) => i.id));
    } else if (excluded.size > 0) {
      // Excluded items present: filter on the remaining individual leaves.
      subArgs.push(...Array.from(leaves.keys()));
    }

    let summaryReceived = false;
    let buildFailed = false;
    let stderrText = '';

    const failLeaf = (item: vscode.TestItem, ev: Extract<TestStreamEvent, { event: 'fail' }>): void => {
      const message = new vscode.TestMessage(
        [ev.exception, ev.message].filter((s) => s && s.length > 0).join(': ') || 'Test failed'
      );
      if (ev.file) {
        message.location = new vscode.Location(vscode.Uri.file(ev.file), lineToPosition(ev.line));
      }
      if (ev.kind === 'error') {
        run.errored(item, message, ev.durationMs);
      } else {
        run.failed(item, message, ev.durationMs);
      }
    };

    const onEvent = (ev: TestStreamEvent): void => {
      switch (ev.event) {
        case 'build': {
          if (!ev.success) {
            buildFailed = true;
            const text = formatDiagnostics(ev.diagnostics);
            const msg = new vscode.TestMessage(
              text.length > 0 ? `Build failed:\n${text}` : 'Build failed.'
            );
            run.appendOutput(toCrLf(`${msg.message}\n`));
            for (const leaf of leaves.values()) {
              run.errored(leaf, msg);
              done.add(leaf.id);
            }
          }
          break;
        }
        case 'start': {
          const item = leaves.get(ev.id);
          if (item) {
            run.started(item);
          }
          break;
        }
        case 'output': {
          const item = ev.id ? leaves.get(ev.id) : undefined;
          run.appendOutput(toCrLf(ev.text), undefined, item);
          break;
        }
        case 'pass': {
          const item = leaves.get(ev.id);
          if (item) {
            run.passed(item, ev.durationMs);
            done.add(item.id);
          }
          break;
        }
        case 'fail': {
          const item = leaves.get(ev.id);
          if (item) {
            failLeaf(item, ev);
            done.add(item.id);
          }
          break;
        }
        case 'ignore': {
          const item = leaves.get(ev.id);
          if (item) {
            run.skipped(item);
            done.add(item.id);
            if (ev.message) {
              run.appendOutput(toCrLf(`${ev.id}: ignored: ${ev.message}\n`), undefined, item);
            }
          }
          break;
        }
        case 'summary': {
          summaryReceived = true;
          const leaked = ev.leaks?.unfreedBlocks ?? 0;
          if (leaked > 0 && !buildFailed) {
            const msg = new vscode.TestMessage(
              `Memory leak detected: ${leaked} unfreed memory block(s) (heaptrc).`
            );
            const root = requested[0];
            if (root) {
              run.errored(root, msg);
            }
            run.appendOutput(toCrLf(`${msg.message}\n`));
          }
          if (ev.error) {
            run.appendOutput(toCrLf(`nik test: ${ev.error}\n`));
          }
          break;
        }
      }
    };

    let exitCode: number | null = null;
    try {
      exitCode = await spawnNikTestStream(nikExe, subArgs, cwd, onEvent, token, (text) => {
        stderrText += text;
      });
    } catch (err) {
      stderrText += String(err);
    }

    if (stderrText.trim().length > 0) {
      run.appendOutput(toCrLf(stderrText.endsWith('\n') ? stderrText : `${stderrText}\n`));
    }

    if (token.isCancellationRequested) {
      return;
    }
    for (const leaf of leaves.values()) {
      if (done.has(leaf.id)) {
        continue;
      }
      if (summaryReceived && exitCode !== null && !buildFailed) {
        run.skipped(leaf);
      } else {
        run.errored(
          leaf,
          new vscode.TestMessage(
            stderrText.trim() || `nik test terminated unexpectedly (exit code ${exitCode}).`
          )
        );
      }
    }
  }
}
