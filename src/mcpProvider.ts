import * as vscode from 'vscode';
import { getActiveProfile, resolveNikExecutable } from './cli';
import { McpEnabledSetting, McpProviderId, resolveMcpServerSpec } from './mcpConfig';
import { Project } from './projectRoot';

export class NikMcpProvider implements vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  private readonly registration: vscode.Disposable | undefined;

  constructor(
    private readonly project: () => Project | undefined,
    private readonly extensionVersion: string
  ) {
    const lmApi = (vscode as unknown as { lm?: typeof vscode.lm }).lm;
    if (
      lmApi &&
      typeof lmApi.registerMcpServerDefinitionProvider === 'function' &&
      typeof vscode.McpStdioServerDefinition === 'function'
    ) {
      this.registration = lmApi.registerMcpServerDefinitionProvider(McpProviderId, {
        onDidChangeMcpServerDefinitions: this.onDidChangeEmitter.event,
        provideMcpServerDefinitions: () => this.provideDefinitions()
      });
    }
  }

  public refresh(): void {
    this.onDidChangeEmitter.fire();
  }

  public dispose(): void {
    this.registration?.dispose();
    this.onDidChangeEmitter.dispose();
  }

  private provideDefinitions(): vscode.McpStdioServerDefinition[] {
    const cfg = vscode.workspace.getConfiguration('nikrun');
    const enabled = cfg.get<boolean>('mcp.enabled', true);
    const nikrunHome = (cfg.get<string>('nikrunHome') ?? '').trim();
    const active = this.project();
    const spec = resolveMcpServerSpec({
      enabled,
      nikExecutable: resolveNikExecutable(),
      nikrunHome,
      profile: getActiveProfile(),
      projectDir: active?.dir,
      manifestPath: active?.manifestPath,
      extensionVersion: this.extensionVersion
    });
    if (!spec) {
      return [];
    }
    const def = new vscode.McpStdioServerDefinition(spec.label, spec.command, spec.args, {}, spec.version);
    def.cwd = vscode.Uri.file(spec.cwd);
    return [def];
  }
}

export { McpEnabledSetting, McpProviderId };
