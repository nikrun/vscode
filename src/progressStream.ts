export interface ProgressStreamStepEvent {
  readonly event: 'step';
  readonly phase: string;
  readonly message: string;
}

export interface ProgressStreamProgressEvent {
  readonly event: 'progress';
  readonly phase: string;
  readonly title: string;
  readonly bytesRead: number;
  readonly totalBytes: number;
  readonly percent: number | null;
}

export interface ProgressStreamLogEvent {
  readonly event: 'log';
  readonly level: 'info' | 'warn';
  readonly message: string;
}

export interface ProgressStreamDoneEvent {
  readonly event: 'done';
  readonly success: true;
  readonly [key: string]: unknown;
}

export interface ProgressStreamErrorEvent {
  readonly event: 'error';
  readonly success: false;
  readonly exitCode: number;
  readonly error: string;
}

export type ProgressStreamEvent =
  | ProgressStreamStepEvent
  | ProgressStreamProgressEvent
  | ProgressStreamLogEvent
  | ProgressStreamDoneEvent
  | ProgressStreamErrorEvent;

export interface ProgressUpdate {
  readonly message?: string;
  readonly increment?: number;
}

export type ProgressCommandKind = 'sdk-install' | 'sdk-update' | 'pkg-fetch' | 'pkg-update';

export type ProgressStreamOutcome =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'ok'; readonly done?: ProgressStreamDoneEvent }
  | { readonly kind: 'error'; readonly message: string; readonly exitCode?: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Formats a byte count using the same units and rounding rules as `nik`. */
export function formatByteSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const roundsToNextUnit = 1023.95;
  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }
  const kb = safe / 1024;
  if (kb < roundsToNextUnit) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < roundsToNextUnit) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** Splits an NDJSON chunk buffer into complete lines (stripping `\r`) and the trailing incomplete line. */
export function splitNdjsonBuffer(buffer: string): { readonly lines: string[]; readonly rest: string } {
  const lines: string[] = [];
  let start = 0;
  let idx = buffer.indexOf('\n');
  while (idx >= 0) {
    const raw = buffer.slice(start, idx);
    lines.push(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
    start = idx + 1;
    idx = buffer.indexOf('\n', start);
  }
  return { lines, rest: buffer.slice(start) };
}

/** Parses one NDJSON line emitted by `nik ... --json-stream`; returns undefined for blanks or invalid events. */
export function parseProgressStreamLine(line: string): ProgressStreamEvent | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!isRecord(raw) || typeof raw.event !== 'string') {
    return undefined;
  }

  switch (raw.event) {
    case 'step': {
      if (typeof raw.phase !== 'string' || typeof raw.message !== 'string') {
        return undefined;
      }
      return { event: 'step', phase: raw.phase, message: raw.message };
    }
    case 'progress': {
      if (
        typeof raw.phase !== 'string' ||
        typeof raw.title !== 'string' ||
        typeof raw.bytesRead !== 'number' ||
        !Number.isFinite(raw.bytesRead) ||
        typeof raw.totalBytes !== 'number' ||
        !Number.isFinite(raw.totalBytes)
      ) {
        return undefined;
      }
      let percent: number | null;
      if (raw.percent === null) {
        percent = null;
      } else if (typeof raw.percent === 'number' && Number.isFinite(raw.percent)) {
        percent = raw.percent;
      } else {
        return undefined;
      }
      return {
        event: 'progress',
        phase: raw.phase,
        title: raw.title,
        bytesRead: raw.bytesRead,
        totalBytes: raw.totalBytes,
        percent
      };
    }
    case 'log': {
      if ((raw.level !== 'info' && raw.level !== 'warn') || typeof raw.message !== 'string') {
        return undefined;
      }
      return { event: 'log', level: raw.level, message: raw.message };
    }
    case 'done': {
      if (raw.success !== true) {
        return undefined;
      }
      return { ...raw, event: 'done', success: true };
    }
    case 'error': {
      if (
        raw.success !== false ||
        typeof raw.exitCode !== 'number' ||
        !Number.isFinite(raw.exitCode) ||
        typeof raw.error !== 'string'
      ) {
        return undefined;
      }
      return { event: 'error', success: false, exitCode: raw.exitCode, error: raw.error };
    }
    default:
      return undefined;
  }
}

/** Tracks NDJSON events and translates them into monotonic incremental VS Code progress reports. */
export class ProgressStreamTracker {
  private reportedPercent = 0;
  public doneEvent: ProgressStreamDoneEvent | undefined;
  public errorEvent: ProgressStreamErrorEvent | undefined;
  public readonly logs: Array<{ readonly level: 'info' | 'warn'; readonly message: string }> = [];

  public handleEvent(event: ProgressStreamEvent): ProgressUpdate | undefined {
    switch (event.event) {
      case 'step':
        return { message: event.message };
      case 'progress': {
        const message =
          event.totalBytes > 0 && event.percent !== null
            ? `${event.title} (${formatByteSize(event.bytesRead)} / ${formatByteSize(event.totalBytes)} — ${event.percent}%)`
            : `${event.title} (${formatByteSize(event.bytesRead)})`;
        if (event.percent !== null) {
          const clamped = Math.max(0, Math.min(100, event.percent));
          if (clamped > this.reportedPercent) {
            const increment = clamped - this.reportedPercent;
            this.reportedPercent = clamped;
            return { message, increment };
          }
        }
        return { message };
      }
      case 'log':
        this.logs.push({ level: event.level, message: event.message });
        return undefined;
      case 'done': {
        this.doneEvent = event;
        if (this.reportedPercent > 0 && this.reportedPercent < 100) {
          const increment = 100 - this.reportedPercent;
          this.reportedPercent = 100;
          return { increment };
        }
        return undefined;
      }
      case 'error':
        this.errorEvent = event;
        return undefined;
    }
  }
}

/** Determines the final operation outcome from captured stream events and child process exit state. */
export function resolveStreamOutcome(
  tracker: ProgressStreamTracker,
  exitCode: number | null,
  stderr: string,
  runError: Error | null,
  cancelled: boolean,
  commandLabel: string
): ProgressStreamOutcome {
  if (cancelled) {
    return { kind: 'cancelled' };
  }
  if (tracker.errorEvent) {
    return {
      kind: 'error',
      message: tracker.errorEvent.error,
      exitCode: tracker.errorEvent.exitCode
    };
  }
  if (runError) {
    return { kind: 'error', message: runError.message };
  }
  if (exitCode === 0) {
    return tracker.doneEvent ? { kind: 'ok', done: tracker.doneEvent } : { kind: 'ok' };
  }
  const detail = stderr.trim();
  const message =
    detail.length > 0 ? detail : `${commandLabel} exited with code ${exitCode ?? 'unknown'}.`;
  return exitCode !== null
    ? { kind: 'error', message, exitCode }
    : { kind: 'error', message };
}

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** Formats a concise completion notification message from the final `done` event payload. */
export function summarizeDoneMessage(
  commandKind: ProgressCommandKind,
  done?: ProgressStreamDoneEvent
): string {
  switch (commandKind) {
    case 'sdk-install': {
      const compilers = Array.isArray(done?.compilers) ? done.compilers : [];
      const ids = compilers
        .filter((item): item is { id: string } => isRecord(item) && typeof item.id === 'string')
        .map((item) => item.id);
      const extras =
        arrayLength(done?.targetUnits) +
        arrayLength(done?.crossTools) +
        arrayLength(done?.sysroots);
      if (ids.length > 0 && extras > 0) {
        return `Installed Compiler: ${ids.join(', ')} (+${extras} SDK component(s)).`;
      }
      if (ids.length > 0) {
        return `Installed Compiler: ${ids.join(', ')}.`;
      }
      if (extras > 0) {
        return `Installed ${extras} SDK component(s).`;
      }
      return 'SDK installation completed.';
    }
    case 'sdk-update': {
      const updated = typeof done?.updatedCount === 'number' ? done.updatedCount : 0;
      const upToDate = typeof done?.upToDateCount === 'number' ? done.upToDateCount : 0;
      if (updated > 0) {
        return `Updated ${updated} compiler(s) (${upToDate} already up to date).`;
      }
      if (upToDate > 0) {
        return `All ${upToDate} installed compiler(s) are already up to date.`;
      }
      return 'No installed compilers matched for update.';
    }
    case 'pkg-fetch': {
      const count = arrayLength(done?.packages);
      if (count === 0) {
        return 'No dependencies declared in nik.yaml.';
      }
      return done?.lockUpdated === true
        ? `Fetched ${count} package(s) and updated nik.lock.`
        : `Verified ${count} package(s) up to date.`;
    }
    case 'pkg-update': {
      const count = arrayLength(done?.packages);
      if (count === 0) {
        return 'No dependencies declared in nik.yaml.';
      }
      return done?.lockUpdated === true
        ? `Updated nik.lock (${count} package(s) resolved).`
        : 'All locked packages already match the latest compatible versions.';
    }
  }
}
