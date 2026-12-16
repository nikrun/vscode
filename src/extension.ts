import * as path from 'path';
import * as vscode from 'vscode';
import {
  execNikJson,
  getActiveProfile,
  invalidateNikExecutable,
  InitProjectResponse,
  queryManifest,
  queryNikHostTarget,
  RemoteSdkListResponse,
  resolveNikExecutable,
  SdkListResponse
} from './cli';
import { hasDefaultBuildTask } from './buildKey';
import { NikDebugType } from './dapConfig';
import {
  NikDebugAdapterDescriptorFactory,
  NikDebugConfigurationProvider,
  NikDynamicDebugConfigurationProvider
} from './debugAdapter';
import { NikLspManager } from './lspClient';
import { InactiveRegionsController } from './inactiveRegionsController';
import { settingsImpact } from './lspSettings';
import { NikMcpProvider } from './mcpProvider';
import { nikLacksManifestCommand, nikTooOldMessage } from './manifestInfo';
import { errorMessage } from './nikJson';
import { runNikProgressOperation } from './operationRunner';
import { folderName, ManifestFileNames, ManifestGlob, Project, projectName } from './projectRoot';
import { ProjectTracker } from './projectTracker';
import { compareSdkPickItems, hostTriplets, sdkInstallArgs, SdkPickItem, sdkPickItem } from './sdkSelection';
import { SidebarNode } from './sidebarModel';
import { NikSidebarController } from './sidebarViews';
import { NikStatusBar } from './statusBar';
import { NikTaskProvider } from './taskProvider';
import { NikTestController } from './testController';
import { Version } from './version';

let projectTracker: ProjectTracker | undefined;
let lspManager: NikLspManager | undefined;
let inactiveRegions: InactiveRegionsController | undefined;
let statusBar: NikStatusBar | undefined;
let sidebar: NikSidebarController | undefined;
let testController: NikTestController | undefined;
let taskProvider: NikTaskProvider | undefined;
let debugConfigProvider: NikDebugConfigurationProvider | undefined;
let mcpProvider: NikMcpProvider | undefined;

function activeProject(): Project | undefined {
  return projectTracker?.active;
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
    'Nikrun (`nik`) executable was not found. Install the `nik` CLI or configure `nikrun.cliPath`.',
    'Open Settings'
  );
  if (action === 'Open Settings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'nikrun.cliPath');
  }
}

async function refreshAfterSdkChange(): Promise<void> {
  sidebar?.refresh('all');
  await statusBar?.refresh();
  await restartOrStartLsp();
}

async function refreshAfterPkgChange(): Promise<void> {
  sidebar?.refresh('dependencies');
  await restartOrStartLsp();
}

async function promptInstallSdkFlow(nikExe: string, preselectedVersion?: string, target?: string): Promise<void> {
  if (preselectedVersion && preselectedVersion.trim().length > 0) {
    const ver = preselectedVersion.trim();
    await runNikProgressOperation({
      nikExe,
      subArgs: ['sdk', ...sdkInstallArgs(ver, target)],
      title: target
        ? `Nikrun: Installing Free Pascal ${ver} SDK (${target})`
        : `Nikrun: Installing Free Pascal ${ver} SDK`,
      commandKind: 'sdk-install',
      log: (line) => lspManager?.log(line),
      showOutput: () => lspManager?.showOutput(),
      onSuccess: refreshAfterSdkChange
    });
    return;
  }

  try {
    const [remote, host] = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Nikrun: Fetching available Free Pascal SDKs...'
      },
      () =>
        Promise.all([
          execNikJson<RemoteSdkListResponse>(nikExe, ['sdk', 'list', '--remote']),
          queryNikHostTarget(nikExe)
        ])
    );

    const hostTarget = hostTriplets(host)[0];
    const uniqueVersions = Array.from(new Set(remote.compilers.map((s) => s.fpc.version)));
    const items = uniqueVersions
      .map((ver) => sdkPickItem(remote.compilers, ver, host))
      .filter((item): item is SdkPickItem => item !== undefined)
      .sort(compareSdkPickItems);
    if (items.length === 0) {
      void vscode.window.showWarningMessage(`Nikrun: No Free Pascal SDK is available for ${hostTarget}.`);
      return;
    }

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: `Select a Free Pascal SDK for ${hostTarget} to install or update`
    });
    if (!picked) {
      return;
    }

    await runNikProgressOperation({
      nikExe,
      subArgs: ['sdk', picked.subcommand, picked.version],
      title:
        picked.subcommand === 'update'
          ? `Nikrun: Updating Free Pascal ${picked.version} SDK`
          : `Nikrun: Installing Free Pascal ${picked.version} SDK`,
      commandKind: picked.subcommand === 'update' ? 'sdk-update' : 'sdk-install',
      log: (line) => lspManager?.log(line),
      showOutput: () => lspManager?.showOutput(),
      onSuccess: refreshAfterSdkChange
    });
  } catch (err) {
    void vscode.window.showErrorMessage(`Nikrun: Failed to query remote SDK index: ${errorMessage(err)}`);
  }
}

async function installOrBrowseSdk(preselectedVersion?: string, target?: string): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  await promptInstallSdkFlow(nikExe, preselectedVersion, target);
}

async function runUpdateInstalledCompilers(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  await runNikProgressOperation({
    nikExe,
    subArgs: ['sdk', 'update'],
    title: 'Nikrun: Updating installed Free Pascal SDKs',
    commandKind: 'sdk-update',
    log: (line) => lspManager?.log(line),
    showOutput: () => lspManager?.showOutput(),
    onSuccess: refreshAfterSdkChange
  });
}

function asSidebarNode(arg: unknown): SidebarNode | undefined {
  return arg && typeof arg === 'object' ? (arg as SidebarNode) : undefined;
}

async function openWorkspaceManifest(arg?: unknown): Promise<void> {
  const node = asSidebarNode(arg);
  const manifestPath =
    typeof arg === 'string'
      ? arg
      : typeof node?.manifestPath === 'string'
        ? node.manifestPath
        : activeProject()?.manifestPath;
  if (!manifestPath) {
    return;
  }
  const doc = await vscode.workspace.openTextDocument(manifestPath);
  await vscode.window.showTextDocument(doc);
}

async function activateProjectFromSidebar(arg?: unknown): Promise<void> {
  const tracker = projectTracker;
  if (!tracker) {
    return;
  }
  const node = asSidebarNode(arg);
  const candidate = node?.project ?? (arg && typeof arg === 'object' && 'manifestPath' in arg ? (arg as Project) : undefined);
  if (candidate) {
    tracker.choose(candidate);
  }
}

async function runFetchPackages(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  const project = activeProject();
  if (!project) {
    void vscode.window.showInformationMessage('Nikrun: No nik.yaml found in the workspace.');
    return;
  }
  await runNikProgressOperation({
    nikExe,
    subArgs: ['pkg', 'fetch'],
    title: 'Nikrun: Fetching packages',
    commandKind: 'pkg-fetch',
    cwd: project.dir,
    log: (line) => lspManager?.log(line),
    showOutput: () => lspManager?.showOutput(),
    onSuccess: refreshAfterPkgChange
  });
}

async function runUpdatePackages(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  const project = activeProject();
  if (!project) {
    void vscode.window.showInformationMessage('Nikrun: No nik.yaml found in the workspace.');
    return;
  }
  await runNikProgressOperation({
    nikExe,
    subArgs: ['pkg', 'update'],
    title: 'Nikrun: Updating packages',
    commandKind: 'pkg-update',
    cwd: project.dir,
    log: (line) => lspManager?.log(line),
    showOutput: () => lspManager?.showOutput(),
    onSuccess: refreshAfterPkgChange
  });
}

async function runUpdateSinglePackage(arg?: unknown): Promise<void> {
  const pkg = asSidebarNode(arg)?.packageItem;
  if (!pkg) {
    return;
  }
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  const project = activeProject();
  if (!project) {
    return;
  }
  await runNikProgressOperation({
    nikExe,
    subArgs: ['pkg', 'update', pkg.name],
    title: `Nikrun: Updating package ${pkg.name}`,
    commandKind: 'pkg-update',
    cwd: project.dir,
    log: (line) => lspManager?.log(line),
    showOutput: () => lspManager?.showOutput(),
    onSuccess: refreshAfterPkgChange
  });
}

async function openPackageDir(arg?: unknown): Promise<void> {
  const targetDir = typeof arg === 'string' ? arg : asSidebarNode(arg)?.revealPath;
  if (!targetDir) {
    return;
  }
  for (const name of ManifestFileNames) {
    const manifestUri = vscode.Uri.file(path.join(targetDir, name));
    try {
      await vscode.workspace.fs.stat(manifestUri);
      const doc = await vscode.workspace.openTextDocument(manifestUri);
      await vscode.window.showTextDocument(doc);
      return;
    } catch {
      // Try next manifest filename
    }
  }
  await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(targetDir));
}

async function revealPathInOs(arg?: unknown): Promise<void> {
  const targetPath = typeof arg === 'string' ? arg : asSidebarNode(arg)?.revealPath;
  if (!targetPath) {
    return;
  }
  await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(targetPath));
}

async function runUpdateSingleSdk(arg?: unknown): Promise<void> {
  const node = asSidebarNode(arg);
  const spec = node?.updateSpec;
  if (!spec) {
    return;
  }
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  const compilerVer = node?.compiler?.fpc.version;
  await runNikProgressOperation({
    nikExe,
    subArgs: ['sdk', ...spec.args],
    title: compilerVer ? `Nikrun: Updating Free Pascal ${compilerVer} SDK` : `Nikrun: ${spec.label}`,
    commandKind: 'sdk-update',
    log: (line) => lspManager?.log(line),
    showOutput: () => lspManager?.showOutput(),
    onSuccess: refreshAfterSdkChange
  });
}

async function runUninstallSdk(arg?: unknown): Promise<void> {
  const spec = asSidebarNode(arg)?.uninstallSpec;
  if (!spec) {
    return;
  }
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }
  const choice = await vscode.window.showWarningMessage(
    `Uninstall ${spec.label}?`,
    { modal: true },
    'Uninstall'
  );
  if (choice !== 'Uninstall') {
    return;
  }
  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Nikrun: Uninstalling ${spec.label}...`
      },
      () => execNikJson<unknown>(nikExe, ['sdk', ...spec.args])
    );
    await refreshAfterSdkChange();
    lspManager?.log(`[Nikrun] Uninstalled ${spec.label}.`);
    void vscode.window.showInformationMessage(`Nikrun: Uninstalled ${spec.label}.`);
  } catch (err) {
    const reason = errorMessage(err);
    lspManager?.log(`[Nikrun] Failed to uninstall ${spec.label}: ${reason}`);
    const action = await vscode.window.showErrorMessage(
      `Nikrun: Failed to uninstall ${spec.label}: ${reason}`,
      'Show Output'
    );
    if (action === 'Show Output') {
      lspManager?.showOutput();
    }
  }
}

async function initWorkspaceProject(): Promise<void> {
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return;
  }

  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) {
    void vscode.window.showWarningMessage('Nikrun: Open a folder first before running `nik init`.');
    return;
  }
  const folder =
    folders.length === 1
      ? folders[0]
      : await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Select the workspace folder for nik init' });
  if (!folder) {
    return;
  }
  const rootDir = folder.uri.fsPath;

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
    // Opening the new nik.yaml makes it the active project, which refreshes the status, the
    // tests and `nik lsp`.
    await projectTracker?.rescan();
    const doc = await vscode.workspace.openTextDocument(res.manifestPath);
    await vscode.window.showTextDocument(doc);
    void vscode.window.showInformationMessage(
      `Nikrun: Initialized ${res.kind} '${res.name}' (FPC ${res.fpcVersion}).`
    );
  } catch (err) {
    void vscode.window.showErrorMessage(`Nikrun init failed: ${errorMessage(err)}`);
  }
}

/** The profiles of the active project as `nik inspect manifest` lists them; undefined after a reported failure. */
async function projectProfiles(): Promise<string[] | undefined> {
  const manifestPath = activeProject()?.manifestPath;
  if (!manifestPath) {
    void vscode.window.showInformationMessage('Nikrun: No nik.yaml found in the workspace.');
    return undefined;
  }
  const nikExe = resolveNikExecutable();
  if (!nikExe) {
    await promptMissingCli();
    return undefined;
  }
  try {
    // `debug` always resolves, also when the stored profile is no longer defined in nik.yaml.
    return (await queryManifest(nikExe, manifestPath, 'debug')).profiles;
  } catch (err) {
    const reason = errorMessage(err);
    void vscode.window.showErrorMessage(
      nikLacksManifestCommand(reason)
        ? `Nikrun: ${nikTooOldMessage()}`
        : `Nikrun: Could not read the profiles of nik.yaml: ${reason}`
    );
    return undefined;
  }
}

async function updateActiveProfile(profileName: string): Promise<void> {
  const targetScope = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration('nikrun').update('profile', profileName, targetScope);
}

async function setProfileFromSidebar(arg?: unknown, targetProject?: unknown): Promise<void> {
  const node = asSidebarNode(arg);
  const profileName = typeof arg === 'string' ? arg : node?.profile;
  if (!profileName || profileName.trim().length === 0) {
    return;
  }
  if (targetProject && typeof targetProject === 'object' && 'manifestPath' in targetProject) {
    projectTracker?.choose(targetProject as Project);
  }
  await updateActiveProfile(profileName.trim());
}

async function selectActiveProfile(): Promise<void> {
  const profiles = await projectProfiles();
  if (!profiles) {
    return;
  }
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

  await updateActiveProfile(chosen.label);
}

/** Picks the active project among the manifests of the workspace. */
async function selectProject(): Promise<void> {
  const tracker = projectTracker;
  const projects = tracker?.projects ?? [];
  if (!tracker || projects.length === 0) {
    void vscode.window.showInformationMessage('Nikrun: No nik.yaml found in the workspace.');
    return;
  }
  const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const items = projects.map((project) => ({
    label: projectName(project),
    description:
      [
        multiRoot && project.relativeDir.length > 0 ? folderName(project) : undefined,
        project.key === tracker.active?.key ? 'active' : undefined
      ]
        .filter((part) => part !== undefined)
        .join(' · ') || undefined,
    detail: project.manifestPath,
    project
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Select the active Nikrun project for nik lsp, nik build and nik test'
  });
  if (picked) {
    tracker.choose(picked.project);
  }
}

async function executeBuildTask(clean: boolean): Promise<void> {
  if (!taskProvider) {
    return;
  }
  if (!resolveNikExecutable()) {
    await promptMissingCli();
    return;
  }
  const profile = getActiveProfile();
  const label = clean ? `build --clean (${profile})` : `build (${profile})`;
  const task = taskProvider.createBuildTask(label, {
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

/**
 * The path of the active file relative to its workspace folder, as VS Code matches the file
 * pattern of a pattern default build task against it; undefined outside a workspace folder.
 */
function activeFileInFolder(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  const folder = uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
  if (!uri || !folder) {
    return undefined;
  }
  return path.posix.relative(folder.uri.path, uri.path);
}

/** Ctrl+Shift+B in a Nikrun project: the user's own default build task wins over `nik build`. */
async function runBuildKey(): Promise<void> {
  if (hasDefaultBuildTask(configuredTaskLists(), activeFileInFolder())) {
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
    if (local.compilers.length === 0) {
      const choice = await vscode.window.showInformationMessage(
        'Nikrun: No Free Pascal SDK (compiler, units, and RTL sources) is installed yet. Would you like to install one now?',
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
  const tracker = new ProjectTracker(context.workspaceState);
  projectTracker = tracker;
  context.subscriptions.push(tracker);
  await tracker.rescan();

  const projectLookup = (folder?: string): Project | undefined =>
    folder ? tracker.projectIn(folder) : tracker.active;

  inactiveRegions = new InactiveRegionsController();
  lspManager = new NikLspManager(activeProject, {
    onInactiveRegions: (params) => inactiveRegions?.update(params),
    onStopped: () => inactiveRegions?.clear()
  });
  statusBar = new NikStatusBar((line) => lspManager?.log(line), activeProject);
  sidebar = new NikSidebarController(
    () => tracker.projects,
    activeProject,
    (line) => lspManager?.log(line)
  );
  taskProvider = new NikTaskProvider(projectLookup, () => tracker.projects);
  testController = new NikTestController(activeProject);
  mcpProvider = new NikMcpProvider(activeProject, Version);
  debugConfigProvider = new NikDebugConfigurationProvider(projectLookup, {
    log: (line) => lspManager?.log(line),
    onMissingCli: promptMissingCli,
    onSdkAutoInstalled: async () => {
      sidebar?.refresh('all');
      await statusBar?.refresh();
      await restartOrStartLsp();
    },
    showOutput: () => lspManager?.showOutput()
  });
  const debugAdapterFactory = new NikDebugAdapterDescriptorFactory((line) => lspManager?.log(line));

  context.subscriptions.push(
    inactiveRegions,
    lspManager,
    statusBar,
    sidebar,
    testController,
    mcpProvider,
    vscode.tasks.registerTaskProvider(NikTaskProvider.NikTaskType, taskProvider),
    vscode.debug.registerDebugConfigurationProvider(NikDebugType, debugConfigProvider),
    vscode.debug.registerDebugConfigurationProvider(
      NikDebugType,
      new NikDynamicDebugConfigurationProvider(projectLookup),
      vscode.DebugConfigurationProviderTriggerKind.Dynamic
    ),
    vscode.debug.registerDebugAdapterDescriptorFactory(NikDebugType, debugAdapterFactory),
    vscode.commands.registerCommand('nikrun.initProject', initWorkspaceProject),
    vscode.commands.registerCommand('nikrun.openManifest', openWorkspaceManifest),
    vscode.commands.registerCommand('nikrun.restartLanguageServer', async () => {
      invalidateNikExecutable();
      debugConfigProvider?.invalidate();
      sidebar?.refresh('all');
      await statusBar?.refresh();
      const ok = await restartOrStartLsp();
      if (ok) {
        void vscode.window.showInformationMessage('Nikrun: Language Server restarted.');
      }
    }),
    vscode.commands.registerCommand('nikrun.installSdk', (preselectedVersion?: unknown, target?: unknown) =>
      installOrBrowseSdk(
        typeof preselectedVersion === 'string' ? preselectedVersion : undefined,
        typeof target === 'string' ? target : undefined
      )
    ),
    vscode.commands.registerCommand('nikrun.updateSdk', runUpdateInstalledCompilers),
    vscode.commands.registerCommand('nikrun.selectProfile', selectActiveProfile),
    vscode.commands.registerCommand('nikrun.selectProject', selectProject),
    vscode.commands.registerCommand('nikrun.buildProject', () => executeBuildTask(false)),
    vscode.commands.registerCommand('nikrun.cleanBuildProject', () => executeBuildTask(true)),
    vscode.commands.registerCommand('nikrun.runBuildTask', runBuildKey),
    vscode.commands.registerCommand('nikrun.runTests', () => testController?.runAll(false)),
    vscode.commands.registerCommand('nikrun.runTestsClean', () => testController?.runAll(true)),
    vscode.commands.registerCommand('nikrun.runTestsWithCoverage', () => testController?.runAll(false, true)),
    vscode.commands.registerCommand('nikrun.refreshTests', () => testController?.refresh(true)),
    vscode.commands.registerCommand('nikrun.showOutput', () => lspManager?.showOutput()),
    vscode.commands.registerCommand('nikrun.refreshSidebar', () => sidebar?.refresh('all')),
    vscode.commands.registerCommand('nikrun.activateProject', activateProjectFromSidebar),
    vscode.commands.registerCommand('nikrun.setProfile', setProfileFromSidebar),
    vscode.commands.registerCommand('nikrun.fetchPackages', runFetchPackages),
    vscode.commands.registerCommand('nikrun.updatePackages', runUpdatePackages),
    vscode.commands.registerCommand('nikrun.updatePackage', runUpdateSinglePackage),
    vscode.commands.registerCommand('nikrun.openPackageDir', openPackageDir),
    vscode.commands.registerCommand('nikrun.uninstallSdk', runUninstallSdk),
    vscode.commands.registerCommand('nikrun.updateSingleSdk', runUpdateSingleSdk),
    vscode.commands.registerCommand('nikrun.revealPath', revealPathInOs)
  );

  // Refresh the Language Status and sidebar on nik.yaml / nik.lock edits. The project tracker follows created
  // and deleted manifests and workspace folder changes; the Test Explorer watches nik.yaml itself and honours
  // nikrun.test.autoRefresh.
  const manifestWatcher = vscode.workspace.createFileSystemWatcher(ManifestGlob);
  manifestWatcher.onDidChange(
    () => {
      sidebar?.refresh('all');
      void statusBar?.refresh();
    },
    null,
    context.subscriptions
  );
  const lockWatcher = vscode.workspace.createFileSystemWatcher('**/nik.lock');
  const refreshDependencies = (): void => {
    sidebar?.refresh('dependencies');
  };
  lockWatcher.onDidCreate(refreshDependencies, null, context.subscriptions);
  lockWatcher.onDidChange(refreshDependencies, null, context.subscriptions);
  lockWatcher.onDidDelete(refreshDependencies, null, context.subscriptions);
  context.subscriptions.push(manifestWatcher, lockWatcher);

  // Another active project (editor in another project, manifest created or deleted, folders
  // changed): only then `nik lsp` restarts, not on every editor switch.
  tracker.onDidChange(
    async (project) => {
      lspManager?.log(`[Nikrun] Active project: ${project ? project.manifestPath : 'none'}`);
      sidebar?.refresh('activeProject');
      await statusBar?.refresh();
      testController?.scheduleRefresh(true);
      mcpProvider?.refresh();
      await restartOrStartLsp();
    },
    null,
    context.subscriptions
  );

  context.subscriptions.push(
    // Only settings that select the toolchain or start `nik lsp` refresh or restart anything.
    // The language client applies `nikrun.trace.server` itself, and the Test Explorer reads
    // `nikrun.test.autoRefresh` on every change.
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      const impact = settingsImpact((section) => e.affectsConfiguration(section));
      if (impact.binary) {
        invalidateNikExecutable();
        debugConfigProvider?.invalidate();
      }
      if (impact.toolchain) {
        sidebar?.refresh('all');
        await statusBar?.refresh();
        testController?.scheduleRefresh(true);
      }
      if (impact.inactiveRegions) {
        inactiveRegions?.refreshSettings();
      }
      if (impact.inlayHints && !impact.server) {
        lspManager?.notifyInlayHintsChanged();
      }
      if (impact.mcp) {
        mcpProvider?.refresh();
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
      if (taskType === NikTaskProvider.NikTaskType) {
        sidebar?.refresh('dependencies');
        sidebar?.refresh('sdk');
        if (statusBar?.isProjectSdkMissing) {
          await statusBar.refresh();
          if (!statusBar.isProjectSdkMissing) {
            await restartOrStartLsp();
          }
        }
      }
    })
  );

  const initial = tracker.active;
  lspManager.log(`[Nikrun] Active project: ${initial ? initial.manifestPath : 'none'}`);
  await statusBar.refresh();
  await lspManager.start();
  void checkInitialOnboarding();
}

export async function deactivate(): Promise<void> {
  await lspManager?.shutdown();
}
