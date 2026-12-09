export const InactiveRegionsNotification = 'nikrun/inactiveRegions';

export const InactiveRegionsSettings: readonly string[] = [
  'nikrun.inactiveRegions.enabled',
  'nikrun.inactiveRegions.opacity'
];

export const DefaultInactiveRegionsOpacity = 0.5;
export const MinInactiveRegionsOpacity = 0.1;
export const MaxInactiveRegionsOpacity = 1.0;

export interface LspPosition {
  readonly line: number;
  readonly character: number;
}

export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

export interface InactiveRegionsParams {
  readonly uri: string;
  readonly ranges: readonly LspRange[];
}

export function normalizeInactiveOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DefaultInactiveRegionsOpacity;
  }
  if (value < MinInactiveRegionsOpacity) {
    return MinInactiveRegionsOpacity;
  }
  if (value > MaxInactiveRegionsOpacity) {
    return MaxInactiveRegionsOpacity;
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLspPosition(raw: unknown): LspPosition | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const line = raw.line;
  const character = raw.character;
  if (
    typeof line !== 'number' ||
    typeof character !== 'number' ||
    !Number.isInteger(line) ||
    !Number.isInteger(character) ||
    line < 0 ||
    character < 0
  ) {
    return undefined;
  }
  return { line, character };
}

function parseLspRange(raw: unknown): LspRange | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const start = parseLspPosition(raw.start);
  const end = parseLspPosition(raw.end);
  if (!start || !end) {
    return undefined;
  }
  if (start.line > end.line || (start.line === end.line && start.character > end.character)) {
    return undefined;
  }
  return { start, end };
}

export function parseInactiveRegionsParams(raw: unknown): InactiveRegionsParams | undefined {
  if (!isRecord(raw) || typeof raw.uri !== 'string' || raw.uri.length === 0 || !Array.isArray(raw.ranges)) {
    return undefined;
  }
  const ranges: LspRange[] = [];
  for (const item of raw.ranges) {
    const parsed = parseLspRange(item);
    if (parsed) {
      ranges.push(parsed);
    }
  }
  return { uri: raw.uri, ranges };
}

export class InactiveRegionsStore {
  private readonly entries = new Map<string, readonly LspRange[]>();

  constructor(private readonly normalizeKey: (uri: string) => string = (uri) => uri) {}

  public set(uri: string, ranges: readonly LspRange[]): string {
    const key = this.normalizeKey(uri);
    if (ranges.length === 0) {
      this.entries.delete(key);
    } else {
      this.entries.set(key, [...ranges]);
    }
    return key;
  }

  public get(uri: string): readonly LspRange[] {
    return this.entries.get(this.normalizeKey(uri)) ?? [];
  }

  public delete(uri: string): boolean {
    return this.entries.delete(this.normalizeKey(uri));
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}
