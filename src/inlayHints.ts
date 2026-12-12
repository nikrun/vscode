export type ParameterNameHintsMode = 'none' | 'literals' | 'all';

export const InlayHintsSettings: readonly string[] = [
  'nikrun.inlayHints.parameterNames',
  'nikrun.inlayHints.parameterPassMode',
  'nikrun.inlayHints.blockEndings',
  'nikrun.inlayHints.blockEndingMinLines',
  'nikrun.inlayHints.enumValues',
  'nikrun.inlayHints.constTypes',
  'nikrun.inlayHints.manifestHints'
];

export const DefaultBlockEndingMinLines = 15;
export const MinBlockEndingMinLines = 1;

export interface InlayHintOptions {
  readonly parameterNames: ParameterNameHintsMode;
  readonly parameterPassMode: boolean;
  readonly blockEndings: boolean;
  readonly blockEndingMinLines: number;
  readonly enumValues: boolean;
  readonly constTypes: boolean;
  readonly manifestHints: boolean;
}

export const DefaultInlayHintOptions: InlayHintOptions = {
  parameterNames: 'literals',
  parameterPassMode: true,
  blockEndings: true,
  blockEndingMinLines: DefaultBlockEndingMinLines,
  enumValues: true,
  constTypes: true,
  manifestHints: true
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeParameterNamesMode(value: unknown): ParameterNameHintsMode {
  if (value === 'none' || value === 'literals' || value === 'all') {
    return value;
  }
  return DefaultInlayHintOptions.parameterNames;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeMinLines(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DefaultBlockEndingMinLines;
  }
  const rounded = Math.trunc(value);
  return rounded < MinBlockEndingMinLines ? MinBlockEndingMinLines : rounded;
}

export function normalizeInlayHintOptions(raw: unknown): InlayHintOptions {
  if (!isRecord(raw)) {
    return DefaultInlayHintOptions;
  }
  return {
    parameterNames: normalizeParameterNamesMode(raw.parameterNames),
    parameterPassMode: normalizeBoolean(raw.parameterPassMode, DefaultInlayHintOptions.parameterPassMode),
    blockEndings: normalizeBoolean(raw.blockEndings, DefaultInlayHintOptions.blockEndings),
    blockEndingMinLines: normalizeMinLines(raw.blockEndingMinLines),
    enumValues: normalizeBoolean(raw.enumValues, DefaultInlayHintOptions.enumValues),
    constTypes: normalizeBoolean(raw.constTypes, DefaultInlayHintOptions.constTypes),
    manifestHints: normalizeBoolean(raw.manifestHints, DefaultInlayHintOptions.manifestHints)
  };
}
