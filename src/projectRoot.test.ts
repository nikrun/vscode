import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findProjects,
  folderName,
  IgnoredDirNames,
  ManifestExcludeGlob,
  ManifestFileNames,
  ManifestGlob,
  ManifestLanguageId,
  Project,
  projectInFolder,
  projectKey,
  projectLocation,
  projectName,
  ProjectSelection,
  providedTaskTargets,
  selectProject,
  taskDirectory
} from './projectRoot';

function win(folders: string[], manifests: string[], extra: Partial<ProjectSelection> = {}): ProjectSelection {
  return { platform: 'win32', folders, manifests, ...extra };
}

function posix(folders: string[], manifests: string[], extra: Partial<ProjectSelection> = {}): ProjectSelection {
  return { platform: 'linux', folders, manifests, ...extra };
}

function manifestsOf(projects: Project[]): string[] {
  return projects.map((p) => p.manifestPath);
}

describe('manifest globs', () => {
  it('search the names nik reads and leave out package, tool and repository folders', () => {
    assert.equal(ManifestLanguageId, 'nik-yaml');
    assert.deepEqual(ManifestFileNames, ['nik.yaml', 'nik.yml']);
    assert.equal(ManifestGlob, '**/{nik.yaml,nik.yml}');
    assert.deepEqual(IgnoredDirNames, ['.nik', 'node_modules', '.git']);
    assert.equal(ManifestExcludeGlob, '**/{.nik,node_modules,.git}/**');
  });
});

describe('findProjects', () => {
  it('describes a project by its manifest, directory, folder and relative directory', () => {
    assert.deepEqual(findProjects(win(['C:\\repo'], ['C:\\repo\\example\\hello\\nik.yaml'])), [
      {
        manifestPath: 'C:\\repo\\example\\hello\\nik.yaml',
        dir: 'C:\\repo\\example\\hello',
        folder: 'C:\\repo',
        relativeDir: 'example/hello',
        key: 'c:\\repo\\example\\hello'
      }
    ]);
  });

  it('drops other file names, manifests outside the folders and below ignored folders', () => {
    const projects = findProjects(
      win(
        ['C:\\repo'],
        [
          'C:\\repo\\nik.yaml.bak',
          'C:\\repo\\other.yaml',
          'C:\\elsewhere\\nik.yaml',
          'C:\\repo-two\\nik.yaml',
          'C:\\repo\\.nik\\pkg\\dep\\nik.yaml',
          'C:\\repo\\sub\\NODE_MODULES\\x\\nik.yaml',
          'C:\\repo\\.Git\\nik.yaml',
          'C:\\repo\\app\\NIK.YAML'
        ]
      )
    );
    assert.deepEqual(manifestsOf(projects), ['C:\\repo\\app\\NIK.YAML']);
  });

  it('compares names and ignored folders exactly outside Windows', () => {
    const projects = findProjects(
      posix(['/repo'], ['/repo/a/NIK.YAML', '/repo/NODE_MODULES/b/nik.yaml', '/repo/node_modules/c/nik.yml'])
    );
    assert.deepEqual(manifestsOf(projects), ['/repo/NODE_MODULES/b/nik.yaml']);
  });

  it('keeps one project per directory, nik.yaml before nik.yml, in any order', () => {
    for (const manifests of [
      ['/r/nik.yml', '/r/nik.yaml'],
      ['/r/nik.yaml', '/r/nik.yml']
    ]) {
      assert.deepEqual(manifestsOf(findProjects(posix(['/r'], manifests))), ['/r/nik.yaml']);
    }
    assert.deepEqual(manifestsOf(findProjects(posix(['/r'], ['/r/nik.yml', '/r/nik.yml']))), ['/r/nik.yml']);
  });

  it('sorts by folder, then parents before subdirectories and siblings by name', () => {
    const projects = findProjects(
      posix(
        ['/b', '/a'],
        ['/a/nik.yaml', '/b/x/y/nik.yaml', '/b/x-z/nik.yaml', '/b/x/nik.yaml', '/b/nik.yaml', '/b/w/nik.yaml']
      )
    );
    assert.deepEqual(manifestsOf(projects), [
      '/b/nik.yaml',
      '/b/w/nik.yaml',
      '/b/x/nik.yaml',
      '/b/x/y/nik.yaml',
      '/b/x-z/nik.yaml',
      '/a/nik.yaml'
    ]);
  });

  it('assigns a manifest to the innermost of nested folders and ignores repeated folders', () => {
    const projects = findProjects(win(['C:\\repo', 'C:\\repo\\pkg', 'c:\\REPO\\'], ['C:\\repo\\pkg\\lib\\nik.yaml']));
    assert.equal(projects.length, 1);
    assert.equal(projects[0].folder, 'C:\\repo\\pkg');
    assert.equal(projects[0].relativeDir, 'lib');
    const outerFirst = findProjects(win(['C:\\repo\\pkg', 'C:\\repo'], ['C:\\repo\\pkg\\lib\\nik.yaml']));
    assert.equal(outerFirst[0].folder, 'C:\\repo\\pkg');
  });

  it('normalises separators and trailing separators, also for a drive root folder', () => {
    const projects = findProjects(win(['C:\\'], ['C:/tools//app/nik.yaml', 'C:\\nik.yaml']));
    assert.deepEqual(
      projects.map((p) => [p.manifestPath, p.dir, p.relativeDir]),
      [
        ['C:\\nik.yaml', 'C:\\', ''],
        ['C:\\tools\\app\\nik.yaml', 'C:\\tools\\app', 'tools/app']
      ]
    );
  });
});

describe('selectProject', () => {
  it('has no project without manifests', () => {
    assert.equal(selectProject(win(['C:\\repo'], [])), undefined);
    assert.equal(selectProject(win([], ['C:\\repo\\nik.yaml'])), undefined);
  });

  it('finds a manifest in a subfolder (the case a root-only lookup missed)', () => {
    assert.equal(selectProject(win(['C:\\repo'], ['C:\\repo\\example\\hello\\nik.yaml']))?.dir, 'C:\\repo\\example\\hello');
  });

  it('finds a manifest in the second folder of a multi-root workspace', () => {
    assert.equal(selectProject(posix(['/docs', '/app'], ['/app/nik.yaml']))?.dir, '/app');
  });

  it('takes the manifest nearest above the active file', () => {
    const manifests = ['/r/nik.yaml', '/r/examples/hello/nik.yaml', '/r/examples/nik.yaml'];
    const pick = (activeFile: string): string | undefined =>
      selectProject(posix(['/r'], manifests, { activeFile }))?.dir;
    assert.equal(pick('/r/examples/hello/src/hello.pas'), '/r/examples/hello');
    assert.equal(pick('/r/examples/hello/nik.yaml'), '/r/examples/hello');
    assert.equal(pick('/r/examples/other/other.pas'), '/r/examples');
    assert.equal(pick('/r/src/Lib.pas'), '/r');
    assert.equal(pick('/r/examples-old/x.pas'), '/r');
  });

  it('takes the nearest manifest also across nested workspace folders', () => {
    const selection = posix(['/r/pkg', '/r'], ['/r/nik.yaml', '/r/pkg/lib/nik.yaml'], { activeFile: '/r/pkg/lib/src/a.pas' });
    assert.deepEqual(manifestsOf(findProjects(selection)), ['/r/pkg/lib/nik.yaml', '/r/nik.yaml']);
    assert.equal(selectProject(selection)?.dir, '/r/pkg/lib');
  });

  it('keeps the package for files of fetched packages below .nik', () => {
    const selection = win(['C:\\r'], ['C:\\r\\nik.yaml', 'C:\\r\\.nik\\pkg\\dep\\nik.yaml'], {
      activeFile: 'C:\\r\\.nik\\pkg\\dep\\src\\Dep.pas'
    });
    assert.equal(selectProject(selection)?.dir, 'C:\\r');
  });

  it('compares the active file without letter case on Windows only', () => {
    assert.equal(
      selectProject(win(['c:\\r'], ['C:\\R\\A\\nik.yaml', 'c:\\r\\b\\nik.yaml'], { activeFile: 'c:\\r\\a\\x.pas' }))?.dir,
      'C:\\R\\A'
    );
    assert.equal(
      selectProject(posix(['/r'], ['/r/A/nik.yaml', '/r/b/nik.yaml'], { activeFile: '/r/a/x.pas' }))?.dir,
      '/r/A'
    );
  });

  it('falls back to the remembered project when the active file is in none', () => {
    const manifests = ['/r/nik.yaml', '/r/tools/gen/nik.yaml'];
    assert.equal(
      selectProject(posix(['/r', '/notes'], manifests, { activeFile: '/notes/todo.md', remembered: '/r/tools/gen/nik.yaml' }))?.dir,
      '/r/tools/gen'
    );
    assert.equal(selectProject(posix(['/r'], manifests, { remembered: '/r/tools/gen/nik.yml' }))?.dir, '/r/tools/gen');
    assert.equal(
      selectProject(win(['C:\\r'], ['C:\\r\\nik.yaml', 'C:\\r\\Tools\\nik.yaml'], { remembered: 'c:\\R\\tools\\NIK.yaml' }))?.dir,
      'C:\\r\\Tools'
    );
  });

  it('prefers the active file over the remembered project', () => {
    const selection = posix(['/r'], ['/r/a/nik.yaml', '/r/b/nik.yaml'], { activeFile: '/r/a/x.pas', remembered: '/r/b/nik.yaml' });
    assert.equal(selectProject(selection)?.dir, '/r/a');
  });

  it('ignores a remembered project that is gone', () => {
    assert.equal(selectProject(posix(['/r'], ['/r/nik.yaml'], { remembered: '/r/old/nik.yaml' }))?.dir, '/r');
  });

  it('else takes a folder root manifest, the first folder first', () => {
    assert.equal(selectProject(posix(['/a', '/b'], ['/a/sub/nik.yaml', '/b/nik.yaml']))?.dir, '/b');
    assert.equal(selectProject(posix(['/a', '/b'], ['/b/nik.yaml', '/a/nik.yaml']))?.dir, '/a');
  });

  it('else the shallowest manifest, by folder and name on equal depth', () => {
    assert.equal(selectProject(posix(['/r'], ['/r/z/y/nik.yaml', '/r/b/nik.yaml', '/r/a/nik.yaml']))?.dir, '/r/a');
    assert.equal(selectProject(posix(['/a', '/b'], ['/b/x/nik.yaml', '/a/x/y/nik.yaml']))?.dir, '/b/x');
    assert.equal(selectProject(posix(['/a', '/b'], ['/b/x/nik.yaml', '/a/z/nik.yaml']))?.dir, '/a/z');
  });
});

describe('projectInFolder', () => {
  const manifests = ['/a/nik.yaml', '/b/one/nik.yaml', '/b/two/nik.yaml'];
  const selection = posix(['/a', '/b'], manifests);

  it('keeps the active project when it lies in the folder', () => {
    const active = selectProject({ ...selection, remembered: '/b/two/nik.yaml' });
    assert.equal(projectInFolder(selection, active, '/b/')?.dir, '/b/two');
  });

  it('else picks among the projects of the folder', () => {
    const active = selectProject(selection);
    assert.equal(active?.dir, '/a');
    assert.equal(projectInFolder(selection, active, '/b')?.dir, '/b/one');
    assert.equal(projectInFolder(selection, undefined, '/b')?.dir, '/b/one');
    assert.equal(projectInFolder(selection, active, '/c'), undefined);
  });
});

describe('taskDirectory', () => {
  const project = selectProject(posix(['/r'], ['/r/app/nik.yaml']));

  it('runs nik in the project directory', () => {
    assert.equal(taskDirectory({ explicitManifest: false, project, scopeFolder: '/r', firstFolder: '/r' }), '/r/app');
  });

  it('keeps the folder for a task that names its manifest', () => {
    assert.equal(taskDirectory({ explicitManifest: true, project, scopeFolder: '/s', firstFolder: '/r' }), '/s');
    assert.equal(taskDirectory({ explicitManifest: true, project, firstFolder: '/r' }), '/r');
  });

  it('falls back to the task folder, then the first folder', () => {
    assert.equal(taskDirectory({ explicitManifest: false, scopeFolder: '/s', firstFolder: '/r' }), '/s');
    assert.equal(taskDirectory({ explicitManifest: false, firstFolder: '/r' }), '/r');
    assert.equal(taskDirectory({ explicitManifest: false }), undefined);
  });
});

describe('project names', () => {
  const [root, sub] = findProjects(win(['C:\\work\\repo'], ['C:\\work\\repo\\nik.yaml', 'C:\\work\\repo\\example\\hello\\nik.yaml']));
  const [driveRoot] = findProjects(win(['D:\\'], ['D:\\nik.yaml']));

  it('names a project by its directory, else by its folder', () => {
    assert.equal(projectName(sub), 'example/hello');
    assert.equal(projectName(root), 'repo');
    assert.equal(folderName(driveRoot), 'D:\\');
    assert.equal(projectName(driveRoot), 'D:\\');
  });

  it('shows no location for the root of the only folder', () => {
    assert.equal(projectLocation(root, 1), undefined);
    assert.equal(projectLocation(sub, 1), 'example/hello');
  });

  it('adds the folder name in a multi-root workspace', () => {
    assert.equal(projectLocation(root, 2), 'repo');
    assert.equal(projectLocation(sub, 2), 'repo/example/hello');
  });

  it('computes normalized comparison keys matching platform rules', () => {
    assert.equal(projectKey('C:\\Work\\Repo\\', 'win32'), 'c:\\work\\repo');
    assert.equal(projectKey('/Work/Repo/', 'linux'), '/Work/Repo');
  });
});

describe('providedTaskTargets', () => {
  it('provides one set for the workspace without a project', () => {
    assert.deepEqual(providedTaskTargets([]), [{}]);
  });

  it('runs the only project in its folder', () => {
    assert.deepEqual(providedTaskTargets(findProjects(posix(['/r'], ['/r/nik.yaml']))), [
      { folder: '/r', manifest: undefined, projectName: undefined }
    ]);
    assert.deepEqual(providedTaskTargets(findProjects(posix(['/r'], ['/r/app/nik.yaml']))), [
      { folder: '/r', manifest: 'app', projectName: undefined }
    ]);
  });

  it('binds each of several projects to its directory and names it', () => {
    const projects = findProjects(posix(['/r', '/s'], ['/r/nik.yaml', '/r/example/hello/nik.yaml', '/s/nik.yml']));
    assert.deepEqual(providedTaskTargets(projects), [
      { folder: '/r', manifest: '.', projectName: 'r' },
      { folder: '/r', manifest: 'example/hello', projectName: 'example/hello' },
      { folder: '/s', manifest: '.', projectName: 's' }
    ]);
  });
});
