import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { nikCommandArgs, NikCommandOptions } from './nikArgs';
import { findNikExecutable, NikExecutableCache, NikLookup } from './nikExecutable';
import {
  ManifestInfo,
  manifestArgs,
  parseManifestInfo,
  parseRecursiveManifests,
  recursiveManifestArgs,
  RecursiveManifestEntry
} from './manifestInfo';
import { parseNikJson } from './nikJson';
import {
  parseProgressStreamLine,
  ProgressStreamEvent,
  splitNdjsonBuffer
} from './progressStream';
import { HostTarget, RemoteCompilerEntry, SdkChannel, sdkHostTarget } from './sdkSelection';
import type { CoverageReport } from './testCoverage';

export interface PlatformTriplet {
  os: string;
  cpu: string;
  triplet: string;
}

export interface InstalledCompilerItem {
  id: string;
  channel: SdkChannel;
  fpc: { version: string };
  git: { ref?: string; commit?: string | null };
  host: PlatformTriplet;
  crossCpus?: string[];
  builtAtUtc?: string;
  installPath: string;
  sizeBytes?: number;
  updateAvailable?: boolean;
  latestCommit?: string | null;
}

export interface InstalledTargetUnitsItem {
  id: string;
  channel: SdkChannel;
  fpc: { version: string };
  git: { ref?: string; commit?: string | null };
  target: PlatformTriplet;
  builtAtUtc?: string;
  installPath: string;
  sizeBytes?: number;
}

export interface InstalledCrossToolsItem {
  id: string;
  version: string;
  host: PlatformTriplet;
  targetOs: string;
  targets: string[];
  builtAtUtc?: string;
  installPath: string;
  sizeBytes?: number;
}

export interface InstalledSysrootItem {
  id: string;
  baseline: string;
  distro: string;
  target: PlatformTriplet;
  dynamicLinker?: string;
  builtAtUtc?: string;
  installPath: string;
  sizeBytes?: number;
}

export interface RemoteCompilerItem extends RemoteCompilerEntry {
  id: string;
  host: PlatformTriplet;
  sizeBytes: number;
  installedId?: string | null;
}

export interface SdkListResponse {
  nikrunHome: string;
  totalSizeBytes?: number;
  compilers: InstalledCompilerItem[];
  targetUnits?: InstalledTargetUnitsItem[];
  crossTools?: InstalledCrossToolsItem[];
  sysroots?: InstalledSysrootItem[];
}

export interface PackageItem {
  id: string;
  name: string;
  kind: string;
  scope: 'build' | 'test';
  cached: boolean;
  direct: boolean;
  overriddenLocally: boolean;
  url: string | null;
  subpath: string | null;
  version: string | null;
  rev: string | null;
  integrity: string | null;
  rootDir: string | null;
}

export interface PackageListResponse {
  manifestPath: string;
  lockPath: string | null;
  lockUpdated: boolean;
  packages: PackageItem[];
}

export interface InitProjectResponse {
  success: boolean;
  projectDir: string;
  manifestPath: string;
  kind: string;
  name: string;
  fpcVersion: string;
  usedTemplate: boolean;
  templatePath: string | null;
  createdFiles: string[];
}

export interface RemoteSdkListResponse {
  releaseTag: string;
  compilers: RemoteCompilerItem[];
}

function nikrunSetting(key: string): string {
  return (vscode.workspace.getConfiguration('nikrun').get<string>(key) ?? '').trim();
}

function currentLookup(): NikLookup {
  return {
    platform: process.platform,
    cliPath: nikrunSetting('cliPath'),
    nikrunHomeSetting: nikrunSetting('nikrunHome'),
    nikrunHomeEnv: process.env.NIKRUN_HOME,
    homeDir: os.homedir(),
    pathEnv: process.env.PATH
  };
}

export function getActiveProfile(): string {
  const cfg = vscode.workspace.getConfiguration('nikrun');
  const prof = (cfg.get<string>('profile') ?? 'debug').trim();
  return prof.length > 0 ? prof : 'debug';
}

function isExecutableFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

const nikExecutable = new NikExecutableCache(
  () => findNikExecutable(currentLookup(), isExecutableFile),
  isExecutableFile
);

/**
 * The `nik` binary: `nikrun.cliPath`, else `bin/` of the Nikrun home, else `PATH` (see
 * nikExecutable.ts). The result is cached until `invalidateNikExecutable()`.
 */
export function resolveNikExecutable(): string | undefined {
  return nikExecutable.get();
}

/** Forgets the cached `nik` binary; the next use looks it up again. */
export function invalidateNikExecutable(): void {
  nikExecutable.invalidate();
}

export function buildGlobalNikArgs(subArgs: string[], includeNoColor = true): string[] {
  const args: string[] = includeNoColor ? ['--no-color'] : [];
  const explicitHome = nikrunSetting('nikrunHome');
  if (explicitHome.length > 0) {
    args.push('--nikrun-home', explicitHome);
  }
  args.push(...subArgs);
  return args;
}

function verifyNikSubcommand(nikExe: string, subcommand: 'lsp' | 'dap'): Promise<{ supported: boolean; detail: string }> {
  return new Promise((resolve) => {
    cp.execFile(
      nikExe,
      ['--no-color', subcommand, '--help'],
      { windowsHide: true, timeout: 5000 },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ supported: true, detail: stdout.trim() });
          return;
        }
        const combined = `${stderr ?? ''}\n${stdout ?? ''}\n${err.message ?? ''}`.trim();
        resolve({ supported: false, detail: combined });
      }
    );
  });
}

export function verifyNikSupportsLsp(nikExe: string): Promise<{ supported: boolean; detail: string }> {
  return verifyNikSubcommand(nikExe, 'lsp');
}

export function verifyNikSupportsDap(nikExe: string): Promise<{ supported: boolean; detail: string }> {
  return verifyNikSubcommand(nikExe, 'dap');
}

export interface RawNikCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly runError: Error | null;
  readonly cancelled: boolean;
}

/** Spawns `nik build --json` and returns raw output so callers can inspect diagnostics or errors. */
export function runNikBuildRaw(
  nikExe: string,
  options: { readonly profile: string; readonly manifest?: string; readonly cwd?: string },
  token?: vscode.CancellationToken
): Promise<RawNikCommandResult> {
  const subArgs = nikCommandArgs('build', {
    profile: options.profile,
    manifest: options.manifest,
    flags: ['--json']
  });
  return runNikRaw(nikExe, subArgs, options.cwd, token);
}

/** Spawns `nik test --no-run --json` (builds the test runner) and returns its raw output. */
export function runNikTestBuildRaw(
  nikExe: string,
  options: { readonly profile: string; readonly cwd?: string },
  token?: vscode.CancellationToken
): Promise<RawNikCommandResult> {
  const subArgs = nikCommandArgs('test', { profile: options.profile, flags: ['--no-run', '--json'] });
  return runNikRaw(nikExe, subArgs, options.cwd, token);
}

/** Spawns `nik <subArgs>` and collects its output; cancelling the token kills it. */
function runNikRaw(
  nikExe: string,
  subArgs: string[],
  cwd: string | undefined,
  token?: vscode.CancellationToken
): Promise<RawNikCommandResult> {
  const args = buildGlobalNikArgs(subArgs);
  return new Promise<RawNikCommandResult>((resolve) => {
    const child = cp.spawn(nikExe, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let runError: Error | null = null;
    let cancelled = false;
    let settled = false;

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      sub?.dispose();
      resolve({ stdout, stderr, runError, cancelled });
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    const sub = token?.onCancellationRequested(() => {
      cancelled = true;
      child.kill();
    });

    child.on('error', (err) => {
      runError = err;
      finish();
    });
    child.on('close', (code) => {
      if (code !== 0 && !runError) {
        runError = new Error(`nik ${subArgs[0]} exited with code ${code ?? 'null'}.`);
      }
      finish();
    });
  });
}

/**
 * Runs `nik <subArgs> --json` and resolves with the parsed response. Rejects with a
 * `NikCommandError` when the process fails without JSON or when `nik` reports `success: false`.
 */
export function execNikJson<T>(nikExe: string, subArgs: string[], cwd?: string): Promise<T> {
  const fullArgs = buildGlobalNikArgs([...subArgs, '--json']);
  const command = `nik ${subArgs.join(' ')}`;
  return new Promise<T>((resolve, reject) => {
    cp.execFile(
      nikExe,
      fullArgs,
      {
        cwd,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        try {
          resolve(parseNikJson<T>(stdout, stderr, err, command));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

/**
 * `nik inspect manifest --json`, run in the project directory, for the manifest `manifestPath` resolved with `profile`: profiles, Free Pascal
 * version, target and SDK as `nik build` sees them. Rejects like `execNikJson`, also for a `nik`
 * without `nik inspect manifest` (see `nikLacksManifestCommand`).
 */
export async function queryManifest(nikExe: string, manifestPath: string, profile: string): Promise<ManifestInfo> {
  return parseManifestInfo(await execNikJson<unknown>(nikExe, manifestArgs(profile, manifestPath), path.dirname(manifestPath)));
}

/** `nik inspect manifest --recursive --json` under `rootDir` resolved with `profile`. */
export async function queryWorkspaceManifests(
  nikExe: string,
  rootDir: string,
  profile: string
): Promise<RecursiveManifestEntry[]> {
  return parseRecursiveManifests(
    await execNikJson<unknown>(nikExe, recursiveManifestArgs(profile, rootDir), rootDir)
  );
}

/** `nik sdk list --json`: installed SDK components (Compilers, Target Units, Cross-Tools, Sysroots) in `~/.nikrun/sdk`. */
export function querySdkList(nikExe: string): Promise<SdkListResponse> {
  return execNikJson<SdkListResponse>(nikExe, ['sdk', 'list']);
}

/** `nik pkg list --test --offline --json` for `manifestPath` resolved with `profile`. */
export function queryPackages(nikExe: string, manifestPath: string, profile: string): Promise<PackageListResponse> {
  return execNikJson<PackageListResponse>(
    nikExe,
    ['pkg', 'list', '--profile', profile, '--manifest', manifestPath, '--test', '--offline'],
    path.dirname(manifestPath)
  );
}

/**
 * The target `nik sdk install` uses on this machine (see sdkSelection.ts). Asks `nik self version --json`
 * for the CPU of the binary; without an answer the extension host's own platform is used.
 */
export async function queryNikHostTarget(nikExe: string): Promise<HostTarget> {
  let nikVersion: { os?: unknown; cpu?: unknown } | undefined;
  try {
    nikVersion = await execNikJson<{ os?: unknown; cpu?: unknown }>(nikExe, ['self', 'version']);
  } catch {
    nikVersion = undefined;
  }
  return sdkHostTarget({ platform: process.platform, arch: process.arch, env: process.env, nikVersion });
}

export interface TestListItem {
  id: string;
  unit: string;
  class: string;
  method: string;
  file: string;
  line: number;
  declLine?: number;
  unitFile?: string;
  unitLine?: number;
  classLine?: number;
}

export interface TestWarning {
  file?: string | null;
  line?: number;
  message: string;
}

export interface TestListResponse {
  success: boolean;
  mode: 'list';
  project?: { kind: string; name: string; manifestPath: string; projectDir: string };
  warnings?: TestWarning[];
  tests: TestListItem[];
}

export interface TestBuildDiagnostic {
  file: string | null;
  line: number;
  column: number;
  severity: string;
  code: number;
  message: string;
}

export interface TestSummaryCounts {
  total: number;
  passed: number;
  failed: number;
  errors: number;
  ignored: number;
}

export interface TestStackFrameItem {
  readonly label: string;
  readonly symbol?: string;
  readonly unit?: string;
  readonly file?: string | null;
  readonly line?: number;
}

export type TestStreamEvent =
  | { event: 'build'; success: boolean; durationMs?: number; diagnostics?: TestBuildDiagnostic[] }
  | { event: 'start'; id: string }
  | { event: 'output'; id?: string; text: string }
  | { event: 'pass'; id: string; durationMs?: number }
  | {
      event: 'fail';
      id: string;
      kind?: 'failure' | 'error';
      message?: string;
      file?: string | null;
      line?: number;
      exception?: string;
      expected?: string;
      actual?: string;
      stackTrace?: readonly TestStackFrameItem[];
      durationMs?: number;
    }
  | { event: 'ignore'; id: string; message?: string }
  | { event: 'coverage'; coverage: CoverageReport }
  | {
      event: 'summary';
      success: boolean;
      exitCode?: number;
      durationMs?: number;
      summary?: TestSummaryCounts;
      leaks?: { unfreedBlocks: number };
      error?: string;
    };

/** The arguments of `nik test --json-stream` with `options`, global options included. */
export function nikTestStreamArgs(options: NikCommandOptions): string[] {
  return buildGlobalNikArgs(nikCommandArgs('test', { ...options, flags: ['--json-stream'] }));
}

/**
 * Spawns `nik test --json-stream` with `options` and invokes `onEvent` for every NDJSON line on stdout.
 * Cancelling the token kills the process. Resolves with the exit code (null when killed).
 */
export function spawnNikTestStream(
  nikExe: string,
  options: NikCommandOptions,
  cwd: string | undefined,
  onEvent: (event: TestStreamEvent) => void,
  token?: vscode.CancellationToken,
  onStderr?: (text: string) => void
): Promise<number | null> {
  const args = nikTestStreamArgs(options);
  return new Promise<number | null>((resolve, reject) => {
    const child = cp.spawn(nikExe, args, { cwd, windowsHide: true });
    let buffer = '';
    const flushLine = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return;
      }
      try {
        const parsed = JSON.parse(trimmed) as TestStreamEvent;
        if (parsed && typeof parsed === 'object' && 'event' in parsed) {
          onEvent(parsed);
        }
      } catch {
        // Ignore non-JSON noise on stdout.
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        flushLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => onStderr?.(chunk));
    const sub = token?.onCancellationRequested(() => {
      child.kill();
    });
    child.on('error', (err) => {
      sub?.dispose();
      reject(err);
    });
    child.on('close', (code) => {
      flushLine(buffer);
      sub?.dispose();
      resolve(code);
    });
  });
}

export interface ProgressStreamRunResult {
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly runError: Error | null;
  readonly cancelled: boolean;
}

/**
 * Spawns `nik <subArgs> --json-stream` and forwards parsed NDJSON progress events to `onEvent`.
 * Cancelling `token` terminates the child process cleanly.
 */
export function spawnNikProgressStream(
  nikExe: string,
  subArgs: string[],
  cwd: string | undefined,
  onEvent: (event: ProgressStreamEvent) => void,
  token?: vscode.CancellationToken,
  onStderr?: (text: string) => void
): Promise<ProgressStreamRunResult> {
  const args = buildGlobalNikArgs([...subArgs, '--json-stream']);
  return new Promise<ProgressStreamRunResult>((resolve) => {
    const child = cp.spawn(nikExe, args, { cwd, windowsHide: true });
    let buffer = '';
    let stderr = '';
    let runError: Error | null = null;
    let cancelled = Boolean(token?.isCancellationRequested);
    let settled = false;

    const emitLine = (line: string): void => {
      const parsed = parseProgressStreamLine(line);
      if (parsed) {
        onEvent(parsed);
      }
    };

    const finish = (exitCode: number | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      sub?.dispose();
      resolve({ exitCode, stderr, runError, cancelled });
    };

    if (cancelled) {
      child.kill();
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const split = splitNdjsonBuffer(buffer + chunk);
      buffer = split.rest;
      for (const line of split.lines) {
        emitLine(line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      onStderr?.(chunk);
    });

    const sub = token?.onCancellationRequested(() => {
      cancelled = true;
      child.kill();
    });

    child.on('error', (err) => {
      runError = err;
      finish(null);
    });
    child.on('close', (code) => {
      emitLine(buffer);
      finish(code);
    });
  });
}
