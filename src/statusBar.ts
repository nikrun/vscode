import * as vscode from 'vscode';
import { getActiveProfile, queryManifest, resolveNikExecutable } from './cli';
import { queryToolchainStatus, StatusCommand, ToolchainStatus } from './manifestInfo';
import { ManifestLanguageId, Project, projectLocation } from './projectRoot';

const NIKRUN_LANGUAGE_SELECTOR: vscode.DocumentSelector = [
  { language: 'objectpascal' },
  { language: ManifestLanguageId },
  { pattern: '**/nik.yaml' },
  { pattern: '**/nik.yml' },
  { pattern: '**/nik.lock' }
];

export class NikStatusBar implements vscode.Disposable {
  private readonly toolchainItem: vscode.LanguageStatusItem;
  private profileItem: vscode.LanguageStatusItem | undefined;
  private projectItem: vscode.LanguageStatusItem | undefined;
  private refreshSeq = 0;
  private missingSdk = false;

  /** `project` returns the active Nikrun project, read at every refresh. */
  constructor(
    private readonly log: (line: string) => void,
    private readonly project: () => Project | undefined
  ) {
    this.toolchainItem = vscode.languages.createLanguageStatusItem(
      'nikrun.toolchain',
      NIKRUN_LANGUAGE_SELECTOR
    );
    this.toolchainItem.name = 'Nikrun Toolchain';
  }

  public get isProjectSdkMissing(): boolean {
    return this.missingSdk;
  }

  private ensureProfileItem(): vscode.LanguageStatusItem {
    if (!this.profileItem) {
      this.profileItem = vscode.languages.createLanguageStatusItem(
        'nikrun.profile',
        NIKRUN_LANGUAGE_SELECTOR
      );
      this.profileItem.name = 'Nikrun Profile';
    }
    return this.profileItem;
  }

  private clearProfileItem(): void {
    this.profileItem?.dispose();
    this.profileItem = undefined;
  }

  /** Names the active project when it is not simply the workspace folder. */
  private updateProjectItem(project: Project | undefined): void {
    const location = project
      ? projectLocation(project, vscode.workspace.workspaceFolders?.length ?? 0)
      : undefined;
    if (!location) {
      this.projectItem?.dispose();
      this.projectItem = undefined;
      return;
    }
    if (!this.projectItem) {
      this.projectItem = vscode.languages.createLanguageStatusItem('nikrun.project', NIKRUN_LANGUAGE_SELECTOR);
      this.projectItem.name = 'Nikrun Project';
    }
    this.projectItem.severity = vscode.LanguageStatusSeverity.Information;
    this.projectItem.text = `Project: ${location}`;
    this.projectItem.detail = 'Active project for nik lsp, nik build and nik test';
    this.projectItem.command = {
      title: 'Switch Project',
      command: 'nikrun.selectProject',
      tooltip: 'Select the active Nikrun project (nik.yaml)'
    };
  }

  public async refresh(): Promise<void> {
    const seq = ++this.refreshSeq;
    const nikExe = resolveNikExecutable();
    const project = this.project();
    const manifestPath = project?.manifestPath;
    this.updateProjectItem(project);

    if (!nikExe) {
      this.missingSdk = false;
      this.clearProfileItem();
      this.toolchainItem.busy = false;
      this.toolchainItem.severity = vscode.LanguageStatusSeverity.Error;
      this.toolchainItem.text = 'Nikrun CLI (nik) not found';
      this.toolchainItem.detail = 'Install the nik CLI or configure nikrun.cliPath';
      this.toolchainItem.command = {
        title: 'Open Settings',
        command: 'workbench.action.openSettings',
        arguments: ['nikrun.cliPath'],
        tooltip: 'Configure nikrun.cliPath in VS Code settings'
      };
      return;
    }

    if (!manifestPath) {
      this.missingSdk = false;
      this.clearProfileItem();
      this.toolchainItem.busy = false;
      this.toolchainItem.severity = vscode.LanguageStatusSeverity.Information;
      this.toolchainItem.text = '$(nikrun-icon) No nik.yaml in workspace';
      this.toolchainItem.detail = 'Initialize a Nikrun project manifest';
      this.toolchainItem.command = {
        title: 'Init Project',
        command: 'nikrun.initProject',
        tooltip: 'Initialize a Nikrun project (nik init)'
      };
      return;
    }

    const profile = getActiveProfile();
    const profItem = this.ensureProfileItem();
    profItem.severity = vscode.LanguageStatusSeverity.Information;
    profItem.text = `Profile: ${profile}`;
    profItem.detail = 'Active nik lsp & nik build profile';
    profItem.command = {
      title: 'Switch Profile',
      command: 'nikrun.selectProfile',
      tooltip: 'Select active nik.yaml profile for nik lsp and nik build'
    };

    this.toolchainItem.busy = true;
    const status = await queryToolchainStatus(
      (name) => queryManifest(nikExe, manifestPath, name),
      profile
    );
    if (seq !== this.refreshSeq) {
      return;
    }
    if (status.problem) {
      this.log(`[Nikrun] nik inspect manifest failed for ${manifestPath} (profile ${profile}): ${status.problem}`);
    }
    this.missingSdk = status.sdkMissing;
    if (status.undefinedProfile) {
      profItem.severity = vscode.LanguageStatusSeverity.Warning;
      profItem.text = `Profile: ${profile} (not in nik.yaml)`;
    }
    this.showToolchain(status);
  }

  private showToolchain(status: ToolchainStatus): void {
    const severities: Record<ToolchainStatus['severity'], vscode.LanguageStatusSeverity> = {
      information: vscode.LanguageStatusSeverity.Information,
      warning: vscode.LanguageStatusSeverity.Warning,
      error: vscode.LanguageStatusSeverity.Error
    };
    this.toolchainItem.busy = false;
    this.toolchainItem.severity = severities[status.severity];
    this.toolchainItem.text = status.text;
    this.toolchainItem.detail = status.detail;
    this.toolchainItem.command = toVscodeCommand(status.command);
  }

  public dispose(): void {
    this.toolchainItem.dispose();
    this.clearProfileItem();
    this.updateProjectItem(undefined);
  }
}

function toVscodeCommand(command: StatusCommand): vscode.Command {
  return {
    title: command.title,
    command: command.command,
    tooltip: command.tooltip,
    arguments: command.url ? [vscode.Uri.parse(command.url)] : command.arguments
  };
}
