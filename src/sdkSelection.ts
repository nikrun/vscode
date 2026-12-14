/**
 * Which prebuilt Free Pascal compiler `nik sdk install <version>` picks for this machine, and what
 * the compiler picker offers for it, kept free of the `vscode` API.
 *
 * `nik` installs the newest build (`builtAtUtc`) of the version for its host target
 * (`<cpu>-<os>`, on Windows ARM64 falling back to `x86_64-win64` when there is no native build).
 * Its host CPU is the native CPU on Windows (also when the process runs emulated) and the CPU of
 * the `nik` binary itself elsewhere. `nik` reports neither in JSON, so the extension derives it the
 * same way: from the Windows environment, else from `nik version --json`.
 */

/** Release channel of a prebuilt Free Pascal SDK component. */
export type SdkChannel = 'stable' | 'insider';

/** A target in the names `nik` uses: os `win64`/`darwin`/`linux`, cpu `x86_64`/`aarch64`. */
export interface HostTarget {
  readonly os: string;
  readonly cpu: string;
}

/** The fields of a `nik sdk list --remote --json` compiler entry the selection reads. */
export interface RemoteCompilerEntry {
  channel: SdkChannel;
  fpc: { version: string };
  host: { triplet: string };
  git: { commit?: string | null };
  builtAtUtc?: string;
  /** A compiler of the same version and host is installed (this build or another one). */
  installed: boolean;
  /** A compiler of the same version and host is installed, but it is another build than this entry. */
  updateAvailable?: boolean;
  installedCommit?: string | null;
}

export interface SdkHostProbe {
  /** `process.platform` of the extension host. */
  readonly platform: NodeJS.Platform;
  /** `process.arch` of the extension host: the emulated CPU when VS Code runs emulated. */
  readonly arch: string;
  /** `process.env`. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The response of `nik version --json` (`os`, `cpu` of the binary), undefined when it failed. */
  readonly nikVersion?: { readonly os?: unknown; readonly cpu?: unknown };
}

export interface SdkPickItem {
  label: string;
  description: string;
  detail: string;
  version: string;
  channel: SdkChannel;
  subcommand: 'install' | 'update';
}

/**
 * Arguments of `nik sdk` that install Free Pascal `version`: the build `nik sdk install` picks for this
 * machine, or with `target` (a triplet such as `x86_64-linux`, as `nik inspect manifest` reports it) the build for
 * that target.
 */
export function sdkInstallArgs(version: string, target?: string): string[] {
  const dash = target ? target.indexOf('-') : -1;
  if (!target || dash <= 0 || dash === target.length - 1) {
    return ['install', version];
  }
  return ['install', version, '--target', target];
}

function hostTargetFlags(host?: { readonly os?: string; readonly cpu?: string }): string[] {
  const osName = (host?.os ?? '').trim();
  const cpuName = (host?.cpu ?? '').trim();
  if (osName.length > 0 && cpuName.length > 0) {
    return ['--os', osName, '--arch', cpuName];
  }
  return [];
}

/** Arguments of `nik sdk` that update an installed Free Pascal compiler. */
export function compilerUpdateArgs(version: string, host?: { readonly os?: string; readonly cpu?: string }): string[] {
  return ['update', version, ...hostTargetFlags(host)];
}

/** Arguments of `nik sdk` that uninstall an installed Free Pascal compiler. */
export function compilerUninstallArgs(version: string, host?: { readonly os?: string; readonly cpu?: string }): string[] {
  return ['uninstall', version, ...hostTargetFlags(host)];
}

/** Arguments of `nik sdk` that uninstall installed Target Units. */
export function targetUnitsUninstallArgs(version: string, targetTriplet: string): string[] {
  return ['uninstall', version, '--target', targetTriplet];
}

/** Arguments of `nik sdk` that uninstall installed Cross-Tools. */
export function crossToolsUninstallArgs(
  targetOs: string,
  host?: { readonly os?: string; readonly cpu?: string }
): string[] {
  return ['uninstall', '--tools', targetOs, ...hostTargetFlags(host)];
}

/** Arguments of `nik sdk` that uninstall an installed Sysroot. */
export function sysrootUninstallArgs(targetTriplet: string): string[] {
  return ['uninstall', '--sysroot', targetTriplet];
}

export function formatShortCommit(commit?: string | null): string {
  const trimmed = (commit ?? '').trim().toLowerCase();
  return trimmed.length > 0 ? trimmed.slice(0, 8) : 'unknown';
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim().toLowerCase() : undefined;
}

function cpuOfNodeArch(arch: string): string {
  return arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x86_64' : arch;
}

/**
 * The native CPU of Windows. An emulated process sees its own CPU in `PROCESSOR_ARCHITECTURE`;
 * `PROCESSOR_ARCHITEW6432` (set for WOW64 processes) and `PROCESSOR_IDENTIFIER` (inherited from
 * the system environment, `ARMv8 ...` on ARM64) name the machine.
 */
function windowsNativeCpu(env: SdkHostProbe['env']): string | undefined {
  const archs = [env.PROCESSOR_ARCHITEW6432, env.PROCESSOR_ARCHITECTURE].map((v) => (v ?? '').trim().toUpperCase());
  if (archs.includes('ARM64') || /^ARM/i.test((env.PROCESSOR_IDENTIFIER ?? '').trim())) {
    return 'aarch64';
  }
  return archs.includes('AMD64') ? 'x86_64' : undefined;
}

/** The host target `nik sdk install` uses on this machine. */
export function sdkHostTarget(probe: SdkHostProbe): HostTarget {
  const os =
    nonEmpty(probe.nikVersion?.os) ??
    (probe.platform === 'win32' ? 'win64' : probe.platform === 'darwin' ? 'darwin' : 'linux');
  const cpu =
    (os === 'win64' ? windowsNativeCpu(probe.env) : undefined) ??
    nonEmpty(probe.nikVersion?.cpu) ??
    cpuOfNodeArch(probe.arch);
  return { os, cpu };
}

/** The targets `nik sdk install` tries for the host, in order. */
export function hostTriplets(host: HostTarget): string[] {
  const triplets = [`${host.cpu}-${host.os}`];
  if (host.os === 'win64' && host.cpu === 'aarch64') {
    triplets.push('x86_64-win64'); // x86_64 compilers run emulated on Windows ARM64
  }
  return triplets;
}

/**
 * The entry `nik sdk install <version>` installs on the host: the newest build of the version for
 * the first host target that has one. Undefined when the version has no build for the host.
 */
export function pickHostRemoteEntry<T extends RemoteCompilerEntry>(
  entries: readonly T[],
  version: string,
  host: HostTarget
): T | undefined {
  for (const triplet of hostTriplets(host)) {
    let newest: T | undefined;
    for (const e of entries) {
      if (
        e.fpc.version.toLowerCase() === version.toLowerCase() &&
        e.host.triplet.toLowerCase() === triplet &&
        (newest === undefined || (e.builtAtUtc ?? '') > (newest.builtAtUtc ?? ''))
      ) {
        newest = e;
      }
    }
    if (newest) {
      return newest;
    }
  }
  return undefined;
}

/**
 * The compiler picker item of a version, undefined when the version has no build for the host.
 *
 * `updateAvailable` of a remote entry only says that another build of its version and target is
 * installed, so it is read on the newest build alone: there it means what `nik sdk list` reports
 * as update and what `nik sdk update <version>` installs.
 */
export function sdkPickItem(entries: readonly RemoteCompilerEntry[], version: string, host: HostTarget): SdkPickItem | undefined {
  const entry = pickHostRemoteEntry(entries, version, host);
  if (!entry) {
    return undefined;
  }
  if (entry.installed && entry.updateAvailable) {
    return {
      label: `$(sync) FPC ${version}`,
      description: `${entry.channel} · Newer build available (${formatShortCommit(entry.installedCommit)} → ${formatShortCommit(entry.git.commit)})`,
      detail: `nik sdk update ${version}`,
      version,
      channel: entry.channel,
      subcommand: 'update'
    };
  }
  if (entry.installed) {
    return {
      label: `$(check) FPC ${version}`,
      description: `${entry.channel} · Installed, newest build (${formatShortCommit(entry.installedCommit ?? entry.git.commit)})`,
      detail: `nik sdk install ${version}`,
      version,
      channel: entry.channel,
      subcommand: 'install'
    };
  }
  return {
    label: `$(cloud-download) FPC ${version}`,
    description: entry.git.commit
      ? `${entry.channel} · Download & Install (${formatShortCommit(entry.git.commit)})`
      : `${entry.channel} · Download & Install`,
    detail: `nik sdk install ${version}`,
    version,
    channel: entry.channel,
    subcommand: 'install'
  };
}

function compareVersionsDesc(verA: string, verB: string): number {
  const partsA = verA.split('.').map((p) => Number.parseInt(p, 10));
  const partsB = verB.split('.').map((p) => Number.parseInt(p, 10));
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const a = Number.isFinite(partsA[i]) ? partsA[i] : 0;
    const b = Number.isFinite(partsB[i]) ? partsB[i] : 0;
    if (a !== b) {
      return b - a;
    }
  }
  return verB.localeCompare(verA);
}

/** Orders SDK picker items with `stable` releases first (newest version first), followed by `insider` builds. */
export function compareSdkPickItems(a: SdkPickItem, b: SdkPickItem): number {
  if (a.channel !== b.channel) {
    return a.channel === 'stable' ? -1 : 1;
  }
  return compareVersionsDesc(a.version, b.version);
}
