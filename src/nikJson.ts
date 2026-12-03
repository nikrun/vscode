/**
 * Interpretation of `nik ... --json` output, kept free of the `vscode` API so it can be unit-tested.
 *
 * With `--json`, `nik` reports every failure as `{ "success": false, "exitCode": n, "error": "..." }`
 * on stdout and exits non-zero. Such an object is turned into a rejected result here, so callers
 * never see a failure object in place of the response they expect.
 */

export class NikCommandError extends Error {
  public readonly exitCode: number | undefined;

  constructor(message: string, exitCode: number | undefined) {
    super(message);
    this.name = 'NikCommandError';
    this.exitCode = exitCode;
  }
}

/** The text of an error for a user-facing message, without the `Error:` prefix. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Parses the stdout of a `nik ... --json` call.
 *
 * @param stdout   the complete stdout of the process
 * @param stderr   the complete stderr of the process
 * @param runError the error of the process (non-zero exit, spawn failure), or null
 * @param command  the command line for messages, e.g. `nik sdk list`
 */
export function parseNikJson<T>(stdout: string, stderr: string, runError: Error | null, command: string): T {
  const out = stdout.trim();
  const err = stderr.trim();
  if (out.length === 0) {
    if (runError) {
      throw new NikCommandError(err || runError.message, undefined);
    }
    throw new NikCommandError(`'${command}' printed no JSON${err ? `: ${err}` : '.'}`, undefined);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch (parseErr) {
    throw new NikCommandError(`Failed to parse JSON from '${command}': ${err || errorMessage(parseErr)}`, undefined);
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new NikCommandError(`'${command}' printed JSON that is not an object.`, undefined);
  }

  const failure = parsed as { success?: unknown; error?: unknown; exitCode?: unknown };
  if (failure.success === false) {
    const exitCode = typeof failure.exitCode === 'number' ? failure.exitCode : undefined;
    const message =
      typeof failure.error === 'string' && failure.error.length > 0
        ? failure.error
        : `'${command}' failed${exitCode !== undefined ? ` (exit code ${exitCode})` : ''}.`;
    throw new NikCommandError(message, exitCode);
  }

  return parsed as T;
}
