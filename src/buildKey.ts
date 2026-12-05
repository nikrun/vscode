/**
 * Who owns `Ctrl+Shift+B` in a Nikrun project, kept free of the `vscode` API.
 *
 * Without a default build task VS Code would ask which build task to run; Nikrun then builds
 * right away with `nik build`. A default build task the user configured (tasks.json:
 * `"group": { "kind": "build", "isDefault": true }`) wins: the key then runs VS Code's own build
 * command, which starts that task. A file pattern as `isDefault` makes a task the default only
 * for files it matches, as in VS Code: the path of the active file relative to its workspace
 * folder, case ignored.
 */

/**
 * True when one of the task lists (the `tasks` arrays of user, workspace and folder tasks.json
 * files; missing or malformed values are ignored) declares a default build task. `activeFile` is
 * the path of the active file relative to its workspace folder (`/` separated), or undefined
 * without one; a pattern default counts only when it matches it.
 */
export function hasDefaultBuildTask(taskLists: readonly unknown[], activeFile?: string): boolean {
  return taskLists.some(
    (list) => Array.isArray(list) && list.some((task: unknown) => isDefaultBuildGroup(groupOf(task), activeFile))
  );
}

function groupOf(task: unknown): unknown {
  return typeof task === 'object' && task !== null ? (task as { group?: unknown }).group : undefined;
}

function isDefaultBuildGroup(group: unknown, activeFile: string | undefined): boolean {
  if (typeof group !== 'object' || group === null) {
    return false; // `"group": "build"` alone is a build task, not the default one
  }
  const { kind, isDefault } = group as { kind?: unknown; isDefault?: unknown };
  if (kind !== 'build') {
    return false;
  }
  if (typeof isDefault === 'string') {
    return isDefault.length > 0 && activeFile !== undefined && globMatches(isDefault, activeFile);
  }
  return isDefault === true;
}

/**
 * Whether a glob pattern matches a `/` separated path, case ignored: `**` spans folders, `*` and
 * `?` stay within one, `{a,b}` lists alternatives and `[...]` a character class.
 */
export function globMatches(pattern: string, path: string): boolean {
  return new RegExp(`^${globSource(pattern)}$`, 'i').test(path.replace(/\\/g, '/'));
}

function globSource(pattern: string): string {
  let source = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      i += 2;
      if (pattern[i] === '/') {
        i++;
        source += '(?:.*/)?'; // `**/` also matches no folder at all
      } else {
        source += '.*';
      }
      continue;
    }
    if (c === '*') {
      source += '[^/]*';
    } else if (c === '?') {
      source += '[^/]';
    } else if (c === '{') {
      const end = pattern.indexOf('}', i);
      if (end < 0) {
        source += '\\{';
      } else {
        source += `(?:${pattern.slice(i + 1, end).split(',').map(globSource).join('|')})`;
        i = end;
      }
    } else if (c === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end < 0) {
        source += '\\[';
      } else {
        const body = pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\');
        source += `[${body}]`;
        i = end;
      }
    } else {
      source += c.replace(/[.+^$()|\\\]]/g, '\\$&');
    }
    i++;
  }
  return source;
}
