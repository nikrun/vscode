import { InactiveRegionsSettings } from './inactiveRegions';
import { InlayHintsSettings } from './inlayHints';
import { McpSettings } from './mcpConfig';

/**
 * Id of the `nik lsp` language client. vscode-languageclient reads the trace level from the
 * setting `<id>.trace.server`, so the id must match the contributed `nikrun.trace.server`.
 */
export const LspClientId = 'nikrun';

/** The setting vscode-languageclient reads (and applies live) for the JSON-RPC trace. */
export const TraceServerSetting = `${LspClientId}.trace.server`;

/** Settings that decide which `nik` binary runs: a change needs a new lookup. */
export const BinarySettings: readonly string[] = ['nikrun.cliPath', 'nikrun.nikrunHome'];

/** Settings that select the `nik` binary, its home or the profile: they change what `nik` reports. */
export const ToolchainSettings: readonly string[] = [...BinarySettings, 'nikrun.profile'];

/** Settings that change how the `nik lsp` process is started: a change needs a server restart. */
export const ServerSettings: readonly string[] = [
  ...ToolchainSettings,
  'nikrun.lsp.enabled',
  'nikrun.lsp.logFile',
  'nikrun.lsp.checkProjectOnSave'
];

export interface SettingsImpact {
  /** The `nik` binary must be looked up again. */
  readonly binary: boolean;
  /** Status bar and Test Explorer must be refreshed. */
  readonly toolchain: boolean;
  /** The language server must be restarted (or started, or stopped). */
  readonly server: boolean;
  /** Inactive region decorations must be refreshed. */
  readonly inactiveRegions: boolean;
  /** Inlay hints configuration must be sent to `nik lsp`. */
  readonly inlayHints: boolean;
  /** MCP server definitions must be refreshed (`nik mcp`). */
  readonly mcp: boolean;
}

/**
 * Classifies a configuration change. `affects` is `ConfigurationChangeEvent.affectsConfiguration`.
 * Settings in neither list (such as `nikrun.trace.server` or `nikrun.test.autoRefresh`) are read
 * where they are used and need neither a refresh nor a restart.
 */
export function settingsImpact(affects: (section: string) => boolean): SettingsImpact {
  return {
    binary: BinarySettings.some(affects),
    toolchain: ToolchainSettings.some(affects),
    server: ServerSettings.some(affects),
    inactiveRegions: InactiveRegionsSettings.some(affects),
    inlayHints: InlayHintsSettings.some(affects),
    mcp: McpSettings.some(affects)
  };
}
