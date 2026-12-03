import * as vscode from 'vscode';
import {
  buildGlobalNikArgs,
  discoverProfilesFromManifest,
  execNikJson,
  findWorkspaceManifestPath,
  formatShortCommit,
  getActiveProfile,
  getHostTargetOsCpu,
  invalidateNikExecutable,
  InitProjectResponse,
  RemoteSdkItem,
  RemoteSdkListResponse,
  resolveNikExecutable,
  SdkListResponse
} from './cli';
import { hasDefaultBuildTask } from './buildKey';
import { NikLspManager } from './lspClient';
import { settingsImpact } from './lspSettings';
import { errorMessage } from './nikJson';
import { NikStatusBar } from './statusBar';
import { NikTaskProvider } from './taskProvider';
import { NikTestController } from './testController';

const NIK_SDK_TASK_TYPE = 'nik-sdk';

let lspManager: NikLspManager | undefined;
let statusBar: NikStatusBar | undefined;
let testController: NikTestController | undefined;

async function updateWorkspaceContext(): Promise<void> {
  const rootDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const hasManifest = Boolean(findWorkspaceManifestPath(rootDir));
  await vscode.commands.executeCommand('setContext', 'nikrun.hasManifest', hasManifest);
}

async function restartOrStartLsp(): Promise<boolean> {
  if (!lspManager) {
    return false;
  }
  if (lspManager.isRunning) {
    return lspManager.restart();
  }
  return lspManager.start();
}

async function promptMissingCli(): Promise<void> {
  const action = await vscode.window.showWarningMessage(
    'Nikrun (`nik`) executable was not found. Configure `nikrun.cliPath` or install Nikrun into `~/.nikrun/bin`.',
    'Open Settings'
  );
  if (action === 'Open Settings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'nikrun.cliPath');
  }
}

async function executeSdkTask(nikExe: string, sdkArgs: string[], label: string): Promise<void> {
  const execution = new vscode.ProcessExecution(
    nikExe,
    buildGlobalNikArgs(['sdk', ...sdkArgs], false)
  );
  const task = new vscode.Task(
    { type: NIK_SDK_TASK_TYPE, args: sdkArgs },
    vscode.TaskScope.Workspace,
    label,
    'nik',
    execution,
    []
  );
  task.presentationOptions = {
    reveal: vscode.TaskRevealKind.Always,
    panel: vscode.TaskPanelKind.Shared,
    clear: true
  };
  await vscode.tasks.executeTask(task);
}

function pickHostRemoteEntry(entries: RemoteSdkItem[], version: string): RemoteSdkItem | undefined {
  const verEntries = entries.filter((s) => s.fpcVersion === version);
  const installed = verEntries.find((s) => s.installed);
  if (installed) {
    return installed;
  }
  const host = getHostTargetOsCpu();
  const exactHost = verEntries.find((s) => s.targetOs === host.os && s.targetCpu === host.cpu);
  if (exactHost) {
    return exactHost;
  }
  if (host.os === 'win64' && host.cpu === 'aarch64') {
    const winX64 = verEntries.find((s) => s.targetOs === 'win64' && s.targetCpu === 'x86_64');
    if (winX64) {
      return winX64;
    }
  }
  return verEntries[0];
}

async function promptInstallSdkFlow(nikExe: string, preselectedVersion?: string): Promise<void> {
  if (preselectedVersion && preselectedVersion.trim().length > 0) {
    const ver = preselectedVersion.trim();
    await executeSdkTask(nikExe, ['install', ver], `sdk install ${ver}`);
    return;
  }

  try {
    const remote = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Nikrun: Fetching available prebuilt Free Pascal SDKs...'
      },
      () => execNikJson<RemoteSdkListResponse>(nikExe, ['sdk', 'list', '--remote'])
    );

    const uniqueVersions = Array.from(new Set(remote.sdks.map((s) => s.fpcVersion)));
    const items: Array<vscode.QuickPickItem & { version: string; subcommand: 'install' | 'update' }> =
      uniqueVersions.map((ver) => {
        const entry = pickHostRemoteEntry(remote.sdks, ver);
        const remCommit = entry?.gitCommit ? formatShortCommit(entry.gitCommit) : '';
        if (entry?.installed && entry.updateAvailable) {
          const instCommit = formatShortCommit(entry.installedCommit);
          return {
            label: `$(sync) FPC ${ver}`,
            description: `Update available (${instCommit} -> ${remCommit || 'latest'})`,
            detail: `nik sdk update ${ver}`,
            version: ver,
            subcommand: 'update'
          };
        }
        if (entry?.installed) {
          const instCommit = formatShortCommit(entry.installedCommit ?? entry.gitCommit);
          return {
            label: `$(check) FPC ${ver}`,
            description: `Installed (${instCommit})`,
            detail: `nik sdk install ${ver}`,
            version: ver,
            subcommand: 'install'
          };
        }
        return {
          label: `$(cloud-download) FPC ${ver}`,
          description: remCommit ? `Download & Install (${remCommit})` : 'Download & Install',
          detail: `nik sdk install ${ver}`,
          version: ver,
          subcommand: 'install'
        };
      });

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a prebuilt Free Pascal SDK version to install or update in ~/.nikrun'
    });
    if (!picked) {
      return;
    }

    await executeSdkTask(
      nikExe,
      [picked.subcommand, picked.version],
      `sdk ${picked.subcommand} ${picked.version}`
    );
  } catch (err) {
    void vscode.window.showErrorMessage(`Nikrun: Failed to query remote SDK index: ${errorMessage(err)}`);
  }
}

async function installOrBrowseSdk(preselectedVersion?: string): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  await promptInstallSdkFlow(nikExe, preselectedVersion);
}

async function runUpdateInstalledSdks(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  await executeSdkTask(nikExe, ['update'], 'sdk update');
}

async function openWorkspaceManifest(): Promise<void> {
  const rootDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const manifestPath = findWorkspaceManifestPath(rootDir);
  if (!manifestPath) {
    return;
  }
  const doc = await vscode.workspace.openTextDocument(manifestPath);
  await vscode.window.showTextDocument(doc);
}

async function initWorkspaceProject(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }

  const rootDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!rootDir) {
    void vscode.window.showWarningMessage('Nikrun: Open a folder first before running `nik init`.');
    return;
  }

  const kindItems: Array<vscode.QuickPickItem & { flag: string }> = [
    {
      label: '$(terminal) Application (program)',
      description: 'Executable Free Pascal binary (`src/main.pas`)',
      flag: '--program'
    },
    {
      label: '$(SymbolLibrary) Shared Library (library)',
      description: 'Native `.dll` / `.so` / `.dylib` library',
      flag: '--lib'
    },
    {
      label: '$(package) Unit Package (package)',
      description: 'Reusable Object Pascal source unit collection',
      flag: '--pkg'
    }
  ];

  const chosenKind = await vscode.window.showQuickPick(kindItems, {
    placeHolder: 'Select project type for nik.yaml'
  });
  if (!chosenKind) {
    return;
  }

  try {
    const res = await execNikJson<InitProjectResponse>(nikExe, ['init', chosenKind.flag], rootDir);
    await updateWorkspaceContext();
    const doc = await vscode.workspace.openTextDocument(res.manifestPath);
    await vscode.window.showTextDocument(doc);
    await statusBar?.refresh();
    await restartOrStartLsp();
    void vscode.window.showInformationMessage(
      `Nikrun: Initialized ${res.kind} '${res.name}' (FPC ${res.fpcVersion}).`
    );
  } catch (err) {
    void vscode.window.showErrorMessage(`Nikrun init failed: ${errorMessage(err)}`);
  }
}

async function selectActiveProfile(): Promise<void> {
  const rootDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const profiles = discoverProfilesFromManifest(rootDir);
  const current = getActiveProfile();

  const items: vscode.QuickPickItem[] = profiles.map((name) => ({
    label: name,
    description: name === current ? 'active' : undefined
  }));

  const chosen = await vscode.window.showQuickPick(items, {
    placeHolder: 'Select active nik.yaml profile for nik lsp and nik build'
  });
  if (!chosen || chosen.label === current) {
    return;
  }

  const targetScope = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;

  await vscode.workspace.getConfiguration('nikrun').update('profile', chosen.label, targetScope);
}

async function executeBuildTask(clean: boolean): Promise<void> {
  if (!resolveNikExecutable()) {
    await promptMissingCli();
    return;
  }
  const provider = new NikTaskProvider();
  const profile = getActiveProfile();
  const label = clean ? `build --clean (${profile})` : `build (${profile})`;
  const task = provider.createBuildTask(label, {
    type: NikTaskProvider.NikTaskType,
    command: 'build',
    profile,
    clean
  });
  await vscode.tasks.executeTask(task);
}

/** The `tasks` arrays of the user, workspace and folder tasks.json files. */
function configuredTaskLists(): unknown[] {
  const workspace = vscode.workspace.getConfiguration('tasks').inspect<unknown>('tasks');
  const lists: unknown[] = [workspace?.globalValue, workspace?.workspaceValue];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    lists.push(vscode.workspace.getConfiguration('tasks', folder.uri).inspect<unknown>('tasks')?.workspaceFolderValue);
  }
  return lists;
}

/** Ctrl+Shift+B in a Nikrun project: the user's own default build task wins over `nik build`. */
async function runBuildKey(): Promise<void> {
  if (hasDefaultBuildTask(configuredTaskLists())) {
    await vscode.commands.executeCommand('workbench.action.tasks.build');
    return;
  }
  await executeBuildTask(false);
}

async function checkInitialOnboarding(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    return;
  }
  try {
    const local = await execNikJson<SdkListResponse>(nikExe, ['sdk', 'list']);
    if (local.sdks.length === 0) {
      const choice = await vscode.window.showInformationMessage(
        'Nikrun: No Free Pascal SDK is installed in ~/.nikrun yet. Would you like to install one now?',
        'Install SDK'
      );
      if (choice === 'Install SDK') {
        await promptInstallSdkFlow(nikExe);
      }
    }
  } catch (err) {
    // A background check: no notification, but the reason stays visible in the output channel
    lspManager?.log(`[Nikrun] SDK onboarding check failed (nik sdk list): ${errorMessage(err)}`);
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  lspManager = new NikLspManager();
  statusBar = new NikStatusBar((line) => lspManager?.log(line));
  const taskProvider = new NikTaskProvider();
  testController = new NikTestController();

  context.subscriptions.push(
    lspManager,
    statusBar,
    testController,
    vscode.tasks.registerTaskProvider(NikTaskProvider.NikTaskType, taskProvider),
    vscode.commands.registerCommand('nikrun.initProject', initWorkspaceProject),
    vscode.commands.registerCommand('nikrun.openManifest', openWorkspaceManifest),
    vscode.commands.registerCommand('nikrun.restartLanguageServer', async () => {
      invalidateNikExecutable();
      await statusBar?.refresh();
      const ok = await restartOrStartLsp();
      if (ok) {
        void vscode.window.showInformationMessage('Nikrun: Language Server restarted.');
      }
    }),
    vscode.commands.registerCommand('nikrun.installSdk', (preselectedVersion?: unknown) =>
      installOrBrowseSdk(typeof preselectedVersion === 'string' ? preselectedVersion : undefined)
    ),
    vscode.commands.registerCommand('nikrun.updateSdks', runUpdateInstalledSdks),
    vscode.commands.registerCommand('nikrun.selectProfile', selectActiveProfile),
    vscode.commands.registerCommand('nikrun.buildProject', () => executeBuildTask(false)),
    vscode.commands.registerCommand('nikrun.cleanBuildProject', () => executeBuildTask(true)),
    vscode.commands.registerCommand('nikrun.runBuildTask', runBuildKey),
    vscode.commands.registerCommand('nikrun.runTests', () => testController?.runAll(false)),
    vscode.commands.registerCommand('nikrun.runTestsClean', () => testController?.runAll(true)),
    vscode.commands.registerCommand('nikrun.refreshTests', () => testController?.refresh(true)),
    vscode.commands.registerCommand('nikrun.showOutput', () => lspManager?.showOutput())
  );

  // Refresh LanguageStatusItem on nik.yaml edits; restart LSP if nik.yaml is created/deleted externally.
  // The Test Explorer watches nik.yaml itself and honours nikrun.test.autoRefresh.
  const manifestWatcher = vscode.workspace.createFileSystemWatcher('**/nik.{yaml,yml}');
  manifestWatcher.onDidChange(
    () => {
      void statusBar?.refresh();
    },
    null,
    context.subscriptions
  );
  const restartOnCreateOrDelete = async (): Promise<void> => {
    await updateWorkspaceContext();
    await statusBar?.refresh();
    await restartOrStartLsp();
  };
  manifestWatcher.onDidCreate(restartOnCreateOrDelete, null, context.subscriptions);
  manifestWatcher.onDidDelete(restartOnCreateOrDelete, null, context.subscriptions);
  context.subscriptions.push(manifestWatcher);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      await updateWorkspaceContext();
      await statusBar?.refresh();
      testController?.scheduleRefresh(true);
      await restartOrStartLsp();
    }),
    // Only settings that select the toolchain or start `nik lsp` refresh or restart anything.
    // The language client applies `nikrun.trace.server` itself, and the Test Explorer reads
    // `nikrun.test.autoRefresh` on every change.
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      const impact = settingsImpact((section) => e.affectsConfiguration(section));
      if (impact.binary) {
        invalidateNikExecutable();
      }
      if (impact.toolchain) {
        await statusBar?.refresh();
        testController?.scheduleRefresh(true);
      }
      if (impact.server) {
        await restartOrStartLsp();
      }
    }),
    vscode.tasks.onDidEndTaskProcess(async (e) => {
      if (e.exitCode !== 0) {
        return;
      }
      const taskType = e.execution.task.definition.type;
      if (taskType === NIK_SDK_TASK_TYPE) {
        await statusBar?.refresh();
        await restartOrStartLsp();
      } else if (taskType === NikTaskProvider.NikTaskType && statusBar?.isProjectSdkMissing) {
        await statusBar.refresh();
        if (!statusBar.isProjectSdkMissing) {
          await restartOrStartLsp();
        }
      }
    })
  );

  await updateWorkspaceContext();
  await statusBar.refresh();
  await lspManager.start();
  void checkInitialOnboarding();
}

export async function deactivate(): Promise<void> {
  await lspManager?.shutdown();
}
