/**
 * Pure configuration and argument builder for registering `nik mcp` with VS Code's
 * `McpServerDefinitionProvider` API, kept free of the `vscode` API.
 */

/** Must match `contributes.mcpServerDefinitionProviders[].id` in `package.json`. */
export const McpProviderId = 'nikrun.mcp';

/** Human-readable server name shown in VS Code Chat's MCP tools picker. */
export const McpServerLabel = 'Nikrun';

/** Setting controlling automatic `nik mcp` registration in Nikrun workspaces. */
export const McpEnabledSetting = 'nikrun.mcp.enabled';

/** Settings whose change requires firing `onDidChangeMcpServerDefinitions`. */
export const McpSettings: readonly string[] = [
  McpEnabledSetting,
  'nikrun.cliPath',
  'nikrun.nikrunHome',
  'nikrun.profile'
];

export interface NikMcpOptions {
  readonly nikrunHome?: string;
  readonly profile: string;
  readonly manifest?: string;
}

export function nikMcpStdioArgs(options: NikMcpOptions): string[] {
  const args: string[] = ['--no-color'];
  const home = (options.nikrunHome ?? '').trim();
  if (home.length > 0) {
    args.push('--nikrun-home', home);
  }
  const profile = options.profile.trim() || 'debug';
  args.push('mcp', '--stdio', '--profile', profile);
  const manifest = (options.manifest ?? '').trim();
  if (manifest.length > 0) {
    args.push('--manifest', manifest);
  }
  return args;
}

export interface McpServerSpecInput {
  readonly enabled: boolean;
  readonly nikExecutable: string | undefined;
  readonly nikrunHome?: string;
  readonly profile: string;
  readonly projectDir?: string;
  readonly manifestPath?: string;
  readonly extensionVersion: string;
}

export interface McpServerSpec {
  readonly label: string;
  readonly command: string;
  readonly args: string[];
  readonly cwd: string;
  readonly version: string;
}

/**
 * Resolves the stdio MCP server definition for the active Nikrun project, or `undefined` when
 * disabled, outside a Nikrun workspace (`nik.yaml`), or when `nik` is not installed.
 */
export function resolveMcpServerSpec(input: McpServerSpecInput): McpServerSpec | undefined {
  if (!input.enabled || !input.nikExecutable) {
    return undefined;
  }
  const manifest = (input.manifestPath ?? '').trim();
  const cwd = (input.projectDir ?? '').trim();
  if (manifest.length === 0 || cwd.length === 0) {
    return undefined;
  }
  const profile = input.profile.trim() || 'debug';
  return {
    label: McpServerLabel,
    command: input.nikExecutable,
    args: nikMcpStdioArgs({
      nikrunHome: input.nikrunHome,
      profile,
      manifest
    }),
    cwd,
    version: `${input.extensionVersion}:${profile}`
  };
}
