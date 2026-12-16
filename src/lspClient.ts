import * as vscode from 'vscode';
import {
  CloseAction,
  ErrorAction,
  Executable,
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  State
} from 'vscode-languageclient/node';
import {
  buildGlobalNikArgs,
  getActiveProfile,
  resolveNikExecutable,
  verifyNikSupportsLsp
} from './cli';
import { CrashRestarts } from './crashRestarts';
import { InactiveRegionsNotification } from './inactiveRegions';
import { InlayHintOptions, normalizeInlayHintOptions } from './inlayHints';
import { LspClientId } from './lspSettings';
import { nikLspArgs } from './nikArgs';
import { ManifestLanguageId, Project } from './projectRoot';
import { Version } from './version';
import {
  LspFileChangeType,
  LspWatchedFileEvent,
  toRenamedWatchedFileEvents,
  toWatchedFileEvents,
  WatchedUriLike
} from './watchedPaths';

export interface NikLspCallbacks {
  readonly onInactiveRegions?: (params: unknown) => void;
  readonly onStopped?: () => void;
}

export class NikLspManager implements vscode.Disposable {
  private client: LanguageClient | undefined;
  private syncWatcher: vscode.FileSystemWatcher | undefined;
  private folderWatchDisposables: vscode.Disposable[] = [];
  private lifecycleChain: Promise<void> = Promise.resolve();
  private readonly outputChannel: vscode.OutputChannel;
  private shutdownDone: Promise<void> | undefined;
  private channelDisposed = false;

  /** `project` returns the active Nikrun project, read at every start of `nik lsp`. */
  constructor(
    private readonly project: () => Project | undefined,
    private readonly callbacks?: NikLspCallbacks
  ) {
    this.outputChannel = vscode.window.createOutputChannel('Nikrun Language Server');
    this.outputChannel.appendLine(`[Nikrun] Extension nikrun.vscode ${Version} loaded.`);
  }

  public get isRunning(): boolean {
    return this.client !== undefined && this.client.state === State.Running;
  }

  public showOutput(): void {
    this.outputChannel.show(true);
  }

  private readInlayHintOptions(): InlayHintOptions {
    const cfg = vscode.workspace.getConfiguration('nikrun');
    return normalizeInlayHintOptions({
      parameterNames: cfg.get<unknown>('inlayHints.parameterNames'),
      parameterPassMode: cfg.get<unknown>('inlayHints.parameterPassMode'),
      blockEndings: cfg.get<unknown>('inlayHints.blockEndings'),
      blockEndingMinLines: cfg.get<unknown>('inlayHints.blockEndingMinLines'),
      enumValues: cfg.get<unknown>('inlayHints.enumValues'),
      constTypes: cfg.get<unknown>('inlayHints.constTypes'),
      manifestHints: cfg.get<unknown>('inlayHints.manifestHints')
    });
  }

  public notifyInlayHintsChanged(): void {
    if (!this.client || this.client.state !== State.Running) {
      return;
    }
    void this.client.sendNotification('workspace/didChangeConfiguration', {
      settings: {
        nikrun: {
          inlayHints: this.readInlayHintOptions()
        }
      }
    });
  }

  /** Writes a line to the Nikrun output channel (also used outside the language server). */
  public log(line: string): void {
    if (!this.channelDisposed) {
      this.outputChannel.appendLine(line);
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.lifecycleChain.then(operation, operation);
    this.lifecycleChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public start(): Promise<boolean> {
    return this.enqueue(() => this.startInternal());
  }

  public stop(): Promise<void> {
    return this.enqueue(() => this.stopInternal());
  }

  public restart(): Promise<boolean> {
    return this.enqueue(async () => {
      await this.stopInternal();
      return this.startInternal();
    });
  }

  private async startInternal(): Promise<boolean> {
    if (this.shutdownDone) {
      return false;
    }
    const cfg = vscode.workspace.getConfiguration('nikrun');
    if (!cfg.get<boolean>('lsp.enabled', true)) {
      await this.stopInternal();
      return false;
    }

    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      this.outputChannel.appendLine(
        '[Nikrun] Could not locate `nik` executable. Install the `nik` CLI or configure `nikrun.cliPath`.'
      );
      return false;
    }

    // Pre-flight check: verify that the resolved `nik` binary actually supports `nik lsp`
    // before handing it to vscode-languageclient (avoids EPIPE crash loops on older binaries).
    const preflight = await verifyNikSupportsLsp(nikExe);
    if (!preflight.supported) {
      this.outputChannel.appendLine(
        `[Nikrun] Pre-flight check failed for '${nikExe} lsp --help':\n${preflight.detail}`
      );
      const choice = await vscode.window.showWarningMessage(
        `Nikrun: The resolved CLI binary (${nikExe}) does not support 'nik lsp' (likely an older build). Update the nik CLI or configure 'nikrun.cliPath'.`,
        'Configure cliPath',
        'Show Output'
      );
      if (choice === 'Configure cliPath') {
        await vscode.commands.executeCommand('workbench.action.openSettings', 'nikrun.cliPath');
      } else if (choice === 'Show Output') {
        this.showOutput();
      }
      return false;
    }

    await this.stopInternal();

    // Without `--manifest`, `nik lsp` only takes the nik.yaml in the first workspace folder;
    // `--manifest` makes it use the active project, wherever it lies in the workspace.
    const project = this.project();
    const lspSubArgs = nikLspArgs({
      profile: getActiveProfile(),
      manifest: project?.manifestPath,
      logFile: cfg.get<string>('lsp.logFile'),
      checkProjectOnSave: cfg.get<boolean>('lsp.checkProjectOnSave', true)
    });

    const args = buildGlobalNikArgs(lspSubArgs);
    const cwd = project?.dir ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    const runExecutable: Executable = {
      command: nikExe,
      args,
      options: cwd ? { cwd } : undefined
    };

    const serverOptions: ServerOptions = {
      run: runExecutable,
      debug: runExecutable
    };

    const crashRestarts = new CrashRestarts();
    this.syncWatcher = vscode.workspace.createFileSystemWatcher(
      '**/*.{yaml,yml,lock,pas,pp,dpr,lpr,inc}'
    );

    const clientOptions: LanguageClientOptions = {
      documentSelector: [
        { scheme: 'file', language: 'objectpascal' },
        { scheme: 'untitled', language: 'objectpascal' },
        { scheme: 'file', language: ManifestLanguageId },
        { scheme: 'file', pattern: '**/nik.yaml' },
        { scheme: 'file', pattern: '**/nik.yml' }
      ],
      initializationOptions: {
        inlayHints: this.readInlayHintOptions()
      },
      outputChannel: this.outputChannel,
      synchronize: {
        fileEvents: this.syncWatcher
      },
      errorHandler: {
        error: () => ({ action: ErrorAction.Continue }),
        closed: () => {
          if (crashRestarts.shouldRestart()) {
            return { action: CloseAction.Restart };
          }
          return {
            action: CloseAction.DoNotRestart,
            message: 'Nikrun Language Server crashed repeatedly within a few minutes and was not restarted. Check the Nikrun Language Server output channel for details.'
          };
        }
      }
    };

    this.outputChannel.appendLine(`[Nikrun] Starting: ${nikExe} ${args.join(' ')}${cwd ? ` (in ${cwd})` : ''}`);
    // The id also selects the trace setting the client reads: `nikrun.trace.server`.
    const nextClient = new LanguageClient(
      LspClientId,
      'Nikrun Free Pascal Language Server',
      serverOptions,
      clientOptions
    );
    nextClient.onNotification(InactiveRegionsNotification, (params: unknown) => {
      this.callbacks?.onInactiveRegions?.(params);
    });

    try {
      await nextClient.start();
      this.client = nextClient;
      this.registerWorkspaceOperationForwarders(nextClient);
      return true;
    } catch (err) {
      this.outputChannel.appendLine(`[Nikrun] Failed to start language server: ${String(err)}`);
      return false;
    }
  }

  private registerWorkspaceOperationForwarders(activeClient: LanguageClient): void {
    const toLike = (u: vscode.Uri): WatchedUriLike => ({
      scheme: u.scheme,
      fsPath: u.fsPath,
      uri: u.toString()
    });
    const forward = (changes: LspWatchedFileEvent[]): void => {
      if (changes.length === 0 || this.client !== activeClient || activeClient.state !== State.Running) {
        return;
      }
      void activeClient.sendNotification('workspace/didChangeWatchedFiles', { changes });
    };

    this.folderWatchDisposables = [
      vscode.workspace.onDidCreateFiles((e) => {
        forward(toWatchedFileEvents(e.files.map(toLike), LspFileChangeType.Created));
      }),
      vscode.workspace.onDidDeleteFiles((e) => {
        forward(toWatchedFileEvents(e.files.map(toLike), LspFileChangeType.Deleted));
      }),
      vscode.workspace.onDidRenameFiles((e) => {
        forward(
          toRenamedWatchedFileEvents(
            e.files.map((f) => ({ oldUri: toLike(f.oldUri), newUri: toLike(f.newUri) }))
          )
        );
      })
    ];
  }

  private async stopInternal(): Promise<void> {
    const current = this.client;
    this.client = undefined;
    const watcher = this.syncWatcher;
    this.syncWatcher = undefined;
    const opWatchers = this.folderWatchDisposables;
    this.folderWatchDisposables = [];
    try {
      if (current && current.needsStop()) {
        await current.stop();
      }
    } catch (err) {
      this.outputChannel.appendLine(`[Nikrun] Ignored error while stopping client: ${String(err)}`);
    } finally {
      for (const d of opWatchers) {
        d.dispose();
      }
      watcher?.dispose();
      this.callbacks?.onStopped?.();
    }
  }

  /**
   * Stops the language server and only then disposes the output channel, which the client
   * still writes to while it stops. Later starts are refused; calling it again is harmless.
   */
  public shutdown(): Promise<void> {
    if (!this.shutdownDone) {
      this.shutdownDone = this.stop().finally(() => {
        this.channelDisposed = true;
        this.outputChannel.dispose();
      });
    }
    return this.shutdownDone;
  }

  /** `deactivate` awaits `shutdown`; this covers disposal without it. */
  public dispose(): void {
    void this.shutdown();
  }
}
