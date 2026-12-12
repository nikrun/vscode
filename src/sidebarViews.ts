import * as vscode from 'vscode';
import {
  getActiveProfile,
  PackageListResponse,
  queryPackages,
  querySdkList,
  queryWorkspaceManifests,
  resolveNikExecutable,
  SdkListResponse
} from './cli';
import { RecursiveManifestEntry } from './manifestInfo';
import { errorMessage } from './nikJson';
import { Project, projectKey } from './projectRoot';
import {
  buildDependenciesTree,
  buildProjectsTree,
  buildSdksTree,
  SidebarCommand,
  SidebarNode
} from './sidebarModel';

export type SidebarRefreshScope = 'all' | 'activeProject' | 'projects' | 'dependencies' | 'sdks';

interface WorkspaceManifestsSnapshot {
  readonly manifests: Record<string, RecursiveManifestEntry>;
  readonly workspaceError?: string;
}

class StaticTreeProvider implements vscode.TreeDataProvider<SidebarNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<SidebarNode | undefined>();
  public readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly loadRoot: () => Promise<SidebarNode[]>) {}

  public refresh(): void {
    this.changed.fire(undefined);
  }

  public getTreeItem(element: SidebarNode): vscode.TreeItem {
    const state =
      element.collapsible === 'expanded'
        ? vscode.TreeItemCollapsibleState.Expanded
        : element.collapsible === 'collapsed'
          ? vscode.TreeItemCollapsibleState.Collapsed
          : vscode.TreeItemCollapsibleState.None;

    const item = new vscode.TreeItem(element.label, state);
    item.id = element.id;
    item.description = element.description;
    if (element.tooltip) {
      item.tooltip = new vscode.MarkdownString(element.tooltip);
    }
    if (element.icon) {
      item.iconPath = new vscode.ThemeIcon(
        element.icon,
        element.iconColor ? new vscode.ThemeColor(element.iconColor) : undefined
      );
    }
    item.contextValue = element.contextValue;
    if (element.command) {
      item.command = toVscodeCommand(element.command);
    }
    return item;
  }

  public getChildren(element?: SidebarNode): Promise<SidebarNode[]> {
    if (element) {
      return Promise.resolve([...(element.children ?? [])]);
    }
    return this.loadRoot();
  }

  public dispose(): void {
    this.changed.dispose();
  }
}

function toVscodeCommand(cmd: SidebarCommand): vscode.Command {
  if (cmd.openFile) {
    return {
      command: 'vscode.open',
      title: cmd.title,
      arguments: [vscode.Uri.file(cmd.openFile)]
    };
  }
  if (cmd.openUrl) {
    return {
      command: 'vscode.open',
      title: cmd.title,
      arguments: [vscode.Uri.parse(cmd.openUrl)]
    };
  }
  return {
    command: cmd.command,
    title: cmd.title,
    arguments: cmd.arguments ? [...cmd.arguments] : undefined
  };
}

/** Coordinates the three Nikrun Activity Bar views (`Projects`, `Dependencies`, `SDKs`). */
export class NikSidebarController implements vscode.Disposable {
  private readonly projectsProvider: StaticTreeProvider;
  private readonly dependenciesProvider: StaticTreeProvider;
  private readonly sdksProvider: StaticTreeProvider;
  private readonly disposables: vscode.Disposable[] = [];
  private manifestsCache: { signature: string; promise: Promise<WorkspaceManifestsSnapshot | undefined> } | undefined;

  constructor(
    private readonly projects: () => readonly Project[],
    private readonly activeProject: () => Project | undefined,
    private readonly log: (line: string) => void
  ) {
    this.projectsProvider = new StaticTreeProvider(() => this.loadProjectsRoot());
    this.dependenciesProvider = new StaticTreeProvider(() => this.loadDependenciesRoot());
    this.sdksProvider = new StaticTreeProvider(() => this.loadSdksRoot());

    this.disposables.push(
      this.projectsProvider,
      this.dependenciesProvider,
      this.sdksProvider,
      vscode.window.createTreeView('nikrun.projectsView', {
        treeDataProvider: this.projectsProvider,
        showCollapseAll: true
      }),
      vscode.window.createTreeView('nikrun.dependenciesView', {
        treeDataProvider: this.dependenciesProvider,
        showCollapseAll: true
      }),
      vscode.window.createTreeView('nikrun.sdksView', {
        treeDataProvider: this.sdksProvider,
        showCollapseAll: true
      })
    );
  }

  public refresh(scope: SidebarRefreshScope = 'all'): void {
    if (scope === 'all' || scope === 'projects' || scope === 'sdks') {
      this.manifestsCache = undefined;
    }
    if (scope === 'all' || scope === 'activeProject' || scope === 'projects') {
      this.projectsProvider.refresh();
    }
    if (scope === 'all' || scope === 'activeProject' || scope === 'dependencies') {
      this.dependenciesProvider.refresh();
    }
    if (scope === 'all' || scope === 'activeProject' || scope === 'sdks') {
      this.sdksProvider.refresh();
    }
  }

  private getWorkspaceManifests(): Promise<WorkspaceManifestsSnapshot | undefined> {
    const nikExe = resolveNikExecutable();
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!nikExe || folders.length === 0) {
      return Promise.resolve(undefined);
    }
    const profile = getActiveProfile();
    const projectKeys = this.projects()
      .map((p) => p.manifestPath)
      .sort()
      .join('|');
    const signature = `${nikExe}\0${profile}\0${projectKeys}`;
    if (!this.manifestsCache || this.manifestsCache.signature !== signature) {
      const promise = Promise.all(folders.map((folder) => queryWorkspaceManifests(nikExe, folder.uri.fsPath, profile)))
        .then((lists): WorkspaceManifestsSnapshot => {
          const manifests: Record<string, RecursiveManifestEntry> = {};
          for (const entries of lists) {
            for (const entry of entries) {
              manifests[projectKey(entry.projectDir, process.platform)] = entry;
            }
          }
          return { manifests };
        })
        .catch((err): WorkspaceManifestsSnapshot => {
          const message = errorMessage(err);
          this.log(`[Nikrun] Sidebar recursive manifest query failed: ${message}`);
          return { manifests: {}, workspaceError: message };
        });
      this.manifestsCache = { signature, promise };
    }
    return this.manifestsCache.promise;
  }

  private async loadProjectsRoot(): Promise<SidebarNode[]> {
    const nikExe = resolveNikExecutable();
    const active = this.activeProject();
    const snapshot = await this.getWorkspaceManifests();
    return buildProjectsTree({
      projects: this.projects(),
      activeProject: active,
      activeProfile: getActiveProfile(),
      manifests: snapshot?.manifests,
      workspaceError: snapshot?.workspaceError,
      nikMissing: !nikExe,
      workspaceFolderCount: vscode.workspace.workspaceFolders?.length ?? 0
    });
  }

  private async loadDependenciesRoot(): Promise<SidebarNode[]> {
    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      return buildDependenciesTree({ nikMissing: true });
    }
    const active = this.activeProject();
    if (!active) {
      return [];
    }
    const profile = getActiveProfile();
    let res: PackageListResponse | undefined;
    let errText: string | undefined;
    try {
      res = await queryPackages(nikExe, active.manifestPath, profile);
    } catch (err) {
      errText = errorMessage(err);
      this.log(`[Nikrun] Sidebar package query failed: ${errText}`);
    }
    return buildDependenciesTree({
      nikMissing: false,
      packages: res?.packages,
      error: errText,
      lockPath: res?.lockPath
    });
  }

  private async loadSdksRoot(): Promise<SidebarNode[]> {
    const nikExe = resolveNikExecutable();
    if (!nikExe) {
      return buildSdksTree({ nikMissing: true });
    }
    const active = this.activeProject();
    const [sdkResult, snapshot] = await Promise.all([
      querySdkList(nikExe)
        .then((list): { list: SdkListResponse; error?: undefined } => ({ list }))
        .catch((err): { list?: undefined; error: string } => {
          const message = errorMessage(err);
          this.log(`[Nikrun] Sidebar SDK query failed: ${message}`);
          return { error: message };
        }),
      this.getWorkspaceManifests()
    ]);
    const activeEntry = active ? snapshot?.manifests[active.key] : undefined;
    return buildSdksTree({
      nikMissing: false,
      sdkList: sdkResult.list,
      error: sdkResult.error,
      activeManifest: activeEntry?.ok ? activeEntry.info : undefined
    });
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
