import * as vscode from 'vscode';
import {
  buildGlobalNikArgs,
  discoverProfilesFromManifest,
  getActiveProfile,
  resolveNikExecutable,
  runNikBuildRaw,
  verifyNikSupportsDap
} from './cli';
import {
  buildDapAdapterArgs,
  isZeroConfigDebugRequest,
  NikDebugType,
  normalizeNikLaunchConfig,
  parseNikBuildOutput,
  zeroConfigLaunch
} from './dapConfig';
import type { ProjectLookup } from './taskProvider';

export interface NikDebugCallbacks {
  readonly log: (line: string) => void;
  readonly onMissingCli: () => Promise<void>;
  readonly onSdkAutoInstalled: () => Promise<void>;
  readonly showOutput: () => void;
}

/**
 * Resolves `nik` debug configurations, supporting zero-config F5 launches and
 * automatic pre-launch `nik build` for Free Pascal & Object Pascal projects.
 */
export class NikDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  private verifiedDapExe: string | undefined;

  constructor(
    private readonly projectFor: ProjectLookup,
    private readonly callbacks: NikDebugCallbacks
  ) {}

  /** Clears cached `nik dap` capability verification (e.g. when `nikrun.cliPath` changes). */
  public invalidate(): void {
    this.verifiedDapExe = undefined;
  }

  public resolveDebugConfiguration(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): vscode.ProviderResult<vscode.DebugConfiguration> {
    if (isZeroConfigDebugRequest(config)) {
      const project = this.projectFor(folder?.uri.fsPath);
      const launch = zeroConfigLaunch(project, config);
      if (!launch) {
        void vscode.window.showWarningMessage('Nikrun: No nik.yaml found in the workspace to debug.');
        return undefined;
      }
      return launch as vscode.DebugConfiguration;
    }
    return config;
  }

  public async resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
    token?: vscode.CancellationToken
  ): Promise<vscode.DebugConfiguration | undefined> {
    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      await this.callbacks.onMissingCli();
      return undefined;
    }

    if (this.verifiedDapExe !== nikExe) {
      const preflight = await verifyNikSupportsDap(nikExe);
      if (!preflight.supported) {
        this.callbacks.log(
          `[Nikrun] Pre-flight check failed for '${nikExe} dap --help':\n${preflight.detail}`
        );
        const choice = await vscode.window.showWarningMessage(
          `Nikrun: The resolved CLI binary (${nikExe}) does not support 'nik dap' (likely an older build). Update ~/.nikrun/bin/nik or configure 'nikrun.cliPath'.`,
          'Configure cliPath',
          'Show Output'
        );
        if (choice === 'Configure cliPath') {
          await vscode.commands.executeCommand('workbench.action.openSettings', 'nikrun.cliPath');
        } else if (choice === 'Show Output') {
          this.callbacks.showOutput();
        }
        return undefined;
      }
      this.verifiedDapExe = nikExe;
    }

    const folderPath = folder?.uri.fsPath;
    const workspaceDir = folderPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const project = this.projectFor(folderPath);
    const normalized = normalizeNikLaunchConfig(config, {
      workspaceDir,
      project,
      activeProfile: getActiveProfile()
    });

    let program = normalized.program;
    let cwd = normalized.cwd;

    if (normalized.buildBeforeLaunch) {
      const buildCwd = cwd ?? project?.dir ?? workspaceDir;
      const raw = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Nikrun: Building (${normalized.profile})...`,
          cancellable: true
        },
        (_progress, progressToken) => {
          const cts = new vscode.CancellationTokenSource();
          const sub1 = token?.onCancellationRequested(() => cts.cancel());
          const sub2 = progressToken.onCancellationRequested(() => cts.cancel());
          return runNikBuildRaw(
            nikExe,
            {
              profile: normalized.profile,
              manifest: normalized.manifest,
              cwd: buildCwd
            },
            cts.token
          ).finally(() => {
            sub1?.dispose();
            sub2.dispose();
            cts.dispose();
          });
        }
      );

      if (raw.cancelled || token?.isCancellationRequested) {
        return undefined;
      }

      const outcome = parseNikBuildOutput(
        raw.stdout,
        raw.stderr,
        raw.runError,
        `nik build --profile ${normalized.profile}`
      );
      if (!outcome.ok) {
        this.callbacks.log(`[Nikrun] Pre-launch build failed: ${outcome.message}`);
        if (outcome.formattedDiagnostics.length > 0) {
          this.callbacks.log(outcome.formattedDiagnostics);
        }
        const action = await vscode.window.showErrorMessage(
          `Nikrun build failed: ${outcome.message}`,
          'Show Problems',
          'Show Output'
        );
        if (action === 'Show Problems') {
          await vscode.commands.executeCommand('workbench.actions.view.problems');
        } else if (action === 'Show Output') {
          this.callbacks.showOutput();
        }
        return undefined;
      }

      for (const warn of outcome.warnings) {
        this.callbacks.log(`[Nikrun] Build warning: ${warn}`);
      }
      if (outcome.sdkInstalled) {
        void this.callbacks.onSdkAutoInstalled();
      }
      if (!program) {
        program = outcome.binaryPath;
      }
      if (!cwd) {
        cwd = outcome.projectDir;
      }
    }

    if (!program) {
      void vscode.window.showErrorMessage(
        'Nikrun: No executable program configured for debugging. Set "program" or enable "buildBeforeLaunch".'
      );
      return undefined;
    }

    return {
      ...config,
      type: NikDebugType,
      request: 'launch',
      name: normalized.name,
      program,
      profile: normalized.profile,
      manifest: normalized.manifest,
      cwd,
      args: normalized.args,
      env: normalized.env,
      stopOnEntry: normalized.stopOnEntry,
      noDebug: normalized.noDebug
    };
  }
}

/**
 * Offers one configuration per `nik.yaml` profile in the Run and Debug view. Registered only for
 * dynamic configurations: a new launch.json gets the portable `initialConfigurations` of package.json
 * instead of absolute paths, and resolving stays with the one `NikDebugConfigurationProvider`, because
 * VS Code runs the resolve methods of every provider registered for the type (twice would build twice).
 */
export class NikDynamicDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly projectFor: ProjectLookup) {}

  public provideDebugConfigurations(
    folder: vscode.WorkspaceFolder | undefined
  ): vscode.ProviderResult<vscode.DebugConfiguration[]> {
    const project = this.projectFor(folder?.uri.fsPath);
    const base = zeroConfigLaunch(project) as vscode.DebugConfiguration | undefined;
    if (!base || !project) {
      return [];
    }

    const activeProfile = getActiveProfile();
    const configs: vscode.DebugConfiguration[] = [base];
    for (const profile of discoverProfilesFromManifest(project.manifestPath)) {
      if (profile === activeProfile) {
        continue;
      }
      configs.push({
        type: NikDebugType,
        request: 'launch',
        name: `Debug Nikrun Project (${profile})`,
        profile,
        cwd: project.dir,
        manifest: project.manifestPath
      });
    }
    return configs;
  }
}

/** Spawns `nik dap --stdio` for a VS Code debug session. */
export class NikDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
  constructor(private readonly log: (line: string) => void) {}

  public createDebugAdapterDescriptor(
    session: vscode.DebugSession
  ): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      throw new Error(
        'Nikrun (`nik`) executable was not found. Configure `nikrun.cliPath` or install Nikrun into `~/.nikrun/bin`.'
      );
    }

    const cfg = session.configuration ?? {};
    const profile =
      typeof cfg.profile === 'string' && cfg.profile.trim().length > 0
        ? cfg.profile.trim()
        : getActiveProfile();
    const manifest = typeof cfg.manifest === 'string' ? cfg.manifest : undefined;
    const cwd = typeof cfg.cwd === 'string' && cfg.cwd.trim().length > 0 ? cfg.cwd.trim() : undefined;
    const logFile = (vscode.workspace.getConfiguration('nikrun').get<string>('dap.logFile') ?? '').trim();

    const args = buildGlobalNikArgs(buildDapAdapterArgs({ profile, manifest, logFile }));
    this.log(`[Nikrun] Starting debug adapter: ${nikExe} ${args.join(' ')}${cwd ? ` (in ${cwd})` : ''}`);
    return new vscode.DebugAdapterExecutable(nikExe, args, cwd ? { cwd } : undefined);
  }
}
