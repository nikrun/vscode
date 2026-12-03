/**
 * Which file changes refresh the Test Explorer, kept free of the `vscode` API.
 *
 * `nik test --list` scans the Pascal sources (`.pas`, `.pp`) in its discovery roots: the directory
 * of `entry` and every `unitPaths` directory of the active profile, each without subfolders, inside
 * the project and outside `.nik`, `.git` and `node_modules`. Test units (`*_test.pas`, `*.Test.pas`)
 * live next to the units they test, and the other sources of the roots are read as support units:
 * a test class may inherit from a class of a `*.TestKit.pas`, and a support unit may register
 * test classes. So a change of any Pascal source in a root can change the test list.
 *
 * The roots depend on the manifest and the profile, which `nik` does not report. The rule is
 * therefore any Pascal source of the active project outside those folders: a superset of the
 * roots, and in the usual layout (tests next to the code) hardly larger. Include files are not
 * scanned by `nik`, so they are left out. A listing is a static scan without compiling (about
 * 0.1 s for a small project, 0.6 s for one with 500 tests); refreshes are throttled and run one at
 * a time, so a burst of changes (a branch switch) costs one or two listings.
 */
import { posix, win32 } from 'path';
import { IgnoredDirNames } from './projectRoot';

/** Whether `filePath` is a Pascal source `nik test` scans: `.pas` or `.pp`, in any letter case. */
export function isPascalSourceFileName(filePath: string): boolean {
  return /\.(pas|pp)$/i.test(filePath);
}

/**
 * Whether a created, changed or deleted `filePath` can change the test list of the project in
 * `projectDir` (see above). Paths compare case-insensitively on Windows; the excluded folder
 * names in any letter case, like `nik` does.
 */
export function affectsTestList(filePath: string, projectDir: string, platform: string): boolean {
  if (!isPascalSourceFileName(filePath)) {
    return false;
  }
  const p = platform === 'win32' ? win32 : posix;
  const relative = p.relative(projectDir, filePath);
  if (relative.length === 0 || p.isAbsolute(relative) || relative.split(p.sep)[0] === '..') {
    return false;
  }
  const folders = relative.split(p.sep).slice(0, -1);
  return !folders.some((folder) => IgnoredDirNames.includes(folder.toLowerCase()));
}
