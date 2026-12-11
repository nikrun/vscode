import * as vscode from 'vscode';
import { spawnNikProgressStream } from './cli';
import {
  ProgressCommandKind,
  ProgressStreamTracker,
  resolveStreamOutcome,
  summarizeDoneMessage
} from './progressStream';

export interface NikProgressOperationOptions {
  readonly nikExe: string;
  readonly subArgs: string[];
  readonly title: string;
  readonly commandKind: ProgressCommandKind;
  readonly cwd?: string;
  readonly log: (line: string) => void;
  readonly showOutput: () => void;
  readonly onSuccess?: () => Promise<void>;
}

/**
 * Runs a long-running `nik ... --json-stream` operation inside a cancellable VS Code notification
 * progress bar, refreshes extension state on success, and surfaces actionable errors on failure.
 */
export async function runNikProgressOperation(
  options: NikProgressOperationOptions
): Promise<boolean> {
  const tracker = new ProgressStreamTracker();
  const commandLabel = `nik ${options.subArgs.join(' ')}`;
  options.log(`[Nikrun] Starting: ${commandLabel}`);

  const result = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: options.title,
      cancellable: true
    },
    async (progress, token) =>
      spawnNikProgressStream(
        options.nikExe,
        options.subArgs,
        options.cwd,
        (event) => {
          if (event.event === 'step') {
            options.log(`[Nikrun] [${event.phase}] ${event.message}`);
          } else if (event.event === 'log') {
            options.log(`[Nikrun] [${event.level}] ${event.message}`);
          }
          const update = tracker.handleEvent(event);
          if (update) {
            progress.report(update);
          }
        },
        token,
        (chunk) => {
          const trimmed = chunk.trimEnd();
          if (trimmed.length > 0) {
            options.log(`[Nikrun] ${trimmed}`);
          }
        }
      )
  );

  const outcome = resolveStreamOutcome(
    tracker,
    result.exitCode,
    result.stderr,
    result.runError,
    result.cancelled,
    commandLabel
  );

  if (outcome.kind === 'cancelled') {
    options.log(`[Nikrun] Cancelled: ${commandLabel}`);
    return false;
  }

  if (outcome.kind === 'error') {
    options.log(`[Nikrun] Failed (${commandLabel}): ${outcome.message}`);
    const action = await vscode.window.showErrorMessage(
      `Nikrun: ${outcome.message}`,
      'Show Output'
    );
    if (action === 'Show Output') {
      options.showOutput();
    }
    return false;
  }

  if (options.onSuccess) {
    await options.onSuccess();
  }
  const summary = summarizeDoneMessage(options.commandKind, outcome.done);
  options.log(`[Nikrun] Completed: ${summary}`);
  void vscode.window.showInformationMessage(`Nikrun: ${summary}`);
  return true;
}
