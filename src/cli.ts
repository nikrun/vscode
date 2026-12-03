import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as vscode from 'vscode';
import { nikCommandArgs, NikCommandOptions } from './nikArgs';
import { findNikExecutable, NikExecutableCache, NikLookup } from './nikExecutable';
import { parseNikJson } from './nikJson';
import { HostTarget, RemoteSdkEntry, sdkHostTarget } from './sdkSelection';

export interface InstalledSdkItem {
  sdkId: string;
  fpcVersion: string;
  gitCommit?: string;
  targetOs: string;
  targetCpu: string;
  targetTriplet: string;
  installPath: string;
}

export interface RemoteSdkItem extends RemoteSdkEntry {
  sdkId: string;
  targetOs: string;
  targetCpu: string;
  sizeBytes: number;
  installedSdkId?: string | null;
}

export interface SdkListResponse {
  nikrunHome: string;
  sdks: InstalledSdkItem[];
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
  sdks: RemoteSdkItem[];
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
  const args = buildGlobalNikArgs(
    nikCommandArgs('build', {
      profile: options.profile,
      manifest: options.manifest,
      flags: ['--json']
    })
  );
  return new Promise<RawNikCommandResult>((resolve) => {
    const child = cp.spawn(nikExe, args, { cwd: options.cwd, windowsHide: true });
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
        runError = new Error(`nik build exited with code ${code ?? 'null'}.`);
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
 * The target `nik sdk install` uses on this machine (see sdkSelection.ts). Asks `nik version --json`
 * for the CPU of the binary; without an answer the extension host's own platform is used.
 */
export async function queryNikHostTarget(nikExe: string): Promise<HostTarget> {
  let nikVersion: { os?: unknown; cpu?: unknown } | undefined;
  try {
    nikVersion = await execNikJson<{ os?: unknown; cpu?: unknown }>(nikExe, ['version']);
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
      durationMs?: number;
    }
  | { event: 'ignore'; id: string; message?: string }
  | {
      event: 'summary';
      success: boolean;
      exitCode?: number;
      durationMs?: number;
      summary?: TestSummaryCounts;
      leaks?: { unfreedBlocks: number };
      error?: string;
    };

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
  const args = buildGlobalNikArgs(nikCommandArgs('test', { ...options, flags: ['--json-stream'] }));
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

/** The profiles of the manifest `manifestFile` (always with `debug` and `release`). */
export function discoverProfilesFromManifest(manifestFile?: string): string[] {
  const defaults = ['debug', 'release'];
  if (!manifestFile) {
    return defaults;
  }

  try {
    const lines = fs.readFileSync(manifestFile, 'utf8').split(/\r?\n/);
    let profilesIndent = -1;
    const found = new Set<string>(defaults);

    for (const rawLine of lines) {
      const stripped = rawLine.replace(/#.*$/, '');
      if (stripped.trim().length === 0) {
        continue;
      }
      const indentMatch = /^(\s*)([A-Za-z0-9_-]+)\s*:\s*$/.exec(stripped);
      if (!indentMatch) {
        if (profilesIndent >= 0) {
          const curIndent = (/^(\s*)/.exec(stripped)?.[1] ?? '').length;
          if (curIndent <= profilesIndent) {
            profilesIndent = -1;
          }
        }
        continue;
      }

      const indent = indentMatch[1].length;
      const key = indentMatch[2];

      if (profilesIndent >= 0 && indent <= profilesIndent) {
        profilesIndent = -1;
      }

      if (key === 'profiles' && indent >= 2) {
        profilesIndent = indent;
        continue;
      }

      if (profilesIndent >= 0 && indent > profilesIndent && indent <= profilesIndent + 4) {
        found.add(key);
      }
    }

    return Array.from(found);
  } catch {
    return defaults;
  }
}

export function readManifestFpcVersion(manifestPath: string): string | undefined {
  try {
    const lines = fs.readFileSync(manifestPath, 'utf8').split(/\r?\n/);
    let inToolchain = false;
    let toolchainIndent = -1;

    for (const rawLine of lines) {
      const stripped = rawLine.replace(/#.*$/, '');
      if (stripped.trim().length === 0) {
        continue;
      }
      const curIndent = (/^(\s*)/.exec(stripped)?.[1] ?? '').length;
      if (inToolchain && curIndent <= toolchainIndent) {
        inToolchain = false;
      }
      if (/^\s*toolchain\s*:\s*$/.test(stripped) && curIndent === 2) {
        inToolchain = true;
        toolchainIndent = curIndent;
        continue;
      }
      if (inToolchain) {
        const fpcMatch = /^\s*fpc\s*:\s*["']?([0-9]+\.[0-9]+\.[0-9]+)["']?\s*$/.exec(stripped);
        if (fpcMatch) {
          return fpcMatch[1];
        }
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}
