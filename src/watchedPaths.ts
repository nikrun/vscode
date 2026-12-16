/**
 * Conversion of VS Code Explorer file/directory create, delete, and rename events into LSP
 * `workspace/didChangeWatchedFiles` notifications, kept free of the `vscode` API for unit tests.
 *
 * The extension's source glob watcher only matches known file extensions, so creating, renaming,
 * or deleting an empty directory (for example a `unitPaths` folder in `nik.yaml`) does not fire
 * the glob watcher. Forwarding workspace file/folder operations lets `nik lsp` refresh open
 * `nik.yaml` search-path diagnostics immediately.
 */

export const LspFileChangeType = {
  Created: 1,
  Changed: 2,
  Deleted: 3
} as const;

export type LspFileChangeTypeValue = (typeof LspFileChangeType)[keyof typeof LspFileChangeType];

export interface WatchedUriLike {
  readonly scheme: string;
  readonly fsPath: string;
  readonly uri: string;
}

export interface LspWatchedFileEvent {
  readonly uri: string;
  readonly type: LspFileChangeTypeValue;
}

const IgnoredSegments = new Set(['.nik', '.git', 'node_modules']);

/** True when `fsPath` lies inside an internal cache or VCS directory that `nik lsp` ignores. */
export function isIgnoredWatchedPath(fsPath: string): boolean {
  const parts = fsPath.split(/[\\/]+/);
  for (const part of parts) {
    if (IgnoredSegments.has(part.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function toWatchedFileEvents(
  items: readonly WatchedUriLike[],
  type: LspFileChangeTypeValue
): LspWatchedFileEvent[] {
  const out: LspWatchedFileEvent[] = [];
  for (const item of items) {
    if (item.scheme !== 'file' || !item.fsPath || isIgnoredWatchedPath(item.fsPath)) {
      continue;
    }
    out.push({ uri: item.uri, type });
  }
  return out;
}

export function toRenamedWatchedFileEvents(
  renames: readonly { readonly oldUri: WatchedUriLike; readonly newUri: WatchedUriLike }[]
): LspWatchedFileEvent[] {
  const out: LspWatchedFileEvent[] = [];
  for (const entry of renames) {
    out.push(...toWatchedFileEvents([entry.oldUri], LspFileChangeType.Deleted));
    out.push(...toWatchedFileEvents([entry.newUri], LspFileChangeType.Created));
  }
  return out;
}
