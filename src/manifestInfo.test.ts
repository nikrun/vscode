import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  failedStatus,
  hasProfile,
  ManifestInfo,
  manifestArgs,
  nikLacksManifestCommand,
  NikInstallUrl,
  nikTooOldMessage,
  parseManifestInfo,
  parseRecursiveManifests,
  queryToolchainStatus,
  recursiveManifestArgs,
  sdkShortCommit,
  toolchainStatus,
  undefinedProfileStatus
} from './manifestInfo';
import { NikCommandError, parseNikJson } from './nikJson';

// The documented output of `nik inspect manifest --json` (cli main, a project with a profile `fpc322`).
const sample =
  '{"success":true,"manifestPath":"C:\\\\Dev\\\\nikrun\\\\cli\\\\nik.yaml","projectDir":"C:\\\\Dev\\\\nikrun\\\\cli",' +
  '"kind":"program","name":"nik","profiles":["debug","release","fpc322"],"activeProfile":"fpc322",' +
  '"resolved":{"fpcVersion":"3.2.2","targetTriplet":"x86_64-win64","hostTriplet":"aarch64-win64",' +
  '"entryPath":"C:\\\\Dev\\\\nikrun\\\\cli\\\\src\\\\nik.pas","sdkInstalled":true,' +
  '"sdkId":"nikrun-fpc-sdk-3.2.2-0d122c49-x86_64-win64"}}';

function sampleJson(): Record<string, unknown> {
  return JSON.parse(sample) as Record<string, unknown>;
}

function info(resolved: Partial<ManifestInfo['resolved']> = {}, profiles = ['debug', 'release']): ManifestInfo {
  const parsed = parseManifestInfo(sampleJson());
  return { ...parsed, profiles, resolved: { ...parsed.resolved, ...resolved } };
}

describe('manifestArgs', () => {
  it('names the profile and the manifest of the active project', () => {
    assert.deepEqual(manifestArgs('release', '/work/app/nik.yaml'), [
      'inspect',
      'manifest',
      '--profile',
      'release',
      '--manifest',
      '/work/app/nik.yaml'
    ]);
  });
});

describe('parseManifestInfo', () => {
  it('reads the documented response', () => {
    const parsed = parseManifestInfo(parseNikJson<unknown>(sample, '', null, 'nik inspect manifest'));
    assert.deepEqual(parsed, {
      manifestPath: 'C:\\Dev\\nikrun\\cli\\nik.yaml',
      projectDir: 'C:\\Dev\\nikrun\\cli',
      kind: 'program',
      name: 'nik',
      profiles: ['debug', 'release', 'fpc322'],
      activeProfile: 'fpc322',
      resolved: {
        fpcVersion: '3.2.2',
        targetTriplet: 'x86_64-win64',
        hostTriplet: 'aarch64-win64',
        entryPath: 'C:\\Dev\\nikrun\\cli\\src\\nik.pas',
        sdkInstalled: true,
        sdkId: 'nikrun-fpc-sdk-3.2.2-0d122c49-x86_64-win64'
      }
    });
  });

  it('accepts null for the Free Pascal version, the entry and the SDK', () => {
    const json = sampleJson();
    json.resolved = { ...(json.resolved as object), fpcVersion: null, entryPath: null, sdkInstalled: false, sdkId: null };
    const parsed = parseManifestInfo(json);
    assert.equal(parsed.resolved.fpcVersion, null);
    assert.equal(parsed.resolved.entryPath, null);
    assert.equal(parsed.resolved.sdkId, null);
    assert.equal(parsed.resolved.sdkInstalled, false);
  });

  it('rejects a response that is not an object', () => {
    assert.throws(() => parseManifestInfo(null), /unexpected response \(not an object\)/);
    assert.throws(() => parseManifestInfo('text'), /not an object/);
  });

  const broken: Array<[string, (json: Record<string, unknown>) => void]> = [
    ['success', (json) => delete json.success],
    ['profiles', (json) => (json.profiles = 'debug')],
    ['profiles', (json) => (json.profiles = ['debug', 1])],
    ['resolved', (json) => (json.resolved = null)],
    ['resolved', (json) => (json.resolved = 'x')],
    ['resolved.sdkInstalled', (json) => (json.resolved = { ...(json.resolved as object), sdkInstalled: 'yes' })],
    ['manifestPath', (json) => delete json.manifestPath],
    ['projectDir', (json) => (json.projectDir = 1)],
    ['kind', (json) => (json.kind = null)],
    ['name', (json) => delete json.name],
    ['activeProfile', (json) => delete json.activeProfile],
    ['resolved.fpcVersion', (json) => (json.resolved = { ...(json.resolved as object), fpcVersion: 3.2 })],
    ['resolved.targetTriplet', (json) => (json.resolved = { ...(json.resolved as object), targetTriplet: null })],
    ['resolved.hostTriplet', (json) => (json.resolved = { ...(json.resolved as object), hostTriplet: undefined })],
    ['resolved.entryPath', (json) => (json.resolved = { ...(json.resolved as object), entryPath: false })],
    ['resolved.sdkId', (json) => (json.resolved = { ...(json.resolved as object), sdkId: 7 })]
  ];
  for (const [field, breakIt] of broken) {
    it(`rejects a wrong ${field}`, () => {
      const json = sampleJson();
      breakIt(json);
      assert.throws(() => parseManifestInfo(json), (err: unknown) => err instanceof Error && err.message.includes(`(${field})`));
    });
  }
});

describe('nikLacksManifestCommand', () => {
  it('recognises the unknown command error of an older nik', () => {
    // nik 0.4.0: `nik inspect manifest --json` prints this error object and exits with 2
    assert.equal(
      nikLacksManifestCommand('unknown command "inspect" for "nik". Run \'nik --help\' for usage.'),
      true
    );
    // without --json handling: the plain error line on stderr
    assert.equal(nikLacksManifestCommand('error: Unknown command "inspect" for "nik"'), true);
  });

  it('leaves other errors alone', () => {
    assert.equal(nikLacksManifestCommand("Profile 'ci' is not defined in 'program.profiles' (available: debug, release)."), false);
    assert.equal(nikLacksManifestCommand('unknown command "biuld" for "nik"'), false);
  });

  it('names the minimum nik and where to update it', () => {
    assert.match(nikTooOldMessage(), /nik 0\.6\.0 or newer/);
    assert.ok(nikTooOldMessage().includes(NikInstallUrl));
  });
});

describe('hasProfile', () => {
  it('matches profile names regardless of letter case', () => {
    assert.equal(hasProfile(['debug', 'release', 'CI'], 'ci'), true);
    assert.equal(hasProfile(['debug', 'release'], 'fpc322'), false);
  });
});

describe('sdkShortCommit', () => {
  it('takes the commit out of the SDK id', () => {
    assert.equal(sdkShortCommit('nikrun-fpc-sdk-3.2.2-0d122c49-x86_64-win64'), '0d122c49');
    assert.equal(sdkShortCommit('NIKRUN-FPC-SDK-3.3.1-ABCDEF01-aarch64-darwin'), 'abcdef01');
  });

  it('gives up on another format', () => {
    assert.equal(sdkShortCommit('custom-sdk'), undefined);
  });
});

describe('toolchainStatus', () => {
  it('shows version, target and SDK commit of an installed SDK', () => {
    const status = toolchainStatus(info());
    assert.equal(status.severity, 'information');
    assert.equal(status.text, '$(nikrun-icon) FPC 3.2.2');
    assert.equal(status.detail, 'x86_64-win64 · 0d122c49 (nik.yaml)');
    assert.equal(status.command.command, 'nikrun.openManifest');
    assert.equal(status.sdkMissing, false);
    assert.equal(status.undefinedProfile, false);
    assert.equal(status.problem, undefined);
  });

  it('shows the whole SDK id when it has no commit part', () => {
    assert.equal(toolchainStatus(info({ sdkId: 'custom-sdk' })).detail, 'x86_64-win64 · custom-sdk (nik.yaml)');
  });

  it('offers to install a missing SDK', () => {
    const status = toolchainStatus(info({ sdkInstalled: false, sdkId: null, targetTriplet: 'aarch64-win64' }));
    assert.equal(status.severity, 'warning');
    assert.equal(status.text, 'FPC 3.2.2 not installed');
    assert.equal(status.detail, 'Required by nik.yaml for nik lsp (aarch64-win64)');
    assert.equal(status.command.command, 'nikrun.installSdk');
    assert.equal(status.command.title, 'Install SDK');
    assert.equal(status.command.tooltip, 'Install Free Pascal 3.2.2 SDK');
    assert.deepEqual(status.command.arguments, ['3.2.2']);
    assert.equal(status.sdkMissing, true);
  });

  it('offers to install the SDK of a cross target for that target', () => {
    const status = toolchainStatus(info({ sdkInstalled: false, sdkId: null, targetTriplet: 'x86_64-linux' }));
    assert.equal(status.detail, 'Required by nik.yaml for nik lsp (x86_64-linux)');
    assert.equal(status.command.title, 'Install SDK');
    assert.equal(status.command.tooltip, 'Install Free Pascal 3.2.2 SDK for x86_64-linux');
    assert.deepEqual(status.command.arguments, ['3.2.2', 'x86_64-linux']);
  });

  it('treats an installed SDK without id as missing', () => {
    assert.equal(toolchainStatus(info({ sdkInstalled: true, sdkId: null })).sdkMissing, true);
  });

  it('asks for toolchain.fpc when nik.yaml sets none', () => {
    const status = toolchainStatus(info({ fpcVersion: null, sdkInstalled: false, sdkId: null }));
    assert.equal(status.severity, 'warning');
    assert.equal(status.text, 'FPC: Missing toolchain.fpc');
    assert.equal(status.command.command, 'nikrun.openManifest');
    assert.equal(status.sdkMissing, false);
  });
});

describe('failedStatus', () => {
  it('shows the error of nik', () => {
    const status = failedStatus("nik.yaml:3: Unknown key 'tolchain' in program.");
    assert.equal(status.severity, 'error');
    assert.equal(status.text, 'nik.yaml could not be resolved');
    assert.equal(status.detail, "nik.yaml:3: Unknown key 'tolchain' in program.");
    assert.equal(status.command.command, 'nikrun.openManifest');
    assert.equal(status.problem, "nik.yaml:3: Unknown key 'tolchain' in program.");
  });

  it('asks to update a nik without nik inspect manifest', () => {
    const status = failedStatus('unknown command "inspect" for "nik". Run \'nik --help\' for usage.');
    assert.equal(status.severity, 'error');
    assert.equal(status.text, 'nik is too old for this extension');
    assert.equal(status.detail, nikTooOldMessage());
    assert.equal(status.command.command, 'vscode.open');
    assert.equal(status.command.url, NikInstallUrl);
  });
});

describe('undefinedProfileStatus', () => {
  it('lists the profiles of nik.yaml and offers to switch', () => {
    const status = undefinedProfileStatus('ci', ['debug', 'release', 'fpc322']);
    assert.equal(status.text, "Profile 'ci' is not defined");
    assert.equal(status.detail, 'nik.yaml defines debug, release, fpc322; select one of them');
    assert.equal(status.command.command, 'nikrun.selectProfile');
    assert.equal(status.undefinedProfile, true);
  });
});

describe('queryToolchainStatus', () => {
  const unknownProfile = new NikCommandError(
    "Profile 'ci' is not defined in 'program.profiles' (available: debug, release, fpc322).",
    1
  );

  it('queries the active profile', async () => {
    const asked: string[] = [];
    const status = await queryToolchainStatus(async (profile) => {
      asked.push(profile);
      return info();
    }, 'fpc322');
    assert.deepEqual(asked, ['fpc322']);
    assert.equal(status.text, '$(nikrun-icon) FPC 3.2.2');
  });

  it('reports a profile that nik.yaml no longer defines', async () => {
    const asked: string[] = [];
    const status = await queryToolchainStatus(async (profile) => {
      asked.push(profile);
      if (profile === 'ci') {
        throw unknownProfile;
      }
      return info({}, ['debug', 'release', 'fpc322']);
    }, 'ci');
    assert.deepEqual(asked, ['ci', 'debug']);
    assert.equal(status.undefinedProfile, true);
    assert.equal(status.detail, 'nik.yaml defines debug, release, fpc322; select one of them');
    assert.equal(status.problem, unknownProfile.message);
  });

  it('shows the error when the profile exists but nik.yaml is broken for it', async () => {
    const broken = new Error("Missing required 'program.entry' (e.g. src/main.pas) for profile 'fpc322'.");
    const status = await queryToolchainStatus(async (profile) => {
      if (profile === 'fpc322') {
        throw broken;
      }
      return info({}, ['debug', 'release', 'fpc322']);
    }, 'fpc322');
    assert.equal(status.text, 'nik.yaml could not be resolved');
    assert.equal(status.detail, broken.message);
  });

  it('shows the first error when the debug query fails as well', async () => {
    const status = await queryToolchainStatus(async (profile) => {
      throw new Error(`broken nik.yaml (${profile})`);
    }, 'ci');
    assert.equal(status.detail, 'broken nik.yaml (ci)');
    assert.equal(status.undefinedProfile, false);
  });

  it('does not query again for debug or for a nik without nik inspect manifest', async () => {
    for (const [profile, message] of [
      ['Debug', 'invalid YAML'],
      ['ci', 'unknown command "inspect" for "nik".']
    ]) {
      const asked: string[] = [];
      const status = await queryToolchainStatus(async (p) => {
        asked.push(p);
        throw new Error(message);
      }, profile);
      assert.deepEqual(asked, [profile]);
      assert.equal(status.problem, message);
    }
  });
});

describe('recursiveManifestArgs & parseRecursiveManifests', () => {
  it('builds the CLI arguments', () => {
    assert.deepEqual(recursiveManifestArgs('release', '/work/repo'), [
      'inspect',
      'manifest',
      '--recursive',
      '--profile',
      'release',
      '--manifest',
      '/work/repo'
    ]);
  });

  it('parses valid entries, profileUndefined fallback and broken manifest errors', () => {
    const valid = { ...sampleJson(), profileUndefined: false };
    const fallback = { ...sampleJson(), activeProfile: 'debug', profileUndefined: true };
    const broken = {
      success: false,
      manifestPath: 'C:\\work\\broken\\nik.yaml',
      projectDir: 'C:\\work\\broken',
      error: 'invalid YAML'
    };
    const parsed = parseRecursiveManifests({
      success: true,
      rootDir: 'C:\\Dev\\nikrun\\cli',
      manifests: [valid, fallback, broken]
    });
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].ok, true);
    if (parsed[0].ok) {
      assert.equal(parsed[0].profileUndefined, false);
      assert.equal(parsed[0].info.name, 'nik');
    }
    assert.equal(parsed[1].ok, true);
    if (parsed[1].ok) {
      assert.equal(parsed[1].profileUndefined, true);
    }
    assert.deepEqual(parsed[2], {
      ok: false,
      manifestPath: 'C:\\work\\broken\\nik.yaml',
      projectDir: 'C:\\work\\broken',
      error: 'invalid YAML'
    });
  });

  it('rejects malformed recursive payloads', () => {
    assert.throws(() => parseRecursiveManifests(null), /\(not an object\)/);
    assert.throws(() => parseRecursiveManifests({ success: false, manifests: [] }), /\(success\)/);
    assert.throws(() => parseRecursiveManifests({ success: true, manifests: 'bad' }), /\(manifests\)/);
    assert.throws(() => parseRecursiveManifests({ success: true, manifests: [null] }), /\(manifests\[0\]\)/);
    assert.throws(
      () => parseRecursiveManifests({ success: true, manifests: [{ ...sampleJson(), profileUndefined: 'no' }] }),
      /\(manifests\[0\]\.profileUndefined\)/
    );
    assert.throws(
      () => parseRecursiveManifests({ success: true, manifests: [{ success: 'maybe' }] }),
      /\(manifests\[0\]\.success\)/
    );
    assert.throws(
      () =>
        parseRecursiveManifests({
          success: true,
          manifests: [{ success: false, manifestPath: 1, projectDir: 'x', error: 'e' }]
        }),
      /\(manifests\[0\]\.manifestPath\)/
    );
  });
});
