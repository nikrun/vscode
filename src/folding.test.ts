import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';

/*
 * `nik lsp` offers no folding ranges, so VS Code folds Pascal with the folding markers of
 * language-configuration.json on top of its indentation folding. VS Code applies the start and
 * the end regex per line and pairs them like brackets, bottom-up: a start takes the nearest
 * unpaired end below it. One unpaired end therefore shifts every region around it, which is why
 * the markers must stay balanced on typical Free Pascal code.
 *
 * Known limits of per-line markers (VS Code ignores the regex flags, hence the [Bb]-style classes):
 * - Comments that open and close on the same line are skipped, and a line that closes a
 *   comment opened above (`end;}`) is no marker; other lines inside multi-line comments
 *   count like code.
 * - A type header or a `case` expression continued on the next line is recognised only when
 *   the line ends inside the heritage list (`= class(TBase,`) or after an operator or comma.
 * - `end else begin` opens and closes at once; it is neither a start nor an end, so both
 *   branches fold together from the `if ... then begin` line.
 * - A variant part `case ... of` in a record has no own `end`; it is recognised by a tag
 *   (`case Kind: TKind of`), by an ordinal standard type or by a `T`-prefixed type name.
 * - `end.` and the unit sections (`interface`, `implementation`, `initialization`) are no
 *   markers: they have no counterpart and would pair with any stray start. The main
 *   `begin` of a program is left to indentation folding for the same reason.
 * - Conditional compilation that duplicates a block header (`{$IFDEF}` around two
 *   `... then begin` lines) is unbalanced.
 */

interface Markers {
  start: RegExp;
  end: RegExp;
}

function loadMarkers(): Markers {
  const file = path.join(__dirname, '..', 'language-configuration.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  // VS Code builds `new RegExp(source)` without flags (indentRangeProvider), so neither do we.
  return { start: new RegExp(config.folding.markers.start), end: new RegExp(config.folding.markers.end) };
}

type Kind = 'start' | 'end' | undefined;

/** Classifies a line the way VS Code does: one combined regex, the start alternative wins. */
function classify(markers: Markers, line: string): Kind {
  const match = new RegExp(`(${markers.start.source})|(?:${markers.end.source})`).exec(line);
  if (!match) {
    return undefined;
  }
  return match[1] !== undefined ? 'start' : 'end';
}

interface Folding {
  regions: string[];
  unpairedStarts: string[];
  unpairedEnds: string[];
}

/** Pairs the marker lines bottom-up like VS Code; lines are reported 1-based with their text. */
function fold(markers: Markers, source: string): Folding {
  const lines = source.split('\n');
  const label = (index: number) => `${index + 1}: ${lines[index].trim()}`;
  const openEnds: number[] = [];
  const regions: string[] = [];
  const unpairedStarts: string[] = [];
  for (let index = lines.length - 1; index >= 0; index--) {
    const kind = classify(markers, lines[index]);
    if (kind === 'end') {
      openEnds.push(index);
    } else if (kind === 'start') {
      const end = openEnds.pop();
      if (end === undefined) {
        unpairedStarts.unshift(label(index));
      } else {
        regions.unshift(`${label(index)} .. ${label(end)}`);
      }
    }
  }
  return { regions, unpairedStarts, unpairedEnds: openEnds.reverse().map(label) };
}

const sampleUnit = `unit Sample;

{$mode objfpc}{$H+}

interface

uses
  SysUtils;

type
  TShape = (skCircle, skRect);

  TBase = class;
  TBaseClass = class of TBase;
  EFailure = class(Exception);
  EOther = class(Exception) end;
  TMethod = procedure of object;

  TPoint = record
    X, Y: Integer;
  end;

  TPacked = packed record
    A: Byte;
  end;

  TTagged = record
    case Kind: TShape of
      skCircle: (Radius: Double);
      skRect: (Width, Height: Double);
  end;

  TUntagged = record
    case Integer of
      0: (I: Integer);
      1: (S: Single);
  end;

  TByShape = record
    case TShape of
      skCircle: (R: Double);
  end;

  IGreeter = interface(IInterface)
    ['{8A6C5E31-1111-2222-3333-444455556666}']
    function Greet: string;
  end;

  TBase = class(TInterfacedObject, IGreeter)
  private
    FName: string;
  public
    function Greet: string;
  end;

  generic TBox<T> = class(TObject)
    Value: T;
  end;

  TBaseHelper = class helper for TBase
    procedure Hello;
  end;

implementation

{$REGION 'Greeting'}
function TBase.Greet: string;
var
  I: Integer;
  Pair: record
    A, B: Integer;
  end;
begin
  Result := '';
  for I := 0 to 3 do
  begin
    case I of
      0: Result := 'zero';
      1:
        begin
          Result := 'one';
        end;
    else
      Result := 'many';
    end;
  end;
  if Result = 'x' then begin
    Exit;
  end else begin
    Result := 'y';
  end;
  try
    repeat
      Inc(I);
    until I > 10;
  except
    on E: Exception do
    begin
      raise;
    end;
  end;
end;
{$ENDREGION}

procedure TBaseHelper.Hello;
begin
  if FName = '' then begin Exit; end;
  // TODO: first try
  Writeln('begin'); { case X of }
end;

procedure Fast; assembler;
asm
  mov eax, 1
end;

initialization
  Writeln('ready');
end.
`;

describe('folding markers', () => {
  it('pair up without leftovers on a typical unit', () => {
    const result = fold(loadMarkers(), sampleUnit);
    assert.deepEqual(result.unpairedEnds, []);
    assert.deepEqual(result.unpairedStarts, []);
  });

  it('fold type declarations, blocks and regions where they belong', () => {
    assert.deepEqual(fold(loadMarkers(), sampleUnit).regions, [
      '19: TPoint = record .. 21: end;',
      '23: TPacked = packed record .. 25: end;',
      '27: TTagged = record .. 31: end;',
      '33: TUntagged = record .. 37: end;',
      '39: TByShape = record .. 42: end;',
      '44: IGreeter = interface(IInterface) .. 47: end;',
      '49: TBase = class(TInterfacedObject, IGreeter) .. 54: end;',
      '56: generic TBox<T> = class(TObject) .. 58: end;',
      '60: TBaseHelper = class helper for TBase .. 62: end;',
      "66: {$REGION 'Greeting'} .. 103: {$ENDREGION}",
      '70: Pair: record .. 72: end;',
      '73: begin .. 102: end;',
      '76: begin .. 86: end;',
      '77: case I of .. 85: end;',
      '80: begin .. 82: end;',
      "87: if Result = 'x' then begin .. 91: end;",
      '92: try .. 101: end;',
      '93: repeat .. 95: until I > 10;',
      '98: begin .. 100: end;',
      '106: begin .. 110: end;',
      '113: asm .. 115: end;'
    ]);
  });

  const starts = [
    'begin',
    '  BEGIN // body',
    '  Begin Foo;',
    '  try',
    '  try { guarded }',
    '  repeat',
    '  asm',
    '  case Ord(C) of',
    '  case X of // dispatch',
    '  else case X of',
    '  for I := 0 to 9 do begin',
    "  if S = 'a' then begin",
    '  on E: Exception do begin',
    '  1: begin',
    '  else begin',
    '  with Obj do begin (* scoped *)',
    '  TFoo = class',
    '  TFoo = class(TBase)',
    '  TFoo = class(specialize TList<Integer>, IFoo)',
    '  TFoo = class sealed',
    '  TFoo = class abstract(TBase)',
    '  TFoo = packed class',
    '  TFoo = class helper(TBaseHelper) for TBar',
    '  TFoo = record helper for TPoint',
    '  TFoo = type helper for Integer',
    '  TFoo = record',
    '  TFoo = packed record',
    '  TFoo = bitpacked record',
    '  TFoo = object',
    '  TFoo = object(TBase)',
    '  IFoo = interface',
    '  IFoo = interface(IInterface)',
    "  IFoo = interface ['{00000000-0000-0000-0000-000000000000}']",
    '  IFoo = dispinterface',
    '  generic TList<T: class> = class',
    '  type TFoo = record',
    '  Point: record',
    '  Items: array[0..3] of packed record',
    '  0: (Inner: record',
    '    record',
    '  class(TBase)',
    '  TFoo = class(TBase, IFoo,',
    '  TFoo = {%H-}class',
    '  TFoo = {$ifndef fpc} packed {$endif} record // header',
    '  TFoo = class{$IFDEF X}(TBase){$ENDIF}',
    '  TFoo = objcclass(NSObject)',
    '  if {Ready and} Valid then begin',
    '  {%H-}case Style of',
    '  case Dialog(Title,',
    "{$REGION 'Name'}",
    '{$region}',
    '(*$REGION Name*)'
  ];
  for (const line of starts) {
    it(`start a region at: ${line.trim()}`, () => {
      assert.equal(classify(loadMarkers(), line), 'start');
    });
  }

  const ends = ['end;', '  END', '  end; // TFoo', '  end);', '  until Done;', '  UNTIL X', '{$ENDREGION}', '(*$ENDREGION*)'];
  for (const line of ends) {
    it(`end a region at: ${line.trim()}`, () => {
      assert.equal(classify(loadMarkers(), line), 'end');
    });
  }

  const neither = [
    '  TFoo = class;',
    '  TFooClass = class of TFoo;',
    '  EFoo = class(Exception);',
    '  EFoo = class(Exception) end;',
    '  IFoo = interface;',
    '  TProc = procedure of object;',
    '  TAlias = type Integer;',
    '  R: record A, B: Integer; end;',
    '  case Kind: TShape of',
    '  case Integer of',
    '  case byte of',
    '  case TShape of',
    '  case X of 1: Foo; end;',
    '  end else begin',
    '  end else if X then begin',
    '  begin Foo; end;',
    '  repeat Inc(I) until I > 3;',
    '  if X then begin Foo; end;',
    '  // first try',
    "  Writeln('begin');",
    '  Foo; { begin }',
    '  end.',
    'END.',
    'interface',
    'implementation',
    'initialization',
    'finalization',
    '  EndUpdate;',
    '  Ending := True;',
    '  // TFoo = class',
    '  X := Y; // end',
    '  class procedure Create;',
    '  {if Done then begin',
    '  end;}',
    '  until Done; *)',
    '  (* else begin',
    '  In this case, nothing happens.'
  ];
  for (const line of neither) {
    it(`neither start nor end a region at: ${line.trim()}`, () => {
      assert.equal(classify(loadMarkers(), line), undefined);
    });
  }

  // VS Code runs the markers on every line while typing; nested quantifiers must not backtrack.
  const longLines = [
    ' = (* x *)'.repeat(2000) + ';',
    '{x}'.repeat(3000) + 'y',
    ' = class'.repeat(2000) + ';',
    'x = packed' + ' {a} '.repeat(2000) + ';',
    'x = class(' + ' '.repeat(5000) + 'x',
    "'a'".repeat(3000) + ';',
    'end' + ' (*'.repeat(3000),
    'begin' + ' *'.repeat(5000),
    'case '.repeat(2000)
  ];
  for (const line of longLines) {
    it(`classify a long line quickly: ${line.slice(0, 12)}…`, () => {
      const markers = loadMarkers();
      const started = Date.now();
      classify(markers, line);
      assert.ok(Date.now() - started < 1000, 'classification took longer than a second');
    });
  }
});

describe('manifest language configuration', () => {
  function loadManifestConfig(): {
    comments: { lineComment: string };
    folding: { offSide: boolean };
    indentationRules: { increaseIndentPattern: string; decreaseIndentPattern: string };
  } {
    const file = path.join(__dirname, '..', 'manifest-language-configuration.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  it('uses # line comments and off-side YAML folding', () => {
    const cfg = loadManifestConfig();
    assert.equal(cfg.comments.lineComment, '#');
    assert.equal(cfg.folding.offSide, true);
  });

  it('increases indent after mapping headers and bare sequence dashes, not scalar values or comments', () => {
    const increase = new RegExp(loadManifestConfig().indentationRules.increaseIndentPattern);
    for (const line of ['program:', '  build:', '  includePaths: # search paths', '  -', '  targets: &base']) {
      assert.equal(increase.test(line), true, `expected indent increase after '${line}'`);
    }
    for (const line of [
      '# yaml-language-server: $schema=https://nikrun.dev/schemas/nik-v1.schema.json',
      '  # commentedKey:',
      '  name: mormot-miniwebapp',
      '  repository: "https://github.com/nikrun/examples"',
      '    - src',
      '  fpc: 3.3.1'
    ]) {
      assert.equal(increase.test(line), false, `expected no indent increase after '${line}'`);
    }
  });

  it('matches long manifest lines without backtracking', () => {
    const increase = new RegExp(loadManifestConfig().indentationRules.increaseIndentPattern);
    const started = Date.now();
    increase.test('  ' + 'a'.repeat(5000) + ' # ' + ':'.repeat(5000));
    assert.ok(Date.now() - started < 1000, 'manifest indentation regex took longer than a second');
  });
});
