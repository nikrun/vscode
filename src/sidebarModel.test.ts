import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InstalledCompilerItem, PackageItem, SdkListResponse } from './cli';
import { ManifestInfo, RecursiveManifestEntry } from './manifestInfo';
import { Project } from './projectRoot';
import { buildDependenciesTree, buildProjectsTree, buildSdkTree, formatByteSize } from './sidebarModel';

function project(relativeDir = '', folder = 'C:\\work\\app'): Project {
  const dir = relativeDir ? `${folder}\\${relativeDir.replace(/\//g, '\\')}` : folder;
  return {
    manifestPath: `${dir}\\nik.yaml`,
    dir,
    folder,
    relativeDir,
    key: dir.toLowerCase()
  };
}

function manifest(overrides: Partial<ManifestInfo> = {}, resolved: Partial<ManifestInfo['resolved']> = {}): ManifestInfo {
  return {
    manifestPath: 'C:\\work\\app\\nik.yaml',
    projectDir: 'C:\\work\\app',
    kind: 'program',
    name: 'app',
    profiles: ['debug', 'release'],
    activeProfile: 'debug',
    resolved: {
      fpcVersion: '3.3.1',
      targetTriplet: 'aarch64-win64',
      hostTriplet: 'aarch64-win64',
      entryPath: 'C:\\work\\app\\src\\main.pas',
      sdkInstalled: true,
      sdkId: 'nikrun-fpc-sdk-3.3.1-2e31804e-aarch64-win64',
      ...resolved
    },
    ...overrides
  };
}

function pkg(overrides: Partial<PackageItem> = {}): PackageItem {
  return {
    id: 'https://github.com/nikrun/pascaline',
    name: 'pascaline',
    kind: 'git',
    scope: 'build',
    cached: true,
    direct: true,
    overriddenLocally: false,
    url: 'https://github.com/nikrun/pascaline',
    subpath: null,
    version: '1.0.0',
    rev: '0e480fb6272520e0a8574f7cabcaacd9083283a8',
    integrity: 'sha256-abc',
    rootDir: 'C:\\Users\\dev\\.nikrun\\cache\\pkg\\pascaline',
    ...overrides
  };
}

function compiler(overrides: Partial<InstalledCompilerItem> = {}): InstalledCompilerItem {
  return {
    id: 'nikrun-fpc-sdk-3.3.1-2e31804e-aarch64-win64',
    channel: 'insider',
    fpc: { version: '3.3.1' },
    git: { ref: 'main', commit: '2e31804e0f5c7f675265a655e4c5b0c26ba9d94d' },
    host: { os: 'win64', cpu: 'aarch64', triplet: 'aarch64-win64' },
    crossCpus: [],
    builtAtUtc: '2026-12-10T22:34:25Z',
    installPath: 'C:\\Users\\dev\\.nikrun\\sdk\\compilers\\nikrun-fpc-sdk-3.3.1-2e31804e-aarch64-win64',
    sizeBytes: 763_936_896,
    updateAvailable: false,
    latestCommit: null,
    ...overrides
  };
}

describe('formatByteSize', () => {
  it('formats bytes, kilobytes, megabytes and gigabytes', () => {
    assert.equal(formatByteSize(undefined), '');
    assert.equal(formatByteSize(-1), '');
    assert.equal(formatByteSize(Number.NaN), '');
    assert.equal(formatByteSize(512), '512 B');
    assert.equal(formatByteSize(2048), '2.0 KB');
    assert.equal(formatByteSize(15 * 1024), '15 KB');
    assert.equal(formatByteSize(5 * 1024 * 1024), '5.0 MB');
    assert.equal(formatByteSize(2.5 * 1024 * 1024 * 1024), '2.5 GB');
  });
});

function manifestMap(
  entries: ReadonlyArray<[Project, RecursiveManifestEntry]>
): Record<string, RecursiveManifestEntry> {
  const out: Record<string, RecursiveManifestEntry> = {};
  for (const [proj, entry] of entries) {
    out[proj.key] = entry;
  }
  return out;
}

function okEntry(proj: Project, info: ManifestInfo, profileUndefined = false): RecursiveManifestEntry {
  return {
    ok: true,
    manifestPath: proj.manifestPath,
    projectDir: proj.dir,
    info,
    profileUndefined
  };
}

function errEntry(proj: Project, error: string): RecursiveManifestEntry {
  return {
    ok: false,
    manifestPath: proj.manifestPath,
    projectDir: proj.dir,
    error
  };
}

describe('buildProjectsTree', () => {
  it('renders all projects with nik.yaml names, expandable children and active state', () => {
    const main = project();
    const example = project('examples/hello');
    const broken = project('examples/broken');
    const nodes = buildProjectsTree({
      projects: [main, example, broken],
      activeProject: example,
      activeProfile: 'debug',
      manifests: manifestMap([
        [main, okEntry(main, manifest({ kind: 'package', name: 'root-pkg' }, { entryPath: null }))],
        [example, okEntry(example, manifest({ name: 'hello-demo' }))],
        [broken, errEntry(broken, 'invalid YAML')]
      ]),
      nikMissing: false,
      workspaceFolderCount: 1
    });

    assert.equal(nodes.length, 3);
    assert.equal(nodes[0].label, 'root-pkg');
    assert.equal(nodes[0].description, 'package');
    assert.equal(nodes[0].icon, 'package');
    assert.equal(nodes[0].collapsible, 'collapsed');
    assert.equal(nodes[0].contextValue, 'nikrun.project');
    assert.equal(nodes[0].command?.command, 'nikrun.activateProject');
    assert.equal(nodes[0].children?.[0].label, 'Profiles');
    assert.equal(nodes[0].children?.[0].collapsible, 'collapsed');
    assert.equal(nodes[0].children?.[0].description, undefined);
    assert.deepEqual(nodes[0].children?.[0].children?.[0].command, {
      command: 'nikrun.setProfile',
      title: 'Switch Profile',
      arguments: ['debug', main]
    });

    assert.equal(nodes[1].label, 'hello-demo');
    assert.equal(nodes[1].description, 'active · examples/hello · program · aarch64-win64');
    assert.equal(
      nodes[1].tooltip,
      '**hello-demo** (program)\n\nFPC 3.3.1 · aarch64-win64\n\n`C:\\work\\app\\examples\\hello\\nik.yaml`'
    );
    assert.equal(nodes[1].icon, 'terminal');
    assert.equal(nodes[1].contextValue, 'nikrun.project.active');
    assert.equal(nodes[1].collapsible, 'expanded');

    const children = nodes[1].children ?? [];
    assert.equal(children.length, 3);
    assert.equal(children[0].label, 'Profiles');
    assert.equal(children[0].collapsible, 'expanded');
    assert.equal(children[0].children?.length, 2);
    assert.equal(children[0].children?.[0].contextValue, 'nikrun.profile.active');
    assert.equal(children[0].children?.[0].command, undefined);
    assert.equal(children[0].children?.[1].contextValue, 'nikrun.profile');
    assert.deepEqual(children[0].children?.[1].command, {
      command: 'nikrun.setProfile',
      title: 'Switch Profile',
      arguments: ['release']
    });

    assert.equal(children[1].label, 'FPC 3.3.1');
    assert.equal(children[1].description, 'aarch64-win64 · 2e31804e');
    assert.equal(children[1].tooltip, 'SDK: `nikrun-fpc-sdk-3.3.1-2e31804e-aarch64-win64`\n\nTarget: `aarch64-win64`');
    assert.deepEqual(children[1].command?.arguments, [example.manifestPath]);
    assert.equal(children[2].label, 'Entry');
    assert.equal(children[2].description, 'src/main.pas');
    assert.equal(children[2].command?.openFile, 'C:\\work\\app\\src\\main.pas');

    assert.equal(nodes[2].label, 'examples/broken');
    assert.equal(nodes[2].description, 'examples/broken · error');
    assert.equal(nodes[2].icon, 'error');
    assert.equal(nodes[2].iconColor, 'problemsErrorIcon.foreground');
    assert.equal(nodes[2].collapsible, 'collapsed');
    assert.deepEqual(nodes[2].children?.[0].command?.arguments, [broken.manifestPath]);
  });

  it('includes workspace folder names in multi-root project descriptions', () => {
    const rootProj = project('', 'C:\\work\\alpha');
    const subProj = project('examples/demo', 'C:\\work\\beta');
    const nodes = buildProjectsTree({
      projects: [rootProj, subProj],
      activeProject: subProj,
      activeProfile: 'debug',
      manifests: manifestMap([
        [rootProj, okEntry(rootProj, manifest({ kind: 'package', name: 'alpha-pkg' }))],
        [subProj, okEntry(subProj, manifest({ name: 'demo' }))]
      ]),
      nikMissing: false,
      workspaceFolderCount: 2
    });
    assert.equal(nodes[0].label, 'alpha-pkg');
    assert.equal(nodes[0].description, 'alpha · package');
    assert.equal(nodes[1].label, 'demo');
    assert.equal(nodes[1].description, 'active · beta/examples/demo · program · aarch64-win64');
  });

  it('handles library/package/other kinds, custom sdk ids, missing toolchain, undefined profile and external entry path', () => {
    const libProj = project();
    const libNodes = buildProjectsTree({
      projects: [libProj],
      activeProject: libProj,
      activeProfile: 'ci',
      manifests: manifestMap([
        [
          libProj,
          okEntry(
            libProj,
            manifest({ kind: 'library', projectDir: 'C:\\work\\app\\' }, { fpcVersion: null, entryPath: '/other/root/main.pas' }),
            true
          )
        ]
      ]),
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(libNodes[0].icon, 'library');
    assert.ok(libNodes[0].tooltip?.includes('no FPC pinned'));
    const profiles = libNodes[0].children?.[0].children ?? [];
    assert.equal(profiles[0].label, 'ci');
    assert.equal(profiles[0].description, 'active · not in nik.yaml');
    assert.equal(profiles[0].icon, 'warning');
    assert.equal(libNodes[0].children?.[1].label, 'Missing toolchain.fpc');
    assert.equal(libNodes[0].children?.[2].description, '/other/root/main.pas');

    const pkgNodes = buildProjectsTree({
      projects: [libProj],
      activeProject: libProj,
      activeProfile: 'debug',
      manifests: manifestMap([
        [libProj, okEntry(libProj, manifest({ kind: 'package' }, { sdkId: 'custom-sdk', entryPath: null }))]
      ]),
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(pkgNodes[0].icon, 'package');
    assert.equal(pkgNodes[0].children?.length, 2);
    assert.equal(pkgNodes[0].children?.[1].description, 'aarch64-win64 · custom-sdk');

    const unknownKind = buildProjectsTree({
      projects: [libProj],
      activeProject: libProj,
      activeProfile: 'debug',
      manifests: manifestMap([
        [libProj, okEntry(libProj, manifest({ kind: 'other' }, { sdkInstalled: false, sdkId: null }))]
      ]),
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(unknownKind[0].icon, 'folder-active');
    assert.equal(unknownKind[0].children?.[1].label, 'FPC 3.3.1 not installed');
    assert.equal(unknownKind[0].children?.[1].tooltip, 'Install Free Pascal 3.3.1 SDK');
    assert.equal(unknownKind[0].children?.[1].command?.title, 'Install SDK');
    assert.deepEqual(unknownKind[0].children?.[1].command?.arguments, ['3.3.1']);

    const crossMissing = buildProjectsTree({
      projects: [libProj],
      activeProject: libProj,
      activeProfile: 'debug',
      manifests: manifestMap([
        [libProj, okEntry(libProj, manifest({}, { sdkInstalled: false, sdkId: null, targetTriplet: 'x86_64-linux' }))]
      ]),
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(crossMissing[0].children?.[1].tooltip, 'Install Free Pascal 3.3.1 SDK for x86_64-linux');
    assert.equal(crossMissing[0].children?.[1].command?.title, 'Install SDK');
    assert.deepEqual(crossMissing[0].children?.[1].command?.arguments, ['3.3.1', 'x86_64-linux']);
  });

  it('renders CLI missing, too old nik, workspace/manifest errors and pending manifest states', () => {
    const p = project();
    const other = project('examples/other');
    const missingCli = buildProjectsTree({
      projects: [p, other],
      activeProject: other,
      activeProfile: 'debug',
      nikMissing: true,
      workspaceFolderCount: 1
    });
    assert.equal(missingCli[0].description, undefined);
    assert.equal(missingCli[0].icon, 'folder');
    assert.equal(missingCli[0].collapsible, 'none');
    assert.equal(missingCli[1].description, 'active · examples/other');
    assert.equal(missingCli[1].icon, 'folder-active');
    assert.equal(missingCli[1].children?.[0].label, 'Nikrun CLI (nik) not found');

    const oldNik = buildProjectsTree({
      projects: [p, other],
      activeProject: p,
      activeProfile: 'debug',
      workspaceError: 'unknown command "inspect" for "nik".',
      nikMissing: false,
      workspaceFolderCount: 2
    });
    assert.equal(oldNik[0].description, 'active · app');
    assert.equal(oldNik[0].tooltip, 'C:\\work\\app\\nik.yaml');
    assert.equal(oldNik[0].children?.[0].label, 'nik is too old for this extension');
    assert.equal(oldNik[0].children?.[0].command?.command, 'vscode.open');
    assert.equal(oldNik[1].collapsible, 'none');

    const wsError = buildProjectsTree({
      projects: [p],
      activeProject: p,
      activeProfile: 'debug',
      workspaceError: 'permission denied',
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(wsError[0].children?.[0].label, 'nik.yaml could not be resolved');
    assert.equal(wsError[0].children?.[0].description, 'permission denied');

    const brokenYaml = buildProjectsTree({
      projects: [p],
      activeProject: p,
      activeProfile: 'debug',
      manifests: manifestMap([[p, errEntry(p, 'invalid YAML')]]),
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(brokenYaml[0].children?.[0].label, 'nik.yaml could not be resolved');
    assert.equal(brokenYaml[0].children?.[0].description, 'invalid YAML');
    assert.equal(brokenYaml[0].children?.[0].command?.command, 'nikrun.openManifest');

    const loading = buildProjectsTree({
      projects: [p],
      activeProject: p,
      activeProfile: 'debug',
      nikMissing: false,
      workspaceFolderCount: 1
    });
    assert.equal(loading[0].collapsible, 'none');
    assert.deepEqual(loading[0].children, []);
  });
});

describe('buildDependenciesTree', () => {
  it('handles missing CLI, errors and empty dependencies', () => {
    assert.equal(buildDependenciesTree({ nikMissing: true })[0].label, 'Nikrun CLI (nik) not found');
    assert.equal(buildDependenciesTree({ nikMissing: false, error: 'boom' })[0].label, 'Failed to list dependencies');
    assert.deepEqual(buildDependenciesTree({ nikMissing: false, packages: [] }), []);
    assert.deepEqual(buildDependenciesTree({ nikMissing: false }), []);
  });

  it('groups direct build, test and transitive dependencies across all states and kinds', () => {
    const nodes = buildDependenciesTree({
      nikMissing: false,
      lockPath: 'C:\\work\\app\\nik.lock',
      packages: [
        pkg({ name: 'zeta', kind: 'git', version: '2.0.0', subpath: 'sub' }),
        pkg({
          id: 'path:../local',
          name: 'alpha-local',
          kind: 'path',
          url: null,
          version: null,
          rev: null,
          integrity: null,
          rootDir: 'C:\\work\\local'
        }),
        pkg({
          id: 'https://example.com/lib.zip',
          name: 'beta-override',
          kind: 'archive',
          overriddenLocally: true,
          version: null,
          rev: null,
          integrity: 'abcd'
        }),
        pkg({
          id: 'https://example.com/arch.zip',
          name: 'gamma-arch',
          kind: 'archive',
          version: null,
          rev: null
        }),
        pkg({
          id: 'https://github.com/acme/revonly',
          name: 'delta-rev',
          kind: 'git',
          version: null,
          rev: '1234567890abcdef'
        }),
        pkg({
          id: 'https://github.com/acme/mocks',
          name: 'mocks',
          scope: 'test',
          cached: false,
          version: '0.5.0',
          rootDir: null
        }),
        pkg({
          id: 'https://github.com/acme/uncached-bare',
          name: 'bare-uncached',
          scope: 'test',
          cached: false,
          version: null,
          rev: null,
          rootDir: null
        }),
        pkg({
          id: 'https://github.com/acme/trans',
          name: 'trans',
          direct: false,
          scope: 'build'
        })
      ]
    });

    // 5 direct build + Test Dependencies group + Transitive Dependencies group
    assert.equal(nodes.length, 7);
    assert.equal(nodes[0].label, 'alpha-local');
    assert.equal(nodes[0].description, 'local path');
    assert.equal(nodes[0].icon, 'folder');
    assert.equal(nodes[0].contextValue, 'nikrun.package.cached');

    assert.equal(nodes[1].label, 'beta-override');
    assert.equal(nodes[1].description, 'local override');
    assert.equal(nodes[1].icon, 'edit');

    assert.equal(nodes[2].label, 'delta-rev');
    assert.equal(nodes[2].description, '@12345678');
    assert.equal(nodes[2].contextValue, 'nikrun.package.git');

    assert.equal(nodes[3].label, 'gamma-arch');
    assert.equal(nodes[3].description, 'archive');
    assert.equal(nodes[3].icon, 'file-zip');

    assert.equal(nodes[4].label, 'zeta');
    assert.equal(nodes[4].description, 'v2.0.0');
    assert.ok(nodes[4].tooltip?.includes('Subpath: `sub`'));
    assert.ok(nodes[4].tooltip?.includes('Lockfile: `C:\\work\\app\\nik.lock`'));

    assert.equal(nodes[5].label, 'Test Dependencies');
    assert.equal(nodes[5].children?.length, 2);
    assert.equal(nodes[5].children?.[0].description, 'not cached');
    assert.equal(nodes[5].children?.[0].contextValue, 'nikrun.package.uncached');
    assert.equal(nodes[5].children?.[1].description, 'v0.5.0 · not cached');
    assert.equal(nodes[5].children?.[1].icon, 'warning');
    assert.ok(nodes[5].children?.[1].tooltip?.includes('Not cached locally'));

    assert.equal(nodes[6].label, 'Transitive Dependencies');
    assert.equal(nodes[6].collapsible, 'collapsed');
    assert.equal(nodes[6].children?.[0].contextValue, 'nikrun.package.cached');
  });
});

describe('buildSdkTree', () => {
  it('handles missing CLI, errors and empty SDK list', () => {
    assert.equal(buildSdkTree({ nikMissing: true })[0].label, 'Nikrun CLI (nik) not found');
    assert.equal(buildSdkTree({ nikMissing: false, error: 'bad json' })[0].label, 'Failed to list SDK components');
    assert.deepEqual(buildSdkTree({ nikMissing: false }), []);
    assert.deepEqual(
      buildSdkTree({ nikMissing: false, sdkList: { nikrunHome: '~/.nikrun', compilers: [] } }),
      []
    );
  });

  it('renders missing required compiler warning, active/updatable/regular compilers and other SDK components', () => {
    const sdkList: SdkListResponse = {
      nikrunHome: 'C:\\Users\\dev\\.nikrun',
      totalSizeBytes: 1_000_000,
      compilers: [
        compiler({
          id: 'nikrun-fpc-sdk-3.2.2-0d122c49-x86_64-win64',
          channel: 'stable',
          fpc: { version: '3.2.2' },
          git: { ref: 'release_3_2_2', commit: '0d122c49534b' },
          host: { os: 'win64', cpu: 'x86_64', triplet: 'x86_64-win64' },
          crossCpus: ['aarch64'],
          updateAvailable: true,
          latestCommit: 'ffeeddcc1122',
          sizeBytes: undefined,
          builtAtUtc: undefined
        }),
        compiler({
          id: 'nikrun-fpc-sdk-3.3.1-2e31804e-aarch64-win64',
          fpc: { version: '3.3.1' }
        }),
        compiler({
          id: 'nikrun-fpc-sdk-3.3.1-old-x86_64-linux',
          fpc: { version: '3.3.1' },
          host: { os: 'linux', cpu: 'x86_64', triplet: 'x86_64-linux' }
        })
      ],
      targetUnits: [
        {
          id: 'target-3.3.1-x86_64-linux',
          channel: 'insider',
          fpc: { version: '3.3.1' },
          git: { commit: '11223344' },
          target: { os: 'linux', cpu: 'x86_64', triplet: 'x86_64-linux' },
          installPath: 'C:\\Users\\dev\\.nikrun\\sdk\\targetunits\\linux',
          sizeBytes: 1024 * 1024
        }
      ],
      crossTools: [
        {
          id: 'tools-linux',
          version: '2.42',
          host: { os: 'win64', cpu: 'aarch64', triplet: 'aarch64-win64' },
          targetOs: 'linux',
          targets: ['x86_64-linux'],
          installPath: 'C:\\Users\\dev\\.nikrun\\sdk\\crosstools\\linux',
          sizeBytes: undefined
        }
      ],
      sysroots: [
        {
          id: 'sysroot-x86_64-linux',
          baseline: '2.31',
          distro: 'debian',
          target: { os: 'linux', cpu: 'x86_64', triplet: 'x86_64-linux' },
          installPath: 'C:\\Users\\dev\\.nikrun\\sdk\\sysroots\\x86_64-linux',
          sizeBytes: 2048
        }
      ]
    };

    const nodes = buildSdkTree({
      nikMissing: false,
      sdkList,
      activeManifest: manifest({}, { sdkInstalled: false, sdkId: null, targetTriplet: 'x86_64-linux' })
    });

    assert.equal(nodes[0].id, 'sdk:missing-required');
    assert.equal(nodes[0].contextValue, 'nikrun.compiler.missing');
    assert.equal(nodes[0].tooltip, 'Click to install Free Pascal 3.3.1 SDK (x86_64-linux)');
    assert.equal(nodes[0].command?.title, 'Install SDK');
    assert.deepEqual(nodes[0].command?.arguments, ['3.3.1', 'x86_64-linux']);

    // Sorted: 3.3.1 aarch64-win64, 3.3.1 x86_64-linux, 3.2.2 x86_64-win64
    assert.equal(nodes[1].label, 'FPC 3.3.1');
    assert.ok(nodes[1].description?.startsWith('insider · aarch64-win64'));
    assert.ok(nodes[1].tooltip?.includes('Channel: `insider`'));
    assert.equal(nodes[1].icon, 'tools');
    assert.equal(nodes[1].contextValue, 'nikrun.compiler');
    assert.equal(nodes[1].uninstallSpec?.label, 'FPC 3.3.1 SDK (aarch64-win64)');
    assert.equal(nodes[2].label, 'FPC 3.3.1');
    assert.equal(nodes[3].contextValue, 'nikrun.compiler.update');
    assert.equal(nodes[3].icon, 'arrow-circle-up');
    assert.ok(nodes[3].description?.startsWith('stable · x86_64-win64'));
    assert.ok(nodes[3].description?.includes('update available'));
    assert.ok(nodes[3].tooltip?.includes('Channel: `stable`'));
    assert.ok(nodes[3].tooltip?.includes('Update available: `ffeeddcc`'));
    assert.ok(nodes[3].tooltip?.includes('Cross CPUs: aarch64'));
    assert.deepEqual(nodes[3].updateSpec?.args, ['update', '3.2.2']);
    assert.deepEqual(nodes[3].uninstallSpec?.args, ['uninstall', '3.2.2']);

    assert.equal(nodes[4].label, 'Target Units');
    assert.equal(nodes[4].children?.[0].contextValue, 'nikrun.targetUnits');
    assert.equal(nodes[4].children?.[0].description, 'insider · 11223344 · 1.0 MB');
    assert.ok(nodes[4].children?.[0].tooltip?.includes('Channel: `insider`'));
    assert.deepEqual(nodes[4].children?.[0].uninstallSpec?.args, ['uninstall', '3.3.1', '--target', 'x86_64-linux']);

    assert.equal(nodes[5].label, 'Cross-Tools');
    assert.equal(nodes[5].children?.[0].contextValue, 'nikrun.crossTools');
    assert.equal(nodes[5].children?.[0].description, '2.42');
    assert.equal(nodes[5].children?.[0].uninstallSpec, undefined);

    assert.equal(nodes[6].label, 'Sysroots');
    assert.equal(nodes[6].children?.[0].contextValue, 'nikrun.sysroot');
    assert.equal(nodes[6].children?.[0].description, 'debian (2.31) · 2.0 KB');
    assert.equal(nodes[6].children?.[0].uninstallSpec, undefined);

    // Also test active compiler + native missing compiler branch
    const activeNodes = buildSdkTree({
      nikMissing: false,
      sdkList: { nikrunHome: '~/.nikrun', compilers: [compiler()] },
      activeManifest: manifest()
    });
    assert.equal(activeNodes[0].icon, 'pass-filled');
    assert.ok(activeNodes[0].description?.includes('active'));
    assert.ok(activeNodes[0].tooltip?.includes('Size: 729 MB'));

    const nativeMissing = buildSdkTree({
      nikMissing: false,
      sdkList: { nikrunHome: '~/.nikrun', compilers: [] },
      activeManifest: manifest({}, { sdkInstalled: false, sdkId: null })
    });
    assert.deepEqual(nativeMissing[0].command?.arguments, ['3.3.1']);
  });
});
