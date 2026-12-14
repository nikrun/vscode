/**
 * Pure tree-node models for the Nikrun Activity Bar views (`Projects`, `Dependencies`, `SDK`),
 * kept free of the `vscode` API so every branch can be unit-tested in Node.js.
 */

import type {
  InstalledCompilerItem,
  InstalledCrossToolsItem,
  InstalledSysrootItem,
  InstalledTargetUnitsItem,
  PackageItem,
  SdkListResponse
} from './cli';
import {
  hasProfile,
  ManifestInfo,
  MinimumNikVersion,
  nikLacksManifestCommand,
  NikInstallUrl,
  nikTooOldMessage,
  RecursiveManifestEntry,
  sdkShortCommit
} from './manifestInfo';
import { Project, projectLocation, projectName } from './projectRoot';
import {
  compilerUninstallArgs,
  compilerUpdateArgs,
  crossToolsUninstallArgs,
  formatShortCommit,
  sysrootUninstallArgs,
  targetUnitsUninstallArgs
} from './sdkSelection';

export interface SidebarCommand {
  readonly command: string;
  readonly title: string;
  readonly arguments?: readonly unknown[];
  readonly openFile?: string;
  readonly openUrl?: string;
}

export interface SidebarSpec {
  readonly label: string;
  readonly args: readonly string[];
}

export interface SidebarNode {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly tooltip?: string;
  readonly icon?: string;
  readonly iconColor?: string;
  readonly collapsible: 'none' | 'collapsed' | 'expanded';
  readonly contextValue?: string;
  readonly command?: SidebarCommand;
  readonly children?: readonly SidebarNode[];
  readonly project?: Project;
  readonly manifestPath?: string;
  readonly profile?: string;
  readonly packageItem?: PackageItem;
  readonly compiler?: InstalledCompilerItem;
  readonly targetUnits?: InstalledTargetUnitsItem;
  readonly crossTools?: InstalledCrossToolsItem;
  readonly sysroot?: InstalledSysrootItem;
  readonly revealPath?: string;
  readonly uninstallSpec?: SidebarSpec;
  readonly updateSpec?: SidebarSpec;
}

export interface ProjectsTreeInput {
  readonly projects: readonly Project[];
  readonly activeProject: Project | undefined;
  readonly activeProfile: string;
  readonly manifests?: Readonly<Record<string, RecursiveManifestEntry>>;
  readonly workspaceError?: string;
  readonly nikMissing: boolean;
  readonly workspaceFolderCount: number;
}

export interface DependenciesTreeInput {
  readonly nikMissing: boolean;
  readonly packages?: readonly PackageItem[];
  readonly error?: string;
  readonly lockPath?: string | null;
}

export interface SdkTreeInput {
  readonly nikMissing: boolean;
  readonly sdkList?: SdkListResponse;
  readonly error?: string;
  readonly activeManifest?: ManifestInfo;
}

/** Formats a byte count cleanly for tooltips and secondary labels; empty when absent or negative. */
export function formatByteSize(bytes: number | undefined): string {
  if (bytes === undefined || bytes < 0 || !Number.isFinite(bytes)) {
    return '';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIdx]}`;
}

function missingCliNode(id: string): SidebarNode {
  return {
    id,
    label: 'Nikrun CLI (nik) not found',
    description: 'Configure nikrun.cliPath',
    tooltip: 'Install the nik CLI or configure `nikrun.cliPath` in VS Code settings.',
    icon: 'error',
    iconColor: 'problemsErrorIcon.foreground',
    collapsible: 'none',
    command: {
      command: 'workbench.action.openSettings',
      title: 'Open Settings',
      arguments: ['nikrun.cliPath']
    }
  };
}

function artifactKindIcon(kind: string | undefined): string {
  if (kind === 'program') {
    return 'terminal';
  }
  if (kind === 'library') {
    return 'library';
  }
  if (kind === 'package') {
    return 'package';
  }
  return 'folder-active';
}

function relativeEntryLabel(entryPath: string, projectDir: string): string {
  const normDir = projectDir.replace(/[\\/]+$/, '');
  const prefixSlash = `${normDir}/`;
  const prefixBack = `${normDir}\\`;
  if (entryPath.startsWith(prefixSlash) || entryPath.startsWith(prefixBack)) {
    return entryPath.slice(normDir.length + 1).replace(/\\/g, '/');
  }
  return entryPath;
}

function buildProjectChildren(
  input: ProjectsTreeInput,
  project: Project,
  entry: RecursiveManifestEntry | undefined,
  isActive: boolean
): SidebarNode[] {
  if (input.nikMissing) {
    return isActive ? [missingCliNode(`${project.key}:nik-missing`)] : [];
  }
  if (input.workspaceError !== undefined) {
    if (!isActive) {
      return [];
    }
    if (nikLacksManifestCommand(input.workspaceError)) {
      return [
        {
          id: `${project.key}:nik-too-old`,
          label: 'nik is too old for this extension',
          description: `Requires nik ${MinimumNikVersion}+`,
          tooltip: nikTooOldMessage(),
          icon: 'error',
          iconColor: 'problemsErrorIcon.foreground',
          collapsible: 'none',
          command: {
            command: 'vscode.open',
            title: 'Update nik',
            openUrl: NikInstallUrl
          }
        }
      ];
    }
    return [
      {
        id: `${project.key}:workspace-error`,
        label: 'nik.yaml could not be resolved',
        description: input.workspaceError,
        tooltip: input.workspaceError,
        icon: 'error',
        iconColor: 'problemsErrorIcon.foreground',
        collapsible: 'none',
        command: {
          command: 'nikrun.openManifest',
          title: 'Open nik.yaml'
        }
      }
    ];
  }
  if (!entry) {
    return [];
  }
  if (!entry.ok) {
    return [
      {
        id: `${project.key}:manifest-error`,
        label: 'nik.yaml could not be resolved',
        description: entry.error,
        tooltip: entry.error,
        icon: 'error',
        iconColor: 'problemsErrorIcon.foreground',
        collapsible: 'none',
        command: {
          command: 'nikrun.openManifest',
          title: 'Open nik.yaml',
          arguments: [project.manifestPath]
        }
      }
    ];
  }
  const info = entry.info;

  const children: SidebarNode[] = [];
  const profileNodes: SidebarNode[] = info.profiles.map((name) => {
    const isProfileActive = isActive && name.toLowerCase() === input.activeProfile.toLowerCase();
    return {
      id: `${project.key}:profile:${name}`,
      label: name,
      description: isProfileActive ? 'active' : undefined,
      tooltip: isProfileActive ? `Active profile: ${name}` : `Switch active profile to ${name}`,
      icon: isProfileActive ? 'pass-filled' : 'circle-outline',
      iconColor: isProfileActive ? 'charts.green' : undefined,
      collapsible: 'none',
      contextValue: isProfileActive ? 'nikrun.profile.active' : 'nikrun.profile',
      profile: name,
      command: isProfileActive
        ? undefined
        : {
            command: 'nikrun.setProfile',
            title: 'Switch Profile',
            arguments: isActive ? [name] : [name, project]
          }
    };
  });

  if (isActive && !hasProfile(info.profiles, input.activeProfile)) {
    profileNodes.unshift({
      id: `${project.key}:profile:missing:${input.activeProfile}`,
      label: input.activeProfile,
      description: 'active · not in nik.yaml',
      tooltip: `Profile '${input.activeProfile}' is not defined in nik.yaml (available: ${info.profiles.join(', ')})`,
      icon: 'warning',
      iconColor: 'problemsWarningIcon.foreground',
      collapsible: 'none',
      contextValue: 'nikrun.profile.active',
      profile: input.activeProfile
    });
  }

  children.push({
    id: `${project.key}:profiles`,
    label: 'Profiles',
    description: isActive ? input.activeProfile : undefined,
    icon: 'layers',
    collapsible: isActive ? 'expanded' : 'collapsed',
    children: profileNodes
  });

  const { fpcVersion, targetTriplet, hostTriplet, sdkInstalled, sdkId, entryPath } = info.resolved;
  if (!fpcVersion) {
    children.push({
      id: `${project.key}:toolchain`,
      label: 'Missing toolchain.fpc',
      description: 'Set in nik.yaml',
      tooltip: 'Set `toolchain.fpc` in nik.yaml',
      icon: 'warning',
      iconColor: 'problemsWarningIcon.foreground',
      collapsible: 'none',
      command: { command: 'nikrun.openManifest', title: 'Open nik.yaml', arguments: [project.manifestPath] }
    });
  } else if (!sdkInstalled || !sdkId) {
    const cross = targetTriplet !== hostTriplet;
    children.push({
      id: `${project.key}:toolchain`,
      label: `FPC ${fpcVersion} not installed`,
      description: targetTriplet,
      tooltip: cross
        ? `Install Free Pascal ${fpcVersion} SDK for ${targetTriplet}`
        : `Install Free Pascal ${fpcVersion} SDK`,
      icon: 'warning',
      iconColor: 'problemsWarningIcon.foreground',
      collapsible: 'none',
      command: {
        command: 'nikrun.installSdk',
        title: 'Install SDK',
        arguments: cross ? [fpcVersion, targetTriplet] : [fpcVersion]
      }
    });
  } else {
    children.push({
      id: `${project.key}:toolchain`,
      label: `FPC ${fpcVersion}`,
      description: `${targetTriplet} · ${sdkShortCommit(sdkId) ?? sdkId}`,
      tooltip: `SDK: \`${sdkId}\`\n\nTarget: \`${targetTriplet}\``,
      icon: 'tools',
      collapsible: 'none',
      command: { command: 'nikrun.openManifest', title: 'Open nik.yaml', arguments: [project.manifestPath] }
    });
  }

  if (entryPath !== null) {
    children.push({
      id: `${project.key}:entry`,
      label: 'Entry',
      description: relativeEntryLabel(entryPath, info.projectDir),
      tooltip: entryPath,
      icon: 'file-code',
      collapsible: 'none',
      command: {
        command: 'vscode.open',
        title: 'Open Entry File',
        openFile: entryPath
      }
    });
  }

  return children;
}

function projectTooltip(project: Project, entry: RecursiveManifestEntry | undefined): string {
  if (!entry) {
    return project.manifestPath;
  }
  if (!entry.ok) {
    return `${entry.error}\n\n\`${project.manifestPath}\``;
  }
  const fpcLabel = entry.info.resolved.fpcVersion ? `FPC ${entry.info.resolved.fpcVersion}` : 'no FPC pinned';
  return `**${entry.info.name}** (${entry.info.kind})\n\n${fpcLabel} · ${entry.info.resolved.targetTriplet}\n\n\`${project.manifestPath}\``;
}

/** Builds the Projects & Profiles tree for the Nikrun sidebar. */
export function buildProjectsTree(input: ProjectsTreeInput): SidebarNode[] {
  return input.projects.map((project) => {
    const isActive = input.activeProject?.key === project.key;
    const entry = input.manifests?.[project.key];
    const label = entry?.ok ? entry.info.name : projectName(project);
    const loc = projectLocation(project, input.workspaceFolderCount);
    const icon = entry
      ? entry.ok
        ? artifactKindIcon(entry.info.kind)
        : 'error'
      : isActive
        ? 'folder-active'
        : 'folder';
    const iconColor = entry && !entry.ok ? 'problemsErrorIcon.foreground' : undefined;
    const tooltip = projectTooltip(project, entry);
    const children = buildProjectChildren(input, project, entry, isActive);
    const collapsible = children.length === 0 ? 'none' : isActive ? 'expanded' : 'collapsed';

    if (!isActive) {
      const desc = [loc, entry ? (entry.ok ? entry.info.kind : 'error') : undefined]
        .filter((part): part is string => part !== undefined)
        .join(' · ');
      return {
        id: `project:${project.key}`,
        label,
        description: desc || undefined,
        tooltip,
        icon,
        iconColor,
        collapsible,
        contextValue: 'nikrun.project',
        project,
        manifestPath: project.manifestPath,
        children,
        command: {
          command: 'nikrun.activateProject',
          title: 'Activate Project',
          arguments: [project]
        }
      };
    }

    const descParts = entry?.ok
      ? ['active', loc, entry.info.kind, entry.info.resolved.targetTriplet]
      : ['active', loc];
    return {
      id: `project:${project.key}`,
      label,
      description: descParts.filter((part): part is string => part !== undefined).join(' · '),
      tooltip,
      icon,
      iconColor,
      collapsible,
      contextValue: 'nikrun.project.active',
      project,
      manifestPath: project.manifestPath,
      children
    };
  });
}

function packageTooltip(pkg: PackageItem, lockPath?: string | null): string {
  const lines = [
    `**${pkg.name}**`,
    `ID: \`${pkg.id}\``,
    `Kind: \`${pkg.kind}\` (${pkg.direct ? 'direct' : 'transitive'}, \`${pkg.scope}\`)`
  ];
  if (pkg.url) {
    lines.push(`URL: ${pkg.url}`);
  }
  if (pkg.subpath) {
    lines.push(`Subpath: \`${pkg.subpath}\``);
  }
  if (pkg.version) {
    lines.push(`Version: \`${pkg.version}\``);
  }
  if (pkg.rev) {
    lines.push(`Revision: \`${pkg.rev}\``);
  }
  if (pkg.integrity) {
    lines.push(`Integrity: \`${pkg.integrity}\``);
  }
  if (pkg.rootDir) {
    lines.push(`Path: \`${pkg.rootDir}\``);
  } else {
    lines.push('Status: Not cached locally — run `nik pkg fetch`');
  }
  if (lockPath) {
    lines.push(`Lockfile: \`${lockPath}\``);
  }
  return lines.join('\n\n');
}

function buildPackageNode(pkg: PackageItem, lockPath?: string | null): SidebarNode {
  const versionOrRev = pkg.version
    ? `v${pkg.version}`
    : pkg.rev
      ? `@${formatShortCommit(pkg.rev)}`
      : '';

  let description: string;
  if (!pkg.cached) {
    description = versionOrRev ? `${versionOrRev} · not cached` : 'not cached';
  } else if (pkg.overriddenLocally) {
    description = 'local override';
  } else if (pkg.kind === 'path') {
    description = 'local path';
  } else {
    description = versionOrRev || pkg.kind;
  }

  let icon: string;
  let iconColor: string | undefined;
  if (!pkg.cached) {
    icon = 'warning';
    iconColor = 'problemsWarningIcon.foreground';
  } else if (pkg.overriddenLocally) {
    icon = 'edit';
  } else if (pkg.kind === 'path') {
    icon = 'folder';
  } else if (pkg.kind === 'git') {
    icon = 'package';
  } else {
    icon = 'file-zip';
  }

  const contextValue = !pkg.cached
    ? 'nikrun.package.uncached'
    : pkg.kind === 'git' && pkg.direct
      ? 'nikrun.package.git'
      : 'nikrun.package.cached';

  return {
    id: `pkg:${pkg.scope}:${pkg.direct ? 'd' : 't'}:${pkg.id}`,
    label: pkg.name,
    description,
    tooltip: packageTooltip(pkg, lockPath),
    icon,
    iconColor,
    collapsible: 'none',
    contextValue,
    packageItem: pkg,
    revealPath: pkg.rootDir ?? undefined
  };
}

/** Builds the Dependencies tree for the Nikrun sidebar. */
export function buildDependenciesTree(input: DependenciesTreeInput): SidebarNode[] {
  if (input.nikMissing) {
    return [missingCliNode('deps:nik-missing')];
  }
  if (input.error !== undefined) {
    return [
      {
        id: 'deps:error',
        label: 'Failed to list dependencies',
        description: input.error,
        tooltip: input.error,
        icon: 'error',
        iconColor: 'problemsErrorIcon.foreground',
        collapsible: 'none'
      }
    ];
  }
  const packages = input.packages ?? [];
  if (packages.length === 0) {
    return [];
  }

  const byName = (a: PackageItem, b: PackageItem): number => a.name.localeCompare(b.name);
  const directBuild = packages.filter((p) => p.direct && p.scope === 'build').sort(byName);
  const directTest = packages.filter((p) => p.direct && p.scope === 'test').sort(byName);
  const transitive = packages.filter((p) => !p.direct).sort(byName);

  const nodes: SidebarNode[] = directBuild.map((pkg) => buildPackageNode(pkg, input.lockPath));
  if (directTest.length > 0) {
    nodes.push({
      id: 'deps:group:test',
      label: 'Test Dependencies',
      description: String(directTest.length),
      icon: 'beaker',
      collapsible: 'expanded',
      children: directTest.map((pkg) => buildPackageNode(pkg, input.lockPath))
    });
  }
  if (transitive.length > 0) {
    nodes.push({
      id: 'deps:group:transitive',
      label: 'Transitive Dependencies',
      description: String(transitive.length),
      icon: 'references',
      collapsible: 'collapsed',
      children: transitive.map((pkg) => buildPackageNode(pkg, input.lockPath))
    });
  }
  return nodes;
}

function compilerTooltip(compiler: InstalledCompilerItem): string {
  const lines = [
    `**${compiler.id}**`,
    `FPC: \`${compiler.fpc.version}\``,
    `Channel: \`${compiler.channel}\``,
    `Host: \`${compiler.host.triplet}\``,
    `Commit: \`${formatShortCommit(compiler.git.commit)}\``
  ];
  if (compiler.updateAvailable && compiler.latestCommit) {
    lines.push(`Update available: \`${formatShortCommit(compiler.latestCommit)}\``);
  }
  if (compiler.crossCpus && compiler.crossCpus.length > 0) {
    lines.push(`Cross CPUs: ${compiler.crossCpus.join(', ')}`);
  }
  const size = formatByteSize(compiler.sizeBytes);
  if (size) {
    lines.push(`Size: ${size}`);
  }
  if (compiler.builtAtUtc) {
    lines.push(`Built: ${compiler.builtAtUtc}`);
  }
  lines.push(`Path: \`${compiler.installPath}\``);
  return lines.join('\n\n');
}

function buildTargetUnitsNode(units: InstalledTargetUnitsItem): SidebarNode {
  const size = formatByteSize(units.sizeBytes);
  const desc = [units.channel, formatShortCommit(units.git.commit), size].filter((s) => s.length > 0).join(' · ');
  return {
    id: `target-units:${units.id}`,
    label: `FPC ${units.fpc.version} (${units.target.triplet})`,
    description: desc,
    tooltip: `**${units.id}**\n\nChannel: \`${units.channel}\`\n\nTarget: \`${units.target.triplet}\`\n\nPath: \`${units.installPath}\``,
    icon: 'globe',
    collapsible: 'none',
    contextValue: 'nikrun.targetUnits',
    targetUnits: units,
    revealPath: units.installPath,
    uninstallSpec: {
      label: `Target Units FPC ${units.fpc.version} (${units.target.triplet})`,
      args: targetUnitsUninstallArgs(units.fpc.version, units.target.triplet)
    }
  };
}

function buildCrossToolsNode(tools: InstalledCrossToolsItem): SidebarNode {
  const size = formatByteSize(tools.sizeBytes);
  const desc = [tools.version, size].filter((s) => s.length > 0).join(' · ');
  return {
    id: `cross-tools:${tools.id}`,
    label: `${tools.targetOs} Cross-Tools`,
    description: desc,
    tooltip: `**${tools.id}**\n\nHost: \`${tools.host.triplet}\`\n\nTargets: ${tools.targets.join(', ')}\n\nPath: \`${tools.installPath}\``,
    icon: 'wrench',
    collapsible: 'none',
    contextValue: 'nikrun.crossTools',
    crossTools: tools,
    revealPath: tools.installPath,
    uninstallSpec: {
      label: `${tools.targetOs} Cross-Tools (${tools.host.triplet})`,
      args: crossToolsUninstallArgs(tools.targetOs, tools.host)
    }
  };
}

function buildSysrootNode(sysroot: InstalledSysrootItem): SidebarNode {
  const size = formatByteSize(sysroot.sizeBytes);
  const desc = [`${sysroot.distro} (${sysroot.baseline})`, size].filter((s) => s.length > 0).join(' · ');
  return {
    id: `sysroot:${sysroot.id}`,
    label: sysroot.target.triplet,
    description: desc,
    tooltip: `**${sysroot.id}**\n\nDistro: ${sysroot.distro} (${sysroot.baseline})\n\nPath: \`${sysroot.installPath}\``,
    icon: 'library',
    collapsible: 'none',
    contextValue: 'nikrun.sysroot',
    sysroot,
    revealPath: sysroot.installPath,
    uninstallSpec: {
      label: `Sysroot ${sysroot.target.triplet}`,
      args: sysrootUninstallArgs(sysroot.target.triplet)
    }
  };
}

/** Builds the SDK tree for the Nikrun sidebar. */
export function buildSdkTree(input: SdkTreeInput): SidebarNode[] {
  if (input.nikMissing) {
    return [missingCliNode('sdk:nik-missing')];
  }
  if (input.error !== undefined) {
    return [
      {
        id: 'sdk:error',
        label: 'Failed to list SDK components',
        description: input.error,
        tooltip: input.error,
        icon: 'error',
        iconColor: 'problemsErrorIcon.foreground',
        collapsible: 'none'
      }
    ];
  }

  const nodes: SidebarNode[] = [];
  const resolved = input.activeManifest?.resolved;
  if (resolved?.fpcVersion && (!resolved.sdkInstalled || !resolved.sdkId)) {
    const cross = resolved.targetTriplet !== resolved.hostTriplet;
    nodes.push({
      id: 'sdk:missing-required',
      label: `FPC ${resolved.fpcVersion} not installed`,
      description: `required by ${input.activeManifest!.name} (${resolved.targetTriplet})`,
      tooltip: `Click to install Free Pascal ${resolved.fpcVersion} SDK (${resolved.targetTriplet})`,
      icon: 'warning',
      iconColor: 'problemsWarningIcon.foreground',
      collapsible: 'none',
      contextValue: 'nikrun.compiler.missing',
      command: {
        command: 'nikrun.installSdk',
        title: 'Install SDK',
        arguments: cross ? [resolved.fpcVersion, resolved.targetTriplet] : [resolved.fpcVersion]
      }
    });
  }

  const compilers = [...(input.sdkList?.compilers ?? [])].sort(
    (a, b) => b.fpc.version.localeCompare(a.fpc.version) || a.host.triplet.localeCompare(b.host.triplet)
  );
  for (const compiler of compilers) {
    const isActive = resolved?.sdkId === compiler.id;
    const hasUpdate = compiler.updateAvailable === true;
    const description = [
      compiler.channel,
      compiler.host.triplet,
      formatShortCommit(compiler.git.commit),
      isActive ? 'active' : undefined,
      hasUpdate ? 'update available' : undefined
    ]
      .filter((part): part is string => part !== undefined)
      .join(' · ');

    nodes.push({
      id: `compiler:${compiler.id}`,
      label: `FPC ${compiler.fpc.version}`,
      description,
      tooltip: compilerTooltip(compiler),
      icon: hasUpdate ? 'arrow-circle-up' : isActive ? 'pass-filled' : 'tools',
      iconColor: hasUpdate ? 'charts.yellow' : isActive ? 'charts.green' : undefined,
      collapsible: 'none',
      contextValue: hasUpdate ? 'nikrun.compiler.update' : 'nikrun.compiler',
      compiler,
      revealPath: compiler.installPath,
      updateSpec: hasUpdate
        ? {
            label: `sdk update ${compiler.fpc.version}`,
            args: compilerUpdateArgs(compiler.fpc.version, compiler.host)
          }
        : undefined,
      uninstallSpec: {
        label: `FPC ${compiler.fpc.version} SDK (${compiler.host.triplet})`,
        args: compilerUninstallArgs(compiler.fpc.version, compiler.host)
      }
    });
  }

  const targetUnits = input.sdkList?.targetUnits ?? [];
  if (targetUnits.length > 0) {
    nodes.push({
      id: 'sdk:group:target-units',
      label: 'Target Units',
      description: String(targetUnits.length),
      icon: 'globe',
      collapsible: 'collapsed',
      children: targetUnits.map(buildTargetUnitsNode)
    });
  }

  const crossTools = input.sdkList?.crossTools ?? [];
  if (crossTools.length > 0) {
    nodes.push({
      id: 'sdk:group:cross-tools',
      label: 'Cross-Tools',
      description: String(crossTools.length),
      icon: 'wrench',
      collapsible: 'collapsed',
      children: crossTools.map(buildCrossToolsNode)
    });
  }

  const sysroots = input.sdkList?.sysroots ?? [];
  if (sysroots.length > 0) {
    nodes.push({
      id: 'sdk:group:sysroots',
      label: 'Sysroots',
      description: String(sysroots.length),
      icon: 'library',
      collapsible: 'collapsed',
      children: sysroots.map(buildSysrootNode)
    });
  }

  return nodes;
}
