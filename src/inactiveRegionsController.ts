import * as vscode from 'vscode';
import {
  InactiveRegionsStore,
  LspRange,
  normalizeInactiveOpacity,
  parseInactiveRegionsParams
} from './inactiveRegions';

function toVscodeRange(range: LspRange): vscode.Range {
  return new vscode.Range(
    new vscode.Position(range.start.line, range.start.character),
    new vscode.Position(range.end.line, range.end.character)
  );
}

/**
 * Applies dimmed opacity decorations to inactive conditional compilation regions reported
 * by `nik lsp` via `nikrun/inactiveRegions`.
 */
export class InactiveRegionsController implements vscode.Disposable {
  private readonly store = new InactiveRegionsStore((uri) => vscode.Uri.parse(uri).toString());
  private readonly disposables: vscode.Disposable[] = [];
  private decorationType: vscode.TextEditorDecorationType | undefined;
  private enabled = false;
  private opacity = 0;

  constructor() {
    this.syncDecorationType();
    this.disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() => this.applyAll()),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        this.store.delete(doc.uri.toString());
      })
    );
  }

  private readSettings(): { readonly enabled: boolean; readonly opacity: number } {
    const cfg = vscode.workspace.getConfiguration('nikrun');
    const enabled = cfg.get<boolean>('inactiveRegions.enabled', true);
    const opacity = normalizeInactiveOpacity(cfg.get<unknown>('inactiveRegions.opacity'));
    return { enabled, opacity };
  }

  private syncDecorationType(): void {
    const next = this.readSettings();
    if (this.enabled === next.enabled && this.opacity === next.opacity &&
        (!next.enabled || this.decorationType !== undefined)) {
      return;
    }

    this.decorationType?.dispose();
    this.decorationType = undefined;
    this.enabled = next.enabled;
    this.opacity = next.opacity;

    if (next.enabled) {
      this.decorationType = vscode.window.createTextEditorDecorationType({
        opacity: String(next.opacity)
      });
    }
  }

  private applyToEditor(editor: vscode.TextEditor): void {
    if (!this.decorationType) {
      return;
    }
    const ranges = this.store.get(editor.document.uri.toString()).map(toVscodeRange);
    editor.setDecorations(this.decorationType, ranges);
  }

  private applyToMatchingEditors(normalizedKey: string): void {
    if (!this.decorationType) {
      return;
    }
    for (const editor of vscode.window.visibleTextEditors) {
      if (vscode.Uri.parse(editor.document.uri.toString()).toString() === normalizedKey) {
        this.applyToEditor(editor);
      }
    }
  }

  private applyAll(): void {
    if (!this.decorationType) {
      return;
    }
    for (const editor of vscode.window.visibleTextEditors) {
      this.applyToEditor(editor);
    }
  }

  public update(rawParams: unknown): void {
    const parsed = parseInactiveRegionsParams(rawParams);
    if (!parsed) {
      return;
    }
    const key = this.store.set(parsed.uri, parsed.ranges);
    this.applyToMatchingEditors(key);
  }

  public clear(): void {
    this.store.clear();
    if (this.decorationType) {
      for (const editor of vscode.window.visibleTextEditors) {
        editor.setDecorations(this.decorationType, []);
      }
    }
  }

  public refreshSettings(): void {
    this.syncDecorationType();
    this.applyAll();
  }

  public dispose(): void {
    this.store.clear();
    this.decorationType?.dispose();
    this.decorationType = undefined;
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
