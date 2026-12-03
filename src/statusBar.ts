import * as vscode from 'vscode';
import {
  execNikJson,
  getActiveProfile,
  readManifestFpcVersion,
  resolveNikExecutable,
  SdkListResponse
} from './cli';
import { errorMessage } from './nikJson';
import { Project, projectLocation } from './projectRoot';
import { formatShortCommit } from './sdkSelection';

const NIKRUN_LANGUAGE_SELECTOR: vscode.DocumentSelector = [
  { language: 'objectpascal' },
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
      this.toolchainItem.detail = 'Install nik into ~/.nikrun/bin or configure nikrun.cliPath';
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

    const configuredFpc = readManifestFpcVersion(manifestPath);

    this.toolchainItem.busy = true;
    try {
      const sdkList = await execNikJson<SdkListResponse>(nikExe, ['sdk', 'list']);
      if (seq !== this.refreshSeq) {
        return;
      }

      this.toolchainItem.busy = false;

      if (!configuredFpc) {
        this.missingSdk = false;
        this.toolchainItem.severity = vscode.LanguageStatusSeverity.Warning;
        this.toolchainItem.text = 'FPC: Missing toolchain.fpc';
        this.toolchainItem.detail = 'Set toolchain.fpc in nik.yaml';
        this.toolchainItem.command = {
          title: 'Open nik.yaml',
          command: 'nikrun.openManifest',
          tooltip: 'Open workspace nik.yaml'
        };
        return;
      }

      const match = sdkList.sdks.find((s) => s.fpcVersion === configuredFpc);
      if (match) {
        this.missingSdk = false;
        this.toolchainItem.severity = vscode.LanguageStatusSeverity.Information;
        this.toolchainItem.text = `$(nikrun-icon) FPC ${match.fpcVersion}`;
        this.toolchainItem.detail = `${match.targetTriplet} · ${formatShortCommit(match.gitCommit)} (nik.yaml)`;
        this.toolchainItem.command = {
          title: 'Open nik.yaml',
          command: 'nikrun.openManifest',
          tooltip: 'Open workspace nik.yaml'
        };
      } else {
        this.missingSdk = true;
        this.toolchainItem.severity = vscode.LanguageStatusSeverity.Warning;
        this.toolchainItem.text = `FPC ${configuredFpc} not installed`;
        this.toolchainItem.detail = 'Required by nik.yaml for nik lsp';
        this.toolchainItem.command = {
          title: 'Install SDK',
          command: 'nikrun.installSdk',
          arguments: [configuredFpc],
          tooltip: `Install Free Pascal ${configuredFpc} into ~/.nikrun`
        };
      }
    } catch (err) {
      if (seq !== this.refreshSeq) {
        return;
      }
      const reason = errorMessage(err);
      this.log(`[Nikrun] SDK check failed (nik sdk list): ${reason}`);
      this.missingSdk = false;
      this.toolchainItem.busy = false;
      this.toolchainItem.severity = vscode.LanguageStatusSeverity.Error;
      this.toolchainItem.text = 'FPC: SDK check failed';
      this.toolchainItem.detail = reason;
      this.toolchainItem.command = {
        title: 'Show Output',
        command: 'nikrun.showOutput',
        tooltip: 'Open Nikrun Language Server output channel'
      };
    }
  }

  public dispose(): void {
    this.toolchainItem.dispose();
    this.clearProfileItem();
    this.updateProjectItem(undefined);
  }
}
