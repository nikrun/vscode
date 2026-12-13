/**
 * The facts of `nik.yaml` as `nik inspect manifest --json` reports them, and what the Language Status shows
 * for them. Kept free of the `vscode` API so it can be unit-tested.
 *
 * The extension never reads `nik.yaml` itself: profiles, Free Pascal version, target and SDK come from
 * `nik`, which resolves the manifest exactly like `nik build`.
 */

import { errorMessage } from './nikJson';

/** The `nik` release that introduced the `0.6.0` SDK/package JSON schema, the oldest one this extension works with. */
export const MinimumNikVersion = '0.6.0';

/** Where the installation (and update) of `nik` is described. */
export const NikInstallUrl = 'https://nikrun.dev/docs/installation';

/** The successful response of `nik inspect manifest --json`. */
export interface ManifestInfo {
  manifestPath: string;
  projectDir: string;
  kind: string;
  name: string;
  /** `debug` and `release` first, then the profiles of `nik.yaml` in file order. */
  profiles: string[];
  activeProfile: string;
  resolved: {
    /** `toolchain.fpc` after the profile and target overlays; null when `nik.yaml` sets none. */
    fpcVersion: string | null;
    targetTriplet: string;
    hostTriplet: string;
    entryPath: string | null;
    sdkInstalled: boolean;
    /** The installed SDK the build would use; null when it is not installed. */
    sdkId: string | null;
  };
}

/** The arguments of `nik inspect manifest` for `profile` and the manifest `manifestPath`, without `--json`. */
export function manifestArgs(profile: string, manifestPath: string): string[] {
  return ['inspect', 'manifest', '--profile', profile, '--manifest', manifestPath];
}

function invalid(field: string): Error {
  return new Error(`'nik inspect manifest --json' printed an unexpected response (${field}).`);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw invalid(field);
  }
  return value;
}

function requireStringOrNull(value: unknown, field: string): string | null {
  return value === null ? null : requireString(value, field);
}

/** Checks the parsed JSON of `nik inspect manifest --json` and returns it typed; throws when a field is wrong. */
export function parseManifestInfo(value: unknown): ManifestInfo {
  if (typeof value !== 'object' || value === null) {
    throw invalid('not an object');
  }
  const root = value as Record<string, unknown>;
  if (root.success !== true) {
    throw invalid('success');
  }
  const profiles = root.profiles;
  if (!Array.isArray(profiles) || !profiles.every((name) => typeof name === 'string')) {
    throw invalid('profiles');
  }
  const resolved = root.resolved;
  if (typeof resolved !== 'object' || resolved === null) {
    throw invalid('resolved');
  }
  const facts = resolved as Record<string, unknown>;
  if (typeof facts.sdkInstalled !== 'boolean') {
    throw invalid('resolved.sdkInstalled');
  }
  return {
    manifestPath: requireString(root.manifestPath, 'manifestPath'),
    projectDir: requireString(root.projectDir, 'projectDir'),
    kind: requireString(root.kind, 'kind'),
    name: requireString(root.name, 'name'),
    profiles: profiles as string[],
    activeProfile: requireString(root.activeProfile, 'activeProfile'),
    resolved: {
      fpcVersion: requireStringOrNull(facts.fpcVersion, 'resolved.fpcVersion'),
      targetTriplet: requireString(facts.targetTriplet, 'resolved.targetTriplet'),
      hostTriplet: requireString(facts.hostTriplet, 'resolved.hostTriplet'),
      entryPath: requireStringOrNull(facts.entryPath, 'resolved.entryPath'),
      sdkInstalled: facts.sdkInstalled,
      sdkId: requireStringOrNull(facts.sdkId, 'resolved.sdkId')
    }
  };
}

/**
 * True when `nik` rejected `inspect` as an unknown command, i.e. it is older than `MinimumNikVersion`.
 * `nik` reports that as `unknown command "inspect" for "nik"` (JSON error object or plain stderr).
 */
export function nikLacksManifestCommand(message: string): boolean {
  return /unknown command "inspect"/i.test(message);
}

/** The message for a `nik` without `nik inspect manifest`. */
export function nikTooOldMessage(): string {
  return `Nikrun for VS Code needs nik ${MinimumNikVersion} or newer (nik inspect manifest). Update nik by running its install command again (${NikInstallUrl}).`;
}

/** True when `profiles` contains `profile`; `nik` matches profile names regardless of letter case. */
export function hasProfile(profiles: readonly string[], profile: string): boolean {
  const wanted = profile.toLowerCase();
  return profiles.some((name) => name.toLowerCase() === wanted);
}

/** The commit part of an SDK id such as `nikrun-fpc-sdk-3.2.2-0d122c49-x86_64-win64`. */
export function sdkShortCommit(sdkId: string): string | undefined {
  return /^nikrun-fpc-sdk-[^-]+-([0-9a-f]+)-/i.exec(sdkId)?.[1].toLowerCase();
}

export interface StatusCommand {
  command: string;
  title: string;
  tooltip: string;
  arguments?: unknown[];
  /** Opens this URL (the command is `vscode.open`, which needs the URL as a `Uri` argument). */
  url?: string;
}

/** What the toolchain item of the Language Status shows. */
export interface ToolchainStatus {
  severity: 'information' | 'warning' | 'error';
  text: string;
  detail: string;
  command: StatusCommand;
  /** `toolchain.fpc` is set but its SDK is not installed. */
  sdkMissing: boolean;
  /** The active profile is not defined in `nik.yaml`. */
  undefinedProfile: boolean;
  /** The error reported by `nik`, for the output channel. */
  problem?: string;
}

const OpenManifest: StatusCommand = {
  command: 'nikrun.openManifest',
  title: 'Open nik.yaml',
  tooltip: 'Open the nik.yaml of the active project'
};

const SelectProfile: StatusCommand = {
  command: 'nikrun.selectProfile',
  title: 'Switch Profile',
  tooltip: 'Select the active nik.yaml profile for nik lsp and nik build'
};

/** The status for a successful `nik manifest --json`. */
export function toolchainStatus(info: ManifestInfo): ToolchainStatus {
  const { fpcVersion, targetTriplet, sdkInstalled, sdkId } = info.resolved;
  if (!fpcVersion) {
    return {
      severity: 'warning',
      text: 'FPC: Missing toolchain.fpc',
      detail: 'Set toolchain.fpc in nik.yaml',
      command: OpenManifest,
      sdkMissing: false,
      undefinedProfile: false
    };
  }
  if (!sdkInstalled || !sdkId) {
    // A cross target needs the SDK for that target, not the one for this machine
    const cross = targetTriplet !== info.resolved.hostTriplet;
    return {
      severity: 'warning',
      text: `FPC ${fpcVersion} not installed`,
      detail: `Required by nik.yaml for nik lsp (${targetTriplet})`,
      command: {
        command: 'nikrun.installSdk',
        title: 'Install Compiler',
        tooltip: cross
          ? `Install Free Pascal ${fpcVersion} for ${targetTriplet} into ~/.nikrun/sdk`
          : `Install Free Pascal ${fpcVersion} into ~/.nikrun/sdk`,
        arguments: cross ? [fpcVersion, targetTriplet] : [fpcVersion]
      },
      sdkMissing: true,
      undefinedProfile: false
    };
  }
  return {
    severity: 'information',
    text: `$(nikrun-icon) FPC ${fpcVersion}`,
    detail: `${targetTriplet} · ${sdkShortCommit(sdkId) ?? sdkId} (nik.yaml)`,
    command: OpenManifest,
    sdkMissing: false,
    undefinedProfile: false
  };
}

/** The status when `nik manifest` failed with `message`. */
export function failedStatus(message: string): ToolchainStatus {
  if (nikLacksManifestCommand(message)) {
    return {
      severity: 'error',
      text: 'nik is too old for this extension',
      detail: nikTooOldMessage(),
      command: { command: 'vscode.open', title: 'Update nik', tooltip: 'How to install or update nik', url: NikInstallUrl },
      sdkMissing: false,
      undefinedProfile: false,
      problem: message
    };
  }
  return {
    severity: 'error',
    text: 'nik.yaml could not be resolved',
    detail: message,
    command: OpenManifest,
    sdkMissing: false,
    undefinedProfile: false,
    problem: message
  };
}

/** The status when the active `profile` is not one of `profiles` of `nik.yaml`. */
export function undefinedProfileStatus(profile: string, profiles: readonly string[]): ToolchainStatus {
  return {
    severity: 'error',
    text: `Profile '${profile}' is not defined`,
    detail: `nik.yaml defines ${profiles.join(', ')}; select one of them`,
    command: SelectProfile,
    sdkMissing: false,
    undefinedProfile: true
  };
}

/** Runs `nik manifest --json` for `profile` and returns the parsed response. */
export type ManifestQuery = (profile: string) => Promise<ManifestInfo>;

/**
 * The toolchain status of the active project with the active `profile`. When `nik` rejects the
 * profile, a second query with `debug` (always defined) tells whether the profile is missing from
 * `nik.yaml`; the stored profile is left alone, so a profile that is only gone while `nik.yaml` is
 * being edited stays selected.
 */
export async function queryToolchainStatus(query: ManifestQuery, profile: string): Promise<ToolchainStatus> {
  try {
    return toolchainStatus(await query(profile));
  } catch (err) {
    const message = errorMessage(err);
    if (!nikLacksManifestCommand(message) && !hasProfile(['debug'], profile)) {
      const fallback = await query('debug').catch(() => undefined);
      if (fallback && !hasProfile(fallback.profiles, profile)) {
        return { ...undefinedProfileStatus(profile, fallback.profiles), problem: message };
      }
    }
    return failedStatus(message);
  }
}

/** One item reported by `nik inspect manifest --recursive --json`. */
export type RecursiveManifestEntry =
  | {
      readonly ok: true;
      readonly manifestPath: string;
      readonly projectDir: string;
      readonly info: ManifestInfo;
      readonly profileUndefined: boolean;
    }
  | {
      readonly ok: false;
      readonly manifestPath: string;
      readonly projectDir: string;
      readonly error: string;
    };

/** Arguments of `nik inspect manifest --recursive` for `profile` under `rootDir`, without `--json`. */
export function recursiveManifestArgs(profile: string, rootDir: string): string[] {
  return ['inspect', 'manifest', '--recursive', '--profile', profile, '--manifest', rootDir];
}

/** Checks the parsed JSON of `nik inspect manifest --recursive --json` and returns typed per-manifest entries. */
export function parseRecursiveManifests(value: unknown): RecursiveManifestEntry[] {
  if (typeof value !== 'object' || value === null) {
    throw invalid('not an object');
  }
  const root = value as Record<string, unknown>;
  if (root.success !== true) {
    throw invalid('success');
  }
  if (!Array.isArray(root.manifests)) {
    throw invalid('manifests');
  }
  return root.manifests.map((raw, index): RecursiveManifestEntry => {
    if (typeof raw !== 'object' || raw === null) {
      throw invalid(`manifests[${index}]`);
    }
    const item = raw as Record<string, unknown>;
    if (item.success === true) {
      const info = parseManifestInfo(item);
      if (typeof item.profileUndefined !== 'boolean') {
        throw invalid(`manifests[${index}].profileUndefined`);
      }
      return {
        ok: true,
        manifestPath: info.manifestPath,
        projectDir: info.projectDir,
        info,
        profileUndefined: item.profileUndefined
      };
    }
    if (item.success === false) {
      return {
        ok: false,
        manifestPath: requireString(item.manifestPath, `manifests[${index}].manifestPath`),
        projectDir: requireString(item.projectDir, `manifests[${index}].projectDir`),
        error: requireString(item.error, `manifests[${index}].error`)
      };
    }
    throw invalid(`manifests[${index}].success`);
  });
}
