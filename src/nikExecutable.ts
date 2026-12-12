/**
 * Where the extension looks for the `nik` binary, kept free of the `vscode` API.
 *
 * Only places the user controls are searched, in this order:
 * 1. the `nikrun.cliPath` setting (when set, nothing else is tried),
 * 2. `bin/` of the Nikrun home (`nikrun.nikrunHome`, then `NIKRUN_HOME`, then `~/.nikrun`),
 * 3. the directories of `PATH`.
 * Folders of the opened workspace are never searched: an opened repository must not be able to
 * make the extension run a `nik` binary it ships.
 */
import { posix, win32 } from 'path';

/** The path functions of one platform (`path.posix` or `path.win32`). */
type PlatformPath = typeof posix;

export interface NikLookup {
  /** `process.platform` of the extension host. */
  readonly platform: NodeJS.Platform;
  /** The `nikrun.cliPath` setting, empty when unset. */
  readonly cliPath: string;
  /** The `nikrun.nikrunHome` setting, empty when unset. */
  readonly nikrunHomeSetting: string;
  /** The `NIKRUN_HOME` environment variable, if set. */
  readonly nikrunHomeEnv: string | undefined;
  /** The user's home directory (`os.homedir()`). */
  readonly homeDir: string;
  /** The `PATH` environment variable, if set. */
  readonly pathEnv: string | undefined;
}

function pathApi(platform: NodeJS.Platform): PlatformPath {
  return platform === 'win32' ? win32 : posix;
}

/** `nik.exe` on Windows, `nik` elsewhere. */
export function nikExecutableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'nik.exe' : 'nik';
}

/** The Nikrun home: the `nikrun.nikrunHome` setting, then `NIKRUN_HOME`, then `~/.nikrun`. */
export function nikrunHome(lookup: Pick<NikLookup, 'platform' | 'nikrunHomeSetting' | 'nikrunHomeEnv' | 'homeDir'>): string {
  const setting = lookup.nikrunHomeSetting.trim();
  if (setting.length > 0) {
    return setting;
  }
  const env = (lookup.nikrunHomeEnv ?? '').trim();
  if (env.length > 0) {
    return env;
  }
  return pathApi(lookup.platform).join(lookup.homeDir, '.nikrun');
}

/** The directories of a `PATH` value; empty entries are dropped, quotes around Windows entries removed. */
export function splitPathEnv(pathEnv: string | undefined, platform: NodeJS.Platform): string[] {
  const api = pathApi(platform);
  return (pathEnv ?? '')
    .split(api.delimiter)
    .map((dir) => (platform === 'win32' ? dir.trim().replace(/^"(.*)"$/, '$1') : dir))
    .filter((dir) => dir.length > 0);
}

/** The files to try, in order. An explicit `nikrun.cliPath` is the only candidate. */
export function nikCandidates(lookup: NikLookup): string[] {
  const explicit = lookup.cliPath.trim();
  if (explicit.length > 0) {
    return [explicit];
  }
  const api = pathApi(lookup.platform);
  const exe = nikExecutableName(lookup.platform);
  return [
    api.join(nikrunHome(lookup), 'bin', exe),
    ...splitPathEnv(lookup.pathEnv, lookup.platform).map((dir) => api.join(dir, exe))
  ];
}

/** The first candidate that is a file, or undefined. */
export function findNikExecutable(lookup: NikLookup, isFile: (file: string) => boolean): string | undefined {
  return nikCandidates(lookup).find(isFile);
}

/**
 * Remembers the last found binary so the lookup (one `stat` per `PATH` entry) does not run on every
 * status refresh, task and test run. A remembered binary is checked with one `stat` on each use and
 * looked up again when it is gone. A failed lookup is not remembered: installing `nik` takes effect
 * at the next use. `invalidate()` forgets the binary (settings changed, manual restart).
 */
export class NikExecutableCache {
  private found: string | undefined;

  constructor(
    private readonly lookup: () => string | undefined,
    private readonly isFile: (file: string) => boolean
  ) {}

  public get(): string | undefined {
    if (this.found !== undefined && this.isFile(this.found)) {
      return this.found;
    }
    this.found = this.lookup();
    return this.found;
  }

  public invalidate(): void {
    this.found = undefined;
  }
}
