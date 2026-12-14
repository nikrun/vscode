import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareSdkPickItems,
  compilerUninstallArgs,
  compilerUpdateArgs,
  crossToolsUninstallArgs,
  formatShortCommit,
  hostTriplets,
  pickHostRemoteEntry,
  RemoteCompilerEntry,
  sdkHostTarget,
  sdkInstallArgs,
  sdkPickItem,
  sysrootUninstallArgs,
  targetUnitsUninstallArgs
} from './sdkSelection';

function entry(triplet: string, commit: string, builtAtUtc: string, extra: Partial<RemoteCompilerEntry> = {}): RemoteCompilerEntry {
  return { channel: 'stable', fpc: { version: '3.2.2' }, host: { triplet }, git: { commit }, builtAtUtc, installed: false, ...extra };
}

describe('formatShortCommit', () => {
  it('shortens and lowercases a commit, unknown when missing', () => {
    assert.equal(formatShortCommit(' ABCDEF0123456789 '), 'abcdef01');
    assert.equal(formatShortCommit(''), 'unknown');
    assert.equal(formatShortCommit(null), 'unknown');
    assert.equal(formatShortCommit(undefined), 'unknown');
  });
});

describe('sdkHostTarget', () => {
  it('takes the native CPU from the Windows environment when VS Code runs emulated x64 on ARM64', () => {
    assert.deepEqual(
      sdkHostTarget({ platform: 'win32', arch: 'x64', env: { PROCESSOR_ARCHITECTURE: 'AMD64', PROCESSOR_ARCHITEW6432: 'ARM64' } }),
      { os: 'win64', cpu: 'aarch64' }
    );
    assert.deepEqual(
      sdkHostTarget({
        platform: 'win32',
        arch: 'x64',
        env: { PROCESSOR_ARCHITECTURE: 'AMD64', PROCESSOR_IDENTIFIER: 'ARMv8 (64-bit) Family 8 Model 1 Revision 201, Qualcomm Technologies Inc' },
        nikVersion: { os: 'win64', cpu: 'x86_64' }
      }),
      { os: 'win64', cpu: 'aarch64' }
    );
    assert.deepEqual(sdkHostTarget({ platform: 'win32', arch: 'arm64', env: { PROCESSOR_ARCHITECTURE: 'ARM64' } }), {
      os: 'win64',
      cpu: 'aarch64'
    });
  });

  it('reports x86_64 on an x64 Windows machine', () => {
    assert.deepEqual(
      sdkHostTarget({
        platform: 'win32',
        arch: 'x64',
        env: { PROCESSOR_ARCHITECTURE: 'amd64', PROCESSOR_IDENTIFIER: 'Intel64 Family 6 Model 154 Stepping 3, GenuineIntel' }
      }),
      { os: 'win64', cpu: 'x86_64' }
    );
  });

  it('falls back to the CPU nik reports, then to the extension host, without Windows variables', () => {
    assert.deepEqual(sdkHostTarget({ platform: 'win32', arch: 'x64', env: {}, nikVersion: { os: 'win64', cpu: 'aarch64' } }), {
      os: 'win64',
      cpu: 'aarch64'
    });
    assert.deepEqual(sdkHostTarget({ platform: 'win32', arch: 'arm64', env: {} }), { os: 'win64', cpu: 'aarch64' });
  });

  it('uses the CPU of the nik binary on macOS and Linux, as nik does', () => {
    // VS Code under Rosetta reports x64; a native nik installs aarch64 compilers.
    assert.deepEqual(sdkHostTarget({ platform: 'darwin', arch: 'x64', env: {}, nikVersion: { os: 'darwin', cpu: 'aarch64' } }), {
      os: 'darwin',
      cpu: 'aarch64'
    });
    assert.deepEqual(sdkHostTarget({ platform: 'linux', arch: 'arm64', env: { PROCESSOR_ARCHITECTURE: 'AMD64' } }), {
      os: 'linux',
      cpu: 'aarch64'
    });
    assert.deepEqual(sdkHostTarget({ platform: 'darwin', arch: 'x64', env: {}, nikVersion: { os: '', cpu: 7 } }), {
      os: 'darwin',
      cpu: 'x86_64'
    });
    assert.deepEqual(sdkHostTarget({ platform: 'freebsd', arch: 'riscv64', env: {} }), { os: 'linux', cpu: 'riscv64' });
  });
});

describe('hostTriplets', () => {
  it('adds the x86_64 fallback on Windows ARM64 only', () => {
    assert.deepEqual(hostTriplets({ os: 'win64', cpu: 'aarch64' }), ['aarch64-win64', 'x86_64-win64']);
    assert.deepEqual(hostTriplets({ os: 'win64', cpu: 'x86_64' }), ['x86_64-win64']);
    assert.deepEqual(hostTriplets({ os: 'darwin', cpu: 'aarch64' }), ['aarch64-darwin']);
  });
});

describe('pickHostRemoteEntry', () => {
  const linuxArm = { os: 'linux', cpu: 'aarch64' };

  it('takes the entry of the host, not the first installed one', () => {
    const cross = entry('x86_64-win64', 'c1', '2026-01-01', { installed: true, installedCommit: 'c1' });
    const host = entry('aarch64-linux', 'h1', '2026-01-01');
    assert.equal(pickHostRemoteEntry([cross, host], '3.2.2', linuxArm), host);
  });

  it('takes the newest build of the host, the one nik sdk install installs', () => {
    const newest = entry('aarch64-linux', 'n1', '2026-05-01T10:00:00Z');
    const older = entry('aarch64-linux', 'o1', '2026-03-01T10:00:00Z');
    const tie = entry('aarch64-linux', 't1', '2026-05-01T10:00:00Z');
    assert.equal(pickHostRemoteEntry([older, newest, tie], '3.2.2', linuxArm), newest);
    assert.equal(pickHostRemoteEntry([entry('aarch64-linux', 'x', ''), { ...older, builtAtUtc: undefined }], '3.2.2', linuxArm)?.git.commit, 'x');
    assert.equal(pickHostRemoteEntry([{ ...older, builtAtUtc: undefined }, newest], '3.2.2', linuxArm), newest);
  });

  it('matches version and triplet like nik, ignoring letter case', () => {
    const upper = { ...entry('AArch64-Linux', 'u1', '2026-01-01'), fpc: { version: '3.2.2' } };
    assert.equal(pickHostRemoteEntry([upper, { ...upper, fpc: { version: '3.3.1' } }], '3.2.2', linuxArm), upper);
  });

  it('falls back to x86_64 on Windows ARM64 only when there is no native build', () => {
    const winArm = { os: 'win64', cpu: 'aarch64' };
    const x64 = entry('x86_64-win64', 'x1', '2026-06-01');
    const arm = entry('aarch64-win64', 'a1', '2026-01-01');
    assert.equal(pickHostRemoteEntry([x64], '3.2.2', winArm), x64);
    assert.equal(pickHostRemoteEntry([x64, arm], '3.2.2', winArm), arm);
  });

  it('returns undefined when the version has no build for the host', () => {
    assert.equal(pickHostRemoteEntry([entry('x86_64-win64', 'x1', '2026-06-01')], '3.2.2', linuxArm), undefined);
    assert.equal(pickHostRemoteEntry([entry('aarch64-linux', 'a1', '2026-06-01')], '3.3.1', linuxArm), undefined);
  });
});

describe('sdkPickItem', () => {
  const host = { os: 'linux', cpu: 'x86_64' };

  it('offers an update only when the newest build is not the installed one', () => {
    // nik marks every build of an installed version and target as updateAvailable that is not the
    // installed one, older builds too. Only the newest build counts, as in `nik sdk list`.
    const installedNewest = entry('x86_64-linux', 'bbbbbbbbbb', '2026-05-01', { installed: true, installedCommit: 'bbbbbbbbbb' });
    const olderBuild = entry('x86_64-linux', 'aaaaaaaaaa', '2026-01-01', {
      installed: true,
      updateAvailable: true,
      installedCommit: 'bbbbbbbbbb'
    });
    assert.deepEqual(sdkPickItem([olderBuild, installedNewest], '3.2.2', host), {
      label: '$(check) FPC 3.2.2',
      description: 'stable · Installed, newest build (bbbbbbbb)',
      detail: 'nik sdk install 3.2.2',
      version: '3.2.2',
      channel: 'stable',
      subcommand: 'install'
    });

    const newer = entry('x86_64-linux', 'cccccccccc', '2026-06-01', {
      channel: 'insider',
      fpc: { version: '3.3.1' },
      installed: true,
      updateAvailable: true,
      installedCommit: 'bbbbbbbbbb'
    });
    assert.deepEqual(sdkPickItem([olderBuild, newer], '3.3.1', host), {
      label: '$(sync) FPC 3.3.1',
      description: 'insider · Newer build available (bbbbbbbb → cccccccc)',
      detail: 'nik sdk update 3.3.1',
      version: '3.3.1',
      channel: 'insider',
      subcommand: 'update'
    });
  });

  it('shows the installed commit, or the commit of the build when nik names none', () => {
    const noInstalledCommit = entry('x86_64-linux', 'dddddddddd', '2026-05-01', { installed: true, installedCommit: null });
    assert.equal(sdkPickItem([noInstalledCommit], '3.2.2', host)?.description, 'stable · Installed, newest build (dddddddd)');
    const noCommits = entry('x86_64-linux', '', '2026-05-01', { installed: true, updateAvailable: true });
    assert.equal(sdkPickItem([noCommits], '3.2.2', host)?.description, 'stable · Newer build available (unknown → unknown)');
  });

  it('offers the host build of a version that is installed only for another target', () => {
    const cross = entry('aarch64-linux', 'eeeeeeeeee', '2026-05-01', { installed: true, installedCommit: 'eeeeeeeeee' });
    const own = entry('x86_64-linux', 'ffffffffff', '2026-05-01');
    assert.deepEqual(sdkPickItem([cross, own], '3.2.2', host), {
      label: '$(cloud-download) FPC 3.2.2',
      description: 'stable · Download & Install (ffffffff)',
      detail: 'nik sdk install 3.2.2',
      version: '3.2.2',
      channel: 'stable',
      subcommand: 'install'
    });
    assert.equal(sdkPickItem([{ ...own, git: { commit: undefined } }], '3.2.2', host)?.description, 'stable · Download & Install');
  });

  it('orders stable releases newest-first ahead of insider builds newest-first', () => {
    const entries: RemoteCompilerEntry[] = [
      entry('x86_64-linux', 'a', '2026-01-01', { channel: 'stable', fpc: { version: '3.2.2' } }),
      entry('x86_64-linux', 'b', '2026-06-01', { channel: 'insider', fpc: { version: '3.2.5' } }),
      entry('x86_64-linux', 'c', '2026-06-02', { channel: 'insider', fpc: { version: '3.3.1' } }),
      entry('x86_64-linux', 'd', '2026-05-01', { channel: 'stable', fpc: { version: '3.2.4' } })
    ];
    const items = ['3.2.2', '3.2.5', '3.3.1', '3.2.4']
      .map((ver) => sdkPickItem(entries, ver, host)!)
      .sort(compareSdkPickItems);
    assert.deepEqual(
      items.map((i) => `${i.version}:${i.channel}`),
      ['3.2.4:stable', '3.2.2:stable', '3.3.1:insider', '3.2.5:insider']
    );
    assert.equal(compareSdkPickItems(items[0], items[0]), 0);
    assert.ok(
      compareSdkPickItems(
        { ...items[0], version: '3.2.rc2' },
        { ...items[0], version: '3.2.rc1' }
      ) < 0
    );
  });

  it('offers nothing for a version without a build for the host', () => {
    assert.equal(sdkPickItem([entry('aarch64-darwin', 'a', '2026-01-01')], '3.2.2', host), undefined);
  });
});

describe('sdkInstallArgs', () => {
  it('installs the build for this machine without a target', () => {
    assert.deepEqual(sdkInstallArgs('3.3.1'), ['install', '3.3.1']);
    assert.deepEqual(sdkInstallArgs('3.3.1', ''), ['install', '3.3.1']);
  });

  it('installs the build for a target given as triplet', () => {
    assert.deepEqual(sdkInstallArgs('3.3.1', 'x86_64-linux'), ['install', '3.3.1', '--target', 'x86_64-linux']);
    assert.deepEqual(sdkInstallArgs('3.2.2', 'aarch64-darwin'), ['install', '3.2.2', '--target', 'aarch64-darwin']);
  });

  it('ignores a target that is no triplet', () => {
    assert.deepEqual(sdkInstallArgs('3.3.1', 'native'), ['install', '3.3.1']);
    assert.deepEqual(sdkInstallArgs('3.3.1', '-linux'), ['install', '3.3.1']);
    assert.deepEqual(sdkInstallArgs('3.3.1', 'x86_64-'), ['install', '3.3.1']);
  });
});

describe('SDK maintenance args', () => {
  it('builds update and uninstall arguments with optional host flags', () => {
    assert.deepEqual(compilerUpdateArgs('3.3.1'), ['update', '3.3.1']);
    assert.deepEqual(compilerUpdateArgs('3.2.2', { os: 'win64', cpu: 'x86_64' }), [
      'update',
      '3.2.2',
      '--os',
      'win64',
      '--arch',
      'x86_64'
    ]);
    assert.deepEqual(compilerUninstallArgs('3.3.1'), ['uninstall', '3.3.1']);
    assert.deepEqual(compilerUninstallArgs('3.3.1', { os: '', cpu: 'aarch64' }), ['uninstall', '3.3.1']);
    assert.deepEqual(compilerUninstallArgs('3.3.1', { os: 'linux', cpu: 'aarch64' }), [
      'uninstall',
      '3.3.1',
      '--os',
      'linux',
      '--arch',
      'aarch64'
    ]);
  });

  it('builds Target Units, Cross-Tools and Sysroot uninstall arguments', () => {
    assert.deepEqual(targetUnitsUninstallArgs('3.3.1', 'x86_64-linux'), ['uninstall', '3.3.1', '--target', 'x86_64-linux']);
    assert.deepEqual(crossToolsUninstallArgs('linux'), ['uninstall', '--tools', 'linux']);
    assert.deepEqual(crossToolsUninstallArgs('linux', { os: 'win64', cpu: 'aarch64' }), [
      'uninstall',
      '--tools',
      'linux',
      '--os',
      'win64',
      '--arch',
      'aarch64'
    ]);
    assert.deepEqual(sysrootUninstallArgs('x86_64-linux'), ['uninstall', '--sysroot', 'x86_64-linux']);
  });
});
