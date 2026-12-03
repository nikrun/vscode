/**
 * Who owns `Ctrl+Shift+B` in a Nikrun project, kept free of the `vscode` API.
 *
 * Without a default build task VS Code would ask which build task to run; Nikrun then builds
 * right away with `nik build`. A default build task the user configured (tasks.json:
 * `"group": { "kind": "build", "isDefault": true }`, or a file pattern as `isDefault`) always
 * wins: the key then runs VS Code's own build command, which starts that task.
 */

/**
 * True when one of the task lists (the `tasks` arrays of user, workspace and folder tasks.json
 * files; missing or malformed values are ignored) declares a default build task.
 */
export function hasDefaultBuildTask(taskLists: readonly unknown[]): boolean {
  return taskLists.some(
    (list) => Array.isArray(list) && list.some((task: unknown) => isDefaultBuildGroup(groupOf(task)))
  );
}

function groupOf(task: unknown): unknown {
  return typeof task === 'object' && task !== null ? (task as { group?: unknown }).group : undefined;
}

function isDefaultBuildGroup(group: unknown): boolean {
  if (typeof group !== 'object' || group === null) {
    return false; // `"group": "build"` alone is a build task, not the default one
  }
  const { kind, isDefault } = group as { kind?: unknown; isDefault?: unknown };
  return kind === 'build' && (isDefault === true || (typeof isDefault === 'string' && isDefault.length > 0));
}
