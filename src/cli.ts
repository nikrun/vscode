import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { nikCommandArgs, NikCommandOptions } from './nikArgs';
import { parseNikJson } from './nikJson';

export interface InstalledSdkItem {
  sdkId: string;
  fpcVersion: string;
  gitCommit?: string;
  targetOs: string;
  targetCpu: string;
  targetTriplet: string;
  installPath: string;
}

export interface RemoteSdkItem {
  sdkId: string;
  fpcVersion: string;
  gitCommit?: string;
  targetOs: string;
  targetCpu: string;
  targetTriplet: string;
  sizeBytes: number;
  installed: boolean;
  updateAvailable?: boolean;
  installedSdkId?: string | null;
  installedCommit?: string | null;
}

export function formatShortCommit(commit?: string | null): string {
  const trimmed = (commit ?? '').trim().toLowerCase();
  return trimmed.length > 0 ? trimmed.slice(0, 8) : 'unknown';
}

export function getHostTargetOsCpu(): { os: string; cpu: string } {
  const hostOs =
    process.platform === 'win32' ? 'win64' : process.platform === 'darwin' ? 'darwin' : 'linux';
  const hostCpu = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  return { os: hostOs, cpu: hostCpu };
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

let extPath = '';
let isDevExtensionHost = false;

export function initCliContext(context: vscode.ExtensionContext): void {
  extPath = context.extensionPath;
  isDevExtensionHost = context.extensionMode === vscode.ExtensionMode.Development;
}

export function getConfiguredNikrunHome(): string {
  const cfg = vscode.workspace.getConfiguration('nikrun');
  const explicitHome = (cfg.get<string>('nikrunHome') ?? '').trim();
  if (explicitHome.length > 0) {
    return explicitHome;
  }
  const envHome = (process.env.NIKRUN_HOME ?? '').trim();
  if (envHome.length > 0) {
    return envHome;
  }
  return path.join(os.homedir(), '.nikrun');
}

export function getActiveProfile(): string {
  const cfg = vscode.workspace.getConfiguration('nikrun');
  const prof = (cfg.get<string>('profile') ?? 'debug').trim();
  return prof.length > 0 ? prof : 'debug';
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    return stat.isFile();
  } catch {
    return false;
  }
}

export function resolveNikExecutable(): string | undefined {
  const exeName = process.platform === 'win32' ? 'nik.exe' : 'nik';
  const cfg = vscode.workspace.getConfiguration('nikrun');
  const configuredPath = (cfg.get<string>('cliPath') ?? '').trim();

  if (configuredPath.length > 0) {
    return isExecutableFile(configuredPath) ? configuredPath : undefined;
  }

  // In Extension Development Host (F5), prefer the sibling repo/worktree cli/.nik/bin/nik(.exe)
  // so local development always tests the freshly built CLI binary even if ~/.nikrun/bin/nik is older.
  if (isDevExtensionHost && extPath.length > 0) {
    const siblingCliBin = path.join(path.dirname(extPath), 'cli', '.nik', 'bin', exeName);
    if (isExecutableFile(siblingCliBin)) {
      return siblingCliBin;
    }
  }

  // 1. User-scope ~/.nikrun/bin/nik(.exe)
  const nikHomeBin = path.join(getConfiguredNikrunHome(), 'bin', exeName);
  if (isExecutableFile(nikHomeBin)) {
    return nikHomeBin;
  }

  // 2. Sibling cli/.nik/bin/nik(.exe) next to extension or open workspace folders
  if (extPath.length > 0) {
    const siblingCliBin = path.join(path.dirname(extPath), 'cli', '.nik', 'bin', exeName);
    if (isExecutableFile(siblingCliBin)) {
      return siblingCliBin;
    }
  }
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (fs.existsSync(path.join(folder.uri.fsPath, 'src', 'nik.pas'))) {
      const cliRepoBin = path.join(folder.uri.fsPath, '.nik', 'bin', exeName);
      if (isExecutableFile(cliRepoBin)) {
        return cliRepoBin;
      }
    }
    const localCliBin = path.join(folder.uri.fsPath, 'cli', '.nik', 'bin', exeName);
    if (isExecutableFile(localCliBin)) {
      return localCliBin;
    }
    const parentCliBin = path.join(path.dirname(folder.uri.fsPath), 'cli', '.nik', 'bin', exeName);
    if (isExecutableFile(parentCliBin)) {
      return parentCliBin;
    }
  }

  // 3. System PATH lookup
  const pathEnv = process.env.PATH ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const cand = path.join(dir, exeName);
    if (isExecutableFile(cand)) {
      return cand;
    }
  }

  return undefined;
}

export function buildGlobalNikArgs(subArgs: string[], includeNoColor = true): string[] {
  const args: string[] = includeNoColor ? ['--no-color'] : [];
  const cfg = vscode.workspace.getConfiguration('nikrun');
  const explicitHome = (cfg.get<string>('nikrunHome') ?? '').trim();
  if (explicitHome.length > 0) {
    args.push('--nikrun-home', explicitHome);
  }
  args.push(...subArgs);
  return args;
}

export function verifyNikSupportsLsp(nikExe: string): Promise<{ supported: boolean; detail: string }> {
  return new Promise((resolve) => {
    cp.execFile(
      nikExe,
      ['--no-color', 'lsp', '--help'],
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
export function discoverProfilesFromManifest(workspaceRoot?: string): string[] {
  const defaults = ['debug', 'release'];
  if (!workspaceRoot) {
    return defaults;
  }

  const candidates = [
    path.join(workspaceRoot, 'nik.yaml'),
    path.join(workspaceRoot, 'nik.yml')
  ];
  const manifestFile = candidates.find((f) => fs.existsSync(f));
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

export function findWorkspaceManifestPath(workspaceRoot?: string): string | undefined {
  if (!workspaceRoot) {
    return undefined;
  }
  const candidates = [
    path.join(workspaceRoot, 'nik.yaml'),
    path.join(workspaceRoot, 'nik.yml')
  ];
  return candidates.find((f) => fs.existsSync(f));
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
