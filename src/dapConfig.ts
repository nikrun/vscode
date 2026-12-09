/**
 * Pure configuration normalization and `nik build --json` parsing for `nik dap`,
 * kept free of the `vscode` API so it can be unit-tested at 100% coverage.
 */
import { dirname, isAbsolute, resolve } from 'path';
import type { TestBuildDiagnostic } from './cli';
import { errorMessage } from './nikJson';
import type { Project } from './projectRoot';
import { formatDiagnostics } from './testRunState';

/** VS Code debugger type contributed in package.json (`contributes.debuggers`). */
export const NikDebugType = 'nik';

/** Where standard I/O of the debugged program goes. */
export type NikDapConsole = 'externalTerminal' | 'internalConsole';

/** Default console mode in VS Code so interactive terminal apps get a real window out of the box. */
export const DefaultDapConsole: NikDapConsole = 'externalTerminal';

export interface DapLaunchConfigInput {
  readonly type?: unknown;
  readonly request?: unknown;
  readonly name?: unknown;
  readonly program?: unknown;
  readonly profile?: unknown;
  readonly manifest?: unknown;
  readonly cwd?: unknown;
  readonly args?: unknown;
  readonly env?: unknown;
  readonly noDebug?: unknown;
  readonly stopOnEntry?: unknown;
  readonly buildBeforeLaunch?: unknown;
  readonly preLaunchTask?: unknown;
  readonly console?: unknown;
}

export interface NormalizedNikLaunch {
  readonly name: string;
  readonly profile: string;
  readonly manifest?: string;
  readonly program?: string;
  readonly cwd?: string;
  readonly args: string[];
  readonly env: Record<string, string>;
  readonly noDebug: boolean;
  readonly stopOnEntry: boolean;
  readonly buildBeforeLaunch: boolean;
  readonly console: NikDapConsole;
}

export interface DapLaunchContext {
  readonly workspaceDir?: string;
  readonly project?: Project;
  readonly activeProfile: string;
  readonly defaultConsole?: unknown;
}

export interface DapAdapterArgsOptions {
  readonly profile: string;
  readonly manifest?: string;
  readonly logFile?: string;
}

export type NikBuildOutcome =
  | {
      readonly ok: true;
      readonly binaryPath: string;
      readonly projectDir: string;
      readonly sdkInstalled: boolean;
      readonly warnings: string[];
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly formattedDiagnostics: string;
    };

interface RawBuildPayload {
  readonly success?: unknown;
  readonly exitCode?: unknown;
  readonly error?: unknown;
  readonly project?: {
    readonly kind?: unknown;
    readonly name?: unknown;
    readonly projectDir?: unknown;
  };
  readonly toolchain?: {
    readonly sdkInstalled?: unknown;
  };
  readonly output?: {
    readonly binaryPath?: unknown;
  };
  readonly diagnostics?: unknown;
  readonly warnings?: unknown;
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeEnv(rawEnv: unknown): Record<string, string> {
  if (typeof rawEnv !== 'object' || rawEnv === null || Array.isArray(rawEnv)) {
    return {};
  }
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawEnv)) {
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      env[key] = String(val);
    }
  }
  return env;
}

/** True when VS Code invokes F5 without an existing `launch.json` configuration. */
export function isZeroConfigDebugRequest(raw: DapLaunchConfigInput): boolean {
  return !raw.type && !raw.request && !raw.name;
}

/**
 * Builds a launch configuration from the active Nikrun project for zero-config F5 debugging. `request`
 * is what VS Code sent: its fields (`noDebug` for Run Without Debugging) are kept.
 */
export function zeroConfigLaunch(
  project: Project | undefined,
  request: DapLaunchConfigInput = {}
): Record<string, unknown> | undefined {
  if (!project) {
    return undefined;
  }
  return {
    ...request,
    type: NikDebugType,
    request: 'launch',
    name: 'Debug Nikrun Project',
    cwd: project.dir,
    manifest: project.manifestPath
  };
}

/**
 * The configurations of the Run and Debug view: the zero-config launch with the active profile, then
 * one per other profile `nik inspect manifest` lists.
 */
export function profileLaunchConfigs(
  project: Project | undefined,
  profiles: readonly string[],
  activeProfile: string
): Record<string, unknown>[] {
  const base = zeroConfigLaunch(project);
  if (!base || !project) {
    return [];
  }
  const configs: Record<string, unknown>[] = [base];
  for (const profile of profiles) {
    if (profile === activeProfile) {
      continue;
    }
    configs.push({
      type: NikDebugType,
      request: 'launch',
      name: `Debug Nikrun Project (${profile})`,
      profile,
      cwd: project.dir,
      manifest: project.manifestPath
    });
  }
  return configs;
}

function parseConsoleMode(raw: unknown): NikDapConsole | undefined {
  const value = trimmedString(raw);
  if (value === 'externalTerminal' || value === 'internalConsole') {
    return value;
  }
  return undefined;
}

/** Why `nik dap` cannot run a configuration, or undefined when it can. */
export function launchConfigProblem(raw: DapLaunchConfigInput): string | undefined {
  if (raw.request !== undefined && raw.request !== 'launch') {
    return `nik dap starts programs ("request": "launch"); "${String(raw.request)}" is not supported.`;
  }
  if (raw.console !== undefined && trimmedString(raw.console) !== undefined && parseConsoleMode(raw.console) === undefined) {
    return `Unsupported "console" mode "${String(raw.console)}": expected "externalTerminal" or "internalConsole".`;
  }
  return undefined;
}

/** Resolves defaults, relative paths, and pre-launch build policy for a `nik` launch configuration. */
export function normalizeNikLaunchConfig(
  raw: DapLaunchConfigInput,
  context: DapLaunchContext
): NormalizedNikLaunch {
  const name = trimmedString(raw.name) ?? 'Debug Nikrun Project';
  const profile = trimmedString(raw.profile) ?? trimmedString(context.activeProfile) ?? 'debug';
  const explicitManifest = trimmedString(raw.manifest);

  let manifest: string | undefined;
  if (explicitManifest) {
    manifest =
      context.workspaceDir && !isAbsolute(explicitManifest)
        ? resolve(context.workspaceDir, explicitManifest)
        : explicitManifest;
  } else {
    manifest = context.project?.manifestPath;
  }

  const program = trimmedString(raw.program);
  const explicitCwd = trimmedString(raw.cwd);
  let cwd: string | undefined;
  if (explicitCwd) {
    cwd =
      context.workspaceDir && !isAbsolute(explicitCwd) ? resolve(context.workspaceDir, explicitCwd) : explicitCwd;
  } else {
    cwd = explicitManifest ? context.workspaceDir : context.project?.dir ?? context.workspaceDir;
  }
  const args = Array.isArray(raw.args) ? raw.args.map((item) => String(item)) : [];
  const env = normalizeEnv(raw.env);
  const noDebug = Boolean(raw.noDebug);
  const stopOnEntry = noDebug ? false : Boolean(raw.stopOnEntry);
  // A preLaunchTask builds already; nik dap then finds the program from nik.yaml.
  const buildBeforeLaunch =
    typeof raw.buildBeforeLaunch === 'boolean'
      ? raw.buildBeforeLaunch
      : program === undefined && trimmedString(raw.preLaunchTask) === undefined;
  const consoleMode = parseConsoleMode(raw.console) ?? parseConsoleMode(context.defaultConsole) ?? DefaultDapConsole;

  return {
    name,
    profile,
    manifest,
    program,
    cwd,
    args,
    env,
    noDebug,
    stopOnEntry,
    buildBeforeLaunch,
    console: consoleMode
  };
}

/** What a pre-launch build contributes to the launch configuration. */
export interface NikBuildResult {
  readonly binaryPath: string;
  readonly projectDir: string;
}

/**
 * The configuration handed to `nik dap`: the normalized settings, with program and cwd from the build
 * when the configuration names none. Without a build and without a program, `nik dap` resolves the
 * program from nik.yaml itself.
 */
export function finalNikLaunch(
  config: Record<string, unknown>,
  normalized: NormalizedNikLaunch,
  build: NikBuildResult | undefined
): Record<string, unknown> {
  return {
    ...config,
    type: NikDebugType,
    request: 'launch',
    name: normalized.name,
    program: normalized.program ?? (build?.binaryPath || undefined),
    profile: normalized.profile,
    manifest: normalized.manifest,
    cwd: normalized.cwd ?? build?.projectDir,
    args: normalized.args,
    env: normalized.env,
    stopOnEntry: normalized.stopOnEntry,
    noDebug: normalized.noDebug,
    console: normalized.console
  };
}

/** Command-line arguments (after global flags) for launching `nik dap --stdio`. */
export function buildDapAdapterArgs(options: DapAdapterArgsOptions): string[] {
  const profile = trimmedString(options.profile) ?? 'debug';
  const args = ['dap', '--stdio', '--profile', profile];
  const manifest = trimmedString(options.manifest);
  if (manifest) {
    args.push('--manifest', manifest);
  }
  const logFile = trimmedString(options.logFile);
  if (logFile) {
    args.push('--log-file', logFile);
  }
  return args;
}

/**
 * Interprets stdout/stderr from `nik build --json` for pre-launch debugging. With `programGiven` the
 * configuration names the program, so the build may be a library that program loads.
 */
export function parseNikBuildOutput(
  stdout: string,
  stderr: string,
  runError: Error | null,
  command: string,
  programGiven = false
): NikBuildOutcome {
  const out = stdout.trim();
  const err = stderr.trim();
  if (out.length === 0) {
    const fallback = err || runError?.message || `'${command}' printed no JSON.`;
    return { ok: false, message: fallback, formattedDiagnostics: '' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch (parseErr) {
    return {
      ok: false,
      message: `Failed to parse JSON from '${command}': ${err || errorMessage(parseErr)}`,
      formattedDiagnostics: ''
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      message: `'${command}' printed JSON that is not an object.`,
      formattedDiagnostics: ''
    };
  }

  const payload = parsed as RawBuildPayload;
  const diagnostics = Array.isArray(payload.diagnostics)
    ? (payload.diagnostics as TestBuildDiagnostic[])
    : undefined;
  const formattedDiagnostics = formatDiagnostics(diagnostics);

  if (payload.success === false) {
    const errText = trimmedString(payload.error);
    const exitCode = typeof payload.exitCode === 'number' ? payload.exitCode : undefined;
    const message =
      errText ??
      (formattedDiagnostics.length > 0
        ? formattedDiagnostics.split('\n')[0]
        : `'${command}' failed${exitCode !== undefined ? ` (exit code ${exitCode})` : ''}.`);
    return { ok: false, message, formattedDiagnostics };
  }

  const kind = trimmedString(payload.project?.kind);
  if (programGiven) {
    return {
      ok: true,
      binaryPath: '',
      projectDir: trimmedString(payload.project?.projectDir) ?? '',
      sdkInstalled: Boolean(payload.toolchain?.sdkInstalled),
      warnings: buildWarnings(payload.warnings)
    };
  }
  if (kind !== 'program') {
    const projectName = trimmedString(payload.project?.name) ?? 'project';
    const suffix = kind ? `declares a ${kind}` : 'is not a program';
    return {
      ok: false,
      message: `Cannot debug '${projectName}': nik.yaml ${suffix}, not an executable program.`,
      formattedDiagnostics
    };
  }

  const binaryPath = trimmedString(payload.output?.binaryPath);
  if (!binaryPath) {
    return {
      ok: false,
      message: `'${command}' succeeded without reporting output.binaryPath.`,
      formattedDiagnostics
    };
  }

  const projectDir = trimmedString(payload.project?.projectDir) ?? dirname(binaryPath);
  const sdkInstalled = Boolean(payload.toolchain?.sdkInstalled);
  return { ok: true, binaryPath, projectDir, sdkInstalled, warnings: buildWarnings(payload.warnings) };
}

function buildWarnings(raw: unknown): string[] {
  return Array.isArray(raw)
    ? raw
        .map((w) => (typeof w === 'object' && w !== null ? trimmedString((w as { message?: unknown }).message) : undefined))
        .filter((msg): msg is string => msg !== undefined)
    : [];
}
