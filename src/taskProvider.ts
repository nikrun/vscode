import * as vscode from 'vscode';
import { buildGlobalNikArgs, getActiveProfile, resolveNikExecutable } from './cli';
import { nikTaskArgs } from './nikArgs';
import { Project, providedTaskTargets, ProvidedTaskTarget, taskDirectory } from './projectRoot';

/** The active project for `undefined`, else the project for `nik` started in that workspace folder. */
export type ProjectLookup = (folder?: string) => Project | undefined;

const MissingNikMessage =
  'Nikrun: the nik CLI was not found. Install the nik CLI or set nikrun.cliPath, then run the task again.';

/** A task execution that only prints `message` in the task terminal and fails with exit code 1. */
function failingExecution(message: string): vscode.CustomExecution {
  return new vscode.CustomExecution(async () => {
    const write = new vscode.EventEmitter<string>();
    const done = new vscode.EventEmitter<number>();
    return {
      onDidWrite: write.event,
      onDidClose: done.event,
      open: () => {
        write.fire(`${message}\r\n`);
        done.fire(1);
      },
      close: () => {
        write.dispose();
        done.dispose();
      }
    };
  });
}

interface NikTaskDefinition extends vscode.TaskDefinition {
  command: 'build' | 'test';
  profile?: string;
  clean?: boolean;
  coverage?: boolean;
  manifest?: string;
  filter?: string[];
}

export class NikTaskProvider implements vscode.TaskProvider {
  public static readonly NikTaskType = 'nik';

  constructor(
    private readonly projectFor: ProjectLookup,
    private readonly allProjects: () => readonly Project[]
  ) {}

  /** Build and test tasks for each project of the workspace (see `providedTaskTargets`). */
  public provideTasks(): vscode.ProviderResult<vscode.Task[]> {
    return providedTaskTargets(this.allProjects()).flatMap((target) => this.tasksFor(target));
  }

  private tasksFor(target: ProvidedTaskTarget): vscode.Task[] {
    const activeProfile = getActiveProfile();
    const suffix = target.projectName ? ` - ${target.projectName}` : '';
    const scope =
      (target.folder ? vscode.workspace.getWorkspaceFolder(vscode.Uri.file(target.folder)) : undefined) ??
      vscode.TaskScope.Workspace;
    const definition = (command: 'build' | 'test', clean: boolean): NikTaskDefinition => ({
      type: NikTaskProvider.NikTaskType,
      command,
      profile: activeProfile,
      ...(clean ? { clean } : {}),
      ...(target.manifest ? { manifest: target.manifest } : {})
    });
    return [
      this.createBuildTask(`build (${activeProfile})${suffix}`, definition('build', false), scope),
      this.createBuildTask(`build --clean (${activeProfile})${suffix}`, definition('build', true), scope),
      this.createTestTask(`test (${activeProfile})${suffix}`, definition('test', false), scope),
      this.createTestTask(`test --clean (${activeProfile})${suffix}`, definition('test', true), scope)
    ];
  }

  public resolveTask(task: vscode.Task): vscode.ProviderResult<vscode.Task> {
    const def = task.definition as NikTaskDefinition;
    if (def.command === 'build') {
      const label = def.clean
        ? `build --clean (${def.profile ?? getActiveProfile()})`
        : `build (${def.profile ?? getActiveProfile()})`;
      return this.createBuildTask(label, def, task.scope);
    }
    if (def.command === 'test') {
      const profile = def.profile ?? getActiveProfile();
      const label = def.clean ? `test --clean (${profile})` : `test (${profile})`;
      return this.createTestTask(label, def, task.scope);
    }
    return undefined;
  }

  public createTestTask(
    label: string,
    definition: NikTaskDefinition,
    scope: vscode.WorkspaceFolder | vscode.TaskScope = vscode.TaskScope.Workspace
  ): vscode.Task {
    const task = this.createNikTask('test', label, definition, scope);
    task.group = vscode.TaskGroup.Test;
    return task;
  }

  public createBuildTask(
    label: string,
    definition: NikTaskDefinition,
    scope: vscode.WorkspaceFolder | vscode.TaskScope = vscode.TaskScope.Workspace
  ): vscode.Task {
    const task = this.createNikTask('build', label, definition, scope);
    task.group = definition.clean ? vscode.TaskGroup.Rebuild : vscode.TaskGroup.Build;
    return task;
  }

  private createNikTask(
    command: 'build' | 'test',
    label: string,
    definition: NikTaskDefinition,
    scope: vscode.WorkspaceFolder | vscode.TaskScope
  ): vscode.Task {
    const nikExe = resolveNikExecutable();
    const args = nikTaskArgs({ ...definition, command }, getActiveProfile());

    // `nik` walks up from its working directory to the nearest nik.yaml: the project directory.
    const scopeFolder = typeof scope === 'object' && 'uri' in scope ? scope.uri.fsPath : undefined;
    const cwd = taskDirectory({
      explicitManifest: (definition.manifest ?? '').trim().length > 0,
      scopeFolder,
      firstFolder: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      project: this.projectFor(scopeFolder)
    });

    // Without a `nik` binary the task still exists (tasks.json, Run Task), but instead of
    // starting a made-up `nik` that fails with an obscure spawn error it says what is missing.
    const execution = nikExe
      ? new vscode.ProcessExecution(nikExe, buildGlobalNikArgs(args, false), cwd ? { cwd } : undefined)
      : failingExecution(MissingNikMessage);

    // Delegate Problems-panel diagnostics exclusively to `nik lsp` when enabled (avoids
    // duplicate entries and sticky build-task errors after editing); fall back to task
    // problemMatchers only when the user explicitly disabled `nik lsp`.
    const lspEnabled = vscode.workspace
      .getConfiguration('nikrun')
      .get<boolean>('lsp.enabled', true);
    const problemMatchers = lspEnabled ? [] : ['$nik-fpc', '$nik-manifest'];

    const task = new vscode.Task(
      definition,
      scope,
      label,
      'nik',
      execution,
      problemMatchers
    );
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Always,
      panel: vscode.TaskPanelKind.Shared,
      clear: true
    };
    return task;
  }
}
