import * as vscode from 'vscode';
import {
  findProjects,
  ManifestExcludeGlob,
  ManifestGlob,
  Project,
  projectInFolder,
  ProjectSelection,
  selectProject
} from './projectRoot';

/** workspaceState key of the last active project (its manifest path). */
const RememberedProjectKey = 'nikrun.activeProject';

function folderPaths(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}

function activeEditorFile(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === 'file' ? uri.fsPath : undefined;
}

/**
 * The one active Nikrun project of the workspace (rules in projectRoot.ts). Follows the active
 * editor, manifests created or deleted and workspace folder changes, keeps the context keys
 * `nikrun.hasManifest` and `nikrun.hasMultipleProjects` up to date, remembers the project in the
 * workspace state and fires `onDidChange` only when the project (its manifest) changes.
 */
export class ProjectTracker implements vscode.Disposable {
  private manifests: string[] = [];
  private current: Project | undefined;
  private scanSeq = 0;
  private contextKeys: string | undefined;
  private readonly changed = new vscode.EventEmitter<Project | undefined>();
  private readonly disposables: vscode.Disposable[] = [];

  /** Fires with the new active project when its directory changes (also to none). */
  public readonly onDidChange = this.changed.event;

  constructor(private readonly state: vscode.Memento) {
    const watcher = vscode.workspace.createFileSystemWatcher(ManifestGlob);
    watcher.onDidCreate(() => void this.rescan(), null, this.disposables);
    watcher.onDidDelete(() => void this.rescan(), null, this.disposables);
    this.disposables.push(
      watcher,
      this.changed,
      vscode.window.onDidChangeActiveTextEditor(() => this.apply(selectProject(this.selection(activeEditorFile())))),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.rescan())
    );
  }

  /** The active project, if the workspace has one. */
  public get active(): Project | undefined {
    return this.current;
  }

  /** All projects of the workspace, for a picker. */
  public get projects(): Project[] {
    return findProjects(this.selection(undefined));
  }

  /** The project for `nik` started in workspace folder `folder` (a folder-scoped task). */
  public projectIn(folder: string): Project | undefined {
    return projectInFolder(this.selection(undefined), this.current, folder);
  }

  /** Searches the workspace for manifests again and selects the active project. */
  public async rescan(): Promise<void> {
    const seq = ++this.scanSeq;
    const uris = await vscode.workspace.findFiles(ManifestGlob, ManifestExcludeGlob);
    if (seq !== this.scanSeq) {
      return; // a later scan supersedes this one
    }
    this.manifests = uris.filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath);
    this.apply(selectProject(this.selection(activeEditorFile())));
  }

  /**
   * Makes `project` active (picked by the user). The next switch of the active editor or change of
   * the manifests selects again, with `project` as the remembered one.
   */
  public choose(project: Project): void {
    this.apply(project);
  }

  private selection(activeFile: string | undefined): ProjectSelection {
    return {
      platform: process.platform,
      folders: folderPaths(),
      manifests: this.manifests,
      activeFile,
      remembered: this.state.get<string>(RememberedProjectKey)
    };
  }

  private apply(next: Project | undefined): void {
    const previous = this.current;
    this.current = next;
    if (next && this.state.get<string>(RememberedProjectKey) !== next.manifestPath) {
      void this.state.update(RememberedProjectKey, next.manifestPath);
    }
    this.updateContextKeys();
    // The same directory may switch from nik.yml to a new nik.yaml, which `nik` then reads.
    if (previous?.key !== next?.key || previous?.manifestPath !== next?.manifestPath) {
      this.changed.fire(next);
    }
  }

  private updateContextKeys(): void {
    const hasManifest = this.current !== undefined;
    const hasMultiple = this.projects.length > 1;
    const keys = `${hasManifest}/${hasMultiple}`;
    if (keys === this.contextKeys) {
      return;
    }
    this.contextKeys = keys;
    void vscode.commands.executeCommand('setContext', 'nikrun.hasManifest', hasManifest);
    void vscode.commands.executeCommand('setContext', 'nikrun.hasMultipleProjects', hasMultiple);
  }

  public dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
