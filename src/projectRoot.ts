/**
 * Which `nik.yaml` is the active Nikrun project, kept free of the `vscode` API.
 *
 * A workspace may hold several manifests: in subfolders (`example/hello/nik.yaml`), in other
 * folders of a multi-root workspace, or in example programs of a package (`examples/<name>/nik.yaml`).
 * The extension works with one of them at a time. It is, in this order:
 *
 * 1. the manifest nearest above the file in the active editor (a file of an example program
 *    belongs to the example, the other files to the package);
 * 2. the remembered project (the last active or picked one), while it still exists;
 * 3. the shallowest manifest: a manifest in a workspace folder root, the first folder first.
 *
 * Manifests below `.nik`, `node_modules` and `.git` belong to fetched packages, tools or
 * repository data, never to a project of the workspace.
 *
 * `nik` finds its manifest by walking up from the working directory (`nik.yaml` before
 * `nik.yml` in each directory), so the project directory is the working directory for `nik`.
 * Paths compare case-insensitively on Windows.
 */
import { posix, win32 } from 'path';

/** The path functions of one platform (`path.posix` or `path.win32`). */
type PlatformPath = typeof posix;

/** VS Code language identifier contributed for `nik.yaml` and `nik.yml` so external YAML extensions do not duplicate `nik lsp`. */
export const ManifestLanguageId = 'nik-yaml';

/** The manifest names `nik` looks for in a directory, in its order of preference. */
export const ManifestFileNames: readonly string[] = ['nik.yaml', 'nik.yml'];

/** Folders whose manifests are not projects of the workspace. */
export const IgnoredDirNames: readonly string[] = ['.nik', 'node_modules', '.git'];

/** Glob for the manifests of the workspace (`workspace.findFiles`, file watchers). */
export const ManifestGlob = `**/{${ManifestFileNames.join(',')}}`;

/** Exclude glob for `workspace.findFiles`: the folders of `IgnoredDirNames`. */
export const ManifestExcludeGlob = `**/{${IgnoredDirNames.join(',')}}/**`;

export interface Project {
  /** The `nik.yaml` (or `nik.yml`) of the project. */
  readonly manifestPath: string;
  /** Its directory: the working directory for `nik`. */
  readonly dir: string;
  /** The workspace folder that contains it (the innermost one for nested folders). */
  readonly folder: string;
  /** `dir` relative to `folder` with `/` separators; empty for the folder root. */
  readonly relativeDir: string;
  /** Comparison key of `dir` (lower case on Windows). */
  readonly key: string;
}

export interface ProjectSelection {
  /** `process.platform`: selects path rules and letter case. */
  readonly platform: string;
  /** The workspace folder paths, in workspace order. */
  readonly folders: readonly string[];
  /** The manifest paths found in the workspace. */
  readonly manifests: readonly string[];
  /** The file of the active editor, if any. */
  readonly activeFile?: string;
  /** The manifest of the remembered project, if any. */
  readonly remembered?: string;
}

interface PathRules {
  readonly p: PlatformPath;
  readonly key: (value: string) => string;
}

function rulesFor(platform: string): PathRules {
  return platform === 'win32'
    ? { p: win32, key: (value) => value.toLowerCase() }
    : { p: posix, key: (value) => value };
}

/** `value` normalised, without a trailing separator unless it is a root. */
function normalize(rules: PathRules, value: string): string {
  let normalized = rules.p.normalize(value);
  const root = rules.p.parse(normalized).root;
  while (normalized.length > root.length && normalized.endsWith(rules.p.sep)) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

/** Normalized comparison key for a project directory (case-insensitive on Windows). */
export function projectKey(dir: string, platform: string): string {
  const rules = rulesFor(platform);
  return rules.key(normalize(rules, dir));
}

/** True when `childKey` is `parentKey` or lies below it (both comparison keys). */
function isWithinKey(rules: PathRules, childKey: string, parentKey: string): boolean {
  const prefix = parentKey.endsWith(rules.p.sep) ? parentKey : parentKey + rules.p.sep;
  return childKey === parentKey || childKey.startsWith(prefix);
}

function compareSegments(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  return a.length - b.length;
}

interface Candidate {
  readonly project: Project;
  readonly folderIndex: number;
  readonly segments: readonly string[];
  readonly nameRank: number;
}

/**
 * The projects among `manifests`: inside a workspace folder, named like a manifest, not below an
 * ignored folder, one per directory (`nik.yaml` before `nik.yml`). Sorted by workspace folder,
 * then by directory, parents before their subdirectories.
 */
export function findProjects(selection: Pick<ProjectSelection, 'platform' | 'folders' | 'manifests'>): Project[] {
  const rules = rulesFor(selection.platform);
  const manifestNames = ManifestFileNames.map(rules.key);
  const ignored = new Set(IgnoredDirNames.map(rules.key));

  const folders: Array<{ path: string; key: string }> = [];
  for (const folder of selection.folders) {
    const normalized = normalize(rules, folder);
    const key = rules.key(normalized);
    if (!folders.some((f) => f.key === key)) {
      folders.push({ path: normalized, key });
    }
  }

  const byDir = new Map<string, Candidate>();
  for (const manifest of selection.manifests) {
    const manifestPath = normalize(rules, manifest);
    const nameRank = manifestNames.indexOf(rules.key(rules.p.basename(manifestPath)));
    if (nameRank < 0) {
      continue;
    }
    const dir = rules.p.dirname(manifestPath);
    const key = rules.key(dir);
    let folderIndex = -1;
    for (let i = 0; i < folders.length; i++) {
      const inner = isWithinKey(rules, key, folders[i].key);
      if (inner && (folderIndex < 0 || folders[i].key.length > folders[folderIndex].key.length)) {
        folderIndex = i;
      }
    }
    if (folderIndex < 0) {
      continue;
    }
    const folder = folders[folderIndex].path;
    const relative = rules.p.relative(folder, dir);
    const segments = relative.length > 0 ? relative.split(rules.p.sep) : [];
    if (segments.some((segment) => ignored.has(rules.key(segment)))) {
      continue;
    }
    const existing = byDir.get(key);
    if (existing && existing.nameRank <= nameRank) {
      continue;
    }
    byDir.set(key, {
      project: { manifestPath, dir, folder, relativeDir: segments.join('/'), key },
      folderIndex,
      segments: segments.map(rules.key),
      nameRank
    });
  }

  return Array.from(byDir.values())
    .sort((a, b) => a.folderIndex - b.folderIndex || compareSegments(a.segments, b.segments))
    .map((c) => c.project);
}

/** The active project (see the module comment); undefined when the workspace has none. */
export function selectProject(selection: ProjectSelection): Project | undefined {
  const rules = rulesFor(selection.platform);
  const projects = findProjects(selection);
  if (projects.length === 0) {
    return undefined;
  }

  if (selection.activeFile) {
    const fileKey = rules.key(normalize(rules, selection.activeFile));
    let nearest: Project | undefined;
    for (const project of projects) {
      if (isWithinKey(rules, fileKey, project.key) && (!nearest || project.key.length > nearest.key.length)) {
        nearest = project;
      }
    }
    if (nearest) {
      return nearest;
    }
  }

  if (selection.remembered) {
    const rememberedKey = rules.key(rules.p.dirname(normalize(rules, selection.remembered)));
    const remembered = projects.find((project) => project.key === rememberedKey);
    if (remembered) {
      return remembered;
    }
  }

  // Sorted by folder first, so the first of the shallowest is in the earliest folder.
  const depth = (project: Project): number => (project.relativeDir === '' ? 0 : project.relativeDir.split('/').length);
  return projects.reduce((best, project) => (depth(project) < depth(best) ? project : best));
}

/**
 * The project for `nik` started in workspace folder `folder` (a task of that folder): the active
 * project when it lies in the folder, else the project the rules pick among the folder's own.
 */
export function projectInFolder(selection: ProjectSelection, active: Project | undefined, folder: string): Project | undefined {
  const rules = rulesFor(selection.platform);
  if (active && isWithinKey(rules, active.key, rules.key(normalize(rules, folder)))) {
    return active;
  }
  return selectProject({ ...selection, folders: [folder] });
}

export interface TaskDirectoryInput {
  /** The task names its manifest itself (`"manifest"` in tasks.json), relative to its folder. */
  readonly explicitManifest: boolean;
  /** The workspace folder of a folder-scoped task. */
  readonly scopeFolder?: string;
  /** The first workspace folder. */
  readonly firstFolder?: string;
  /** The project of the task (`projectInFolder` or the active one). */
  readonly project?: Project;
}

/**
 * The working directory of a `nik` task: the project directory, so `nik` finds that project's
 * manifest. A task that names its manifest keeps running in its workspace folder, the base its
 * relative `manifest` path was written for.
 */
export function taskDirectory(input: TaskDirectoryInput): string | undefined {
  if (input.explicitManifest) {
    return input.scopeFolder ?? input.firstFolder;
  }
  return input.project?.dir ?? input.scopeFolder ?? input.firstFolder;
}

/** The last segment of the project's workspace folder (the folder itself for a drive root). */
export function folderName(project: Project): string {
  return project.folder.replace(/^.*[\\/]/, '') || project.folder;
}

/** How a project is named in lists: its directory below the folder, else the folder's name. */
export function projectName(project: Project): string {
  return project.relativeDir.length > 0 ? project.relativeDir : folderName(project);
}

/**
 * Where the project is, for the status: undefined when it is simply the workspace (the root of
 * the only folder), else its name, after the folder name in a multi-root workspace.
 */
export function projectLocation(project: Project, folderCount: number): string | undefined {
  if (folderCount <= 1) {
    return project.relativeDir.length > 0 ? project.relativeDir : undefined;
  }
  return project.relativeDir.length > 0 ? `${folderName(project)}/${project.relativeDir}` : folderName(project);
}

/** Where a set of provided `nik` tasks runs: one set per project. */
export interface ProvidedTaskTarget {
  /** The workspace folder of the tasks; undefined without a project (the workspace as a whole). */
  readonly folder?: string;
  /**
   * `manifest` of the task definition: the project directory relative to the folder (`.` for its
   * root when the workspace has several projects); undefined for the only project in its root.
   */
  readonly manifest?: string;
  /** Appended to the labels when the workspace has several projects. */
  readonly projectName?: string;
}

/**
 * The provided `nik` tasks of the workspace: one set per project, bound to its folder and
 * directory, so a task runs in its own project whichever project is active when it starts (also
 * when VS Code runs it again). Without a project, one set for the workspace.
 */
export function providedTaskTargets(projects: readonly Project[]): ProvidedTaskTarget[] {
  if (projects.length === 0) {
    return [{}];
  }
  return projects.map((project) => ({
    folder: project.folder,
    manifest: project.relativeDir.length > 0 ? project.relativeDir : projects.length > 1 ? '.' : undefined,
    projectName: projects.length > 1 ? projectName(project) : undefined
  }));
}
