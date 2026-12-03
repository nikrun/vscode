import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findNikExecutable,
  nikCandidates,
  NikExecutableCache,
  nikExecutableName,
  nikrunHome,
  NikLookup,
  splitPathEnv
} from './nikExecutable';

const win: NikLookup = {
  platform: 'win32',
  cliPath: '',
  nikrunHomeSetting: '',
  nikrunHomeEnv: undefined,
  homeDir: 'C:\\Users\\dev',
  pathEnv: 'C:\\Tools;"C:\\Program Files\\Nikrun";;C:\\Windows'
};

const linux: NikLookup = {
  platform: 'linux',
  cliPath: '',
  nikrunHomeSetting: '',
  nikrunHomeEnv: undefined,
  homeDir: '/home/dev',
  pathEnv: '/usr/local/bin::/usr/bin'
};

describe('nikExecutableName', () => {
  it('adds .exe on Windows only', () => {
    assert.equal(nikExecutableName('win32'), 'nik.exe');
    assert.equal(nikExecutableName('linux'), 'nik');
    assert.equal(nikExecutableName('darwin'), 'nik');
  });
});

describe('nikrunHome', () => {
  it('prefers the setting, then NIKRUN_HOME, then ~/.nikrun', () => {
    assert.equal(nikrunHome({ ...linux, nikrunHomeSetting: ' /opt/nikrun ', nikrunHomeEnv: '/env/nikrun' }), '/opt/nikrun');
    assert.equal(nikrunHome({ ...linux, nikrunHomeSetting: '  ', nikrunHomeEnv: ' /env/nikrun ' }), '/env/nikrun');
    assert.equal(nikrunHome({ ...linux, nikrunHomeEnv: ' ' }), '/home/dev/.nikrun');
    assert.equal(nikrunHome(win), 'C:\\Users\\dev\\.nikrun');
  });
});

describe('splitPathEnv', () => {
  it('splits with the delimiter of the platform and drops empty entries', () => {
    assert.deepEqual(splitPathEnv(linux.pathEnv, 'linux'), ['/usr/local/bin', '/usr/bin']);
    assert.deepEqual(splitPathEnv(win.pathEnv, 'win32'), ['C:\\Tools', 'C:\\Program Files\\Nikrun', 'C:\\Windows']);
  });

  it('copes with a missing PATH', () => {
    assert.deepEqual(splitPathEnv(undefined, 'linux'), []);
    assert.deepEqual(splitPathEnv('', 'win32'), []);
  });
});

describe('nikCandidates', () => {
  it('searches the Nikrun home first, then PATH', () => {
    assert.deepEqual(nikCandidates(linux), ['/home/dev/.nikrun/bin/nik', '/usr/local/bin/nik', '/usr/bin/nik']);
    assert.deepEqual(nikCandidates({ ...win, nikrunHomeEnv: 'D:\\nikrun' }), [
      'D:\\nikrun\\bin\\nik.exe',
      'C:\\Tools\\nik.exe',
      'C:\\Program Files\\Nikrun\\nik.exe',
      'C:\\Windows\\nik.exe'
    ]);
  });

  it('uses nikrun.cliPath alone when it is set', () => {
    assert.deepEqual(nikCandidates({ ...linux, cliPath: ' /src/cli/.nik/bin/nik ' }), ['/src/cli/.nik/bin/nik']);
  });
});

describe('findNikExecutable', () => {
  it('returns the first existing candidate', () => {
    const files = new Set(['/usr/bin/nik', '/usr/local/bin/nik']);
    assert.equal(findNikExecutable(linux, (f) => files.has(f)), '/usr/local/bin/nik');
    files.add('/home/dev/.nikrun/bin/nik');
    assert.equal(findNikExecutable(linux, (f) => files.has(f)), '/home/dev/.nikrun/bin/nik');
  });

  it('does not fall back when the configured nikrun.cliPath is missing', () => {
    const files = new Set(['/home/dev/.nikrun/bin/nik']);
    assert.equal(findNikExecutable({ ...linux, cliPath: '/missing/nik' }, (f) => files.has(f)), undefined);
  });

  it('returns undefined when no candidate exists', () => {
    assert.equal(findNikExecutable(linux, () => false), undefined);
  });
});

describe('NikExecutableCache', () => {
  it('looks up once and reuses the binary while it exists', () => {
    const files = new Set(['/a/nik']);
    let lookups = 0;
    const cache = new NikExecutableCache(
      () => {
        lookups++;
        return [...files][0];
      },
      (f) => files.has(f)
    );
    assert.equal(cache.get(), '/a/nik');
    assert.equal(cache.get(), '/a/nik');
    assert.equal(lookups, 1);

    files.delete('/a/nik');
    files.add('/b/nik');
    assert.equal(cache.get(), '/b/nik');
    assert.equal(lookups, 2);
  });

  it('does not remember a failed lookup', () => {
    let result: string | undefined;
    let lookups = 0;
    const cache = new NikExecutableCache(
      () => {
        lookups++;
        return result;
      },
      () => true
    );
    assert.equal(cache.get(), undefined);
    result = '/installed/nik';
    assert.equal(cache.get(), '/installed/nik');
    assert.equal(lookups, 2);
  });

  it('looks up again after invalidate', () => {
    let result = '/old/nik';
    let lookups = 0;
    const cache = new NikExecutableCache(
      () => {
        lookups++;
        return result;
      },
      () => true
    );
    assert.equal(cache.get(), '/old/nik');
    result = '/new/nik';
    assert.equal(cache.get(), '/old/nik');
    cache.invalidate();
    assert.equal(cache.get(), '/new/nik');
    assert.equal(lookups, 2);
  });
});
