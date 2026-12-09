import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';

/*
 * Checks the regexes of the Object Pascal TextMate grammar with the JavaScript engine. TextMate
 * uses Oniguruma; the grammar sticks to the syntax both share and writes case-insensitivity as a
 * leading `(?i)`, which becomes the `i` flag here.
 */

interface Capture {
  name?: string;
}

interface Rule {
  name?: string;
  match?: string;
  begin?: string;
  end?: string;
  include?: string;
  captures?: Record<string, Capture>;
  beginCaptures?: Record<string, Capture>;
  endCaptures?: Record<string, Capture>;
  patterns?: Rule[];
}

interface Grammar {
  patterns: Rule[];
  repository: Record<string, Rule>;
}

function loadGrammar(): Grammar {
  const file = path.join(__dirname, '..', 'syntaxes', 'objectpascal.tmLanguage.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function toRegExp(source: string, flags = ''): RegExp {
  return source.startsWith('(?i)') ? new RegExp(source.slice(4), `i${flags}`) : new RegExp(source, flags);
}

function rule(name: string): Rule {
  const found = loadGrammar().repository[name];
  assert.ok(found, `grammar has no repository rule '${name}'`);
  return found;
}

/** The rules of a rule list with the includes of the repository resolved. */
function flatten(rules: Rule[]): Rule[] {
  const repository = loadGrammar().repository;
  return rules.flatMap((entry) => {
    if (entry.include) {
      const target = repository[entry.include.slice(1)];
      return target.patterns && !target.begin ? flatten(target.patterns) : [target];
    }
    return [entry];
  });
}

/**
 * Tokenizes a single line like TextMate: at each position the earliest match wins, ties go to
 * the first rule; a begin/end rule becomes one token up to its end (or the end of the line).
 * Returns the scoped tokens as `text=scope`.
 */
function scan(rules: Rule[], text: string): string[] {
  const compiled = flatten(rules).map((entry) => ({
    // a rule that scopes only its first capture reports that capture as the token
    name: entry.name ?? entry.captures?.['1']?.name,
    group: entry.name === undefined && entry.captures?.['1'] !== undefined ? 1 : 0,
    regex: toRegExp((entry.match ?? entry.begin) as string, 'g'),
    end: entry.end === undefined ? undefined : toRegExp(entry.end, 'g')
  }));
  const tokens: string[] = [];
  let position = 0;
  for (;;) {
    let best: { found: RegExpExecArray; group: number; name?: string; end?: RegExp } | undefined;
    for (const entry of compiled) {
      entry.regex.lastIndex = position;
      const found = entry.regex.exec(text);
      if (found !== null && (best === undefined || found.index < best.found.index)) {
        best = { found, group: entry.group, name: entry.name, end: entry.end };
      }
    }
    if (best === undefined) {
      return tokens;
    }
    let stop = best.found.index + best.found[0].length;
    if (best.end !== undefined) {
      best.end.lastIndex = stop;
      const closing = best.end.exec(text);
      stop = closing === null ? text.length : closing.index + closing[0].length;
    }
    const tokenText = best.group === 1 ? best.found[1] : text.slice(best.found.index, stop);
    tokens.push(`${tokenText}=${best.name}`);
    position = Math.max(stop, position + 1);
  }
}

describe('grammar: routine declarations', () => {
  const declaration = () => toRegExp(rule('routine-declaration').match ?? '');

  const named: [string, string, string][] = [
    ['procedure Run;', '', 'Run'],
    ['function TFoo.Get: Integer;', 'TFoo.', 'Get'],
    ['procedure TOuter.TInner.Method;', 'TOuter.TInner.', 'Method'],
    ['function TFoo<T>.Get: T;', 'TFoo<T>.', 'Get'],
    ['procedure TMap<TKey, TValue>.TNode.Free;', 'TMap<TKey, TValue>.TNode.', 'Free'],
    ['function TList<TPair<K, V>>.First: TPair<K, V>;', 'TList<TPair<K, V>>.', 'First'],
    ['class constructor TFoo.Create;', 'TFoo.', 'Create'],
    ['OPERATOR TVec.Add(A, B: TVec): TVec;', 'TVec.', 'Add']
  ];
  for (const [line, owner, routine] of named) {
    it(`scopes owner and name of: ${line}`, () => {
      const found = declaration().exec(line);
      assert.ok(found, 'no match');
      assert.equal(found[2], owner);
      assert.equal(found[3], routine);
    });
  }

  for (const line of ['TMethod = procedure of object;', 'TCallback = reference to function(X: Integer): Boolean;', 'operator + (A, B: TVec): TVec;']) {
    it(`colours the keyword of a routine without name: ${line}`, () => {
      const found = declaration().exec(line);
      assert.ok(!found || found[3].toLowerCase() !== 'of', 'takes `of` for the routine name');
      const keyword = scan(loadGrammar().repository.keywords.patterns ?? [], line).find((token) => /^(procedure|function|operator)=/.test(token));
      assert.ok(keyword, 'routine keyword without name stays uncoloured');
      assert.match(keyword, /=keyword\.other\.routine\.pascal$/);
    });
  }
});

describe('grammar: asm blocks', () => {
  it('is part of the top-level patterns before the keywords', () => {
    const includes = loadGrammar().patterns.map((entry) => entry.include);
    assert.ok(includes.includes('#asm-block'), 'no asm block');
    assert.ok(includes.indexOf('#asm-block') < includes.indexOf('#keywords'));
  });

  it('begins at asm and ends at the first end', () => {
    const block = rule('asm-block');
    assert.ok(toRegExp(block.begin ?? '').test('  asm'));
    assert.ok(!toRegExp(block.begin ?? '').test('  Assembler;'));
    assert.ok(toRegExp(block.end ?? '').test('  END;'));
    assert.ok(!toRegExp(block.end ?? '').test('  EndLabel:'));
  });

  it('scopes instructions, labels, numbers and comments inside the block', () => {
    const block = rule('asm-block');
    assert.deepEqual(scan(block.patterns ?? [], '  @@loop: mov eax, $FF // count'), [
      '@@loop=entity.name.label.pascal',
      'mov=keyword.other.instruction.pascal',
      '$FF=constant.numeric.hex.pascal',
      '// count=comment.line.double-slash.pascal'
    ]);
    assert.deepEqual(scan(block.patterns ?? [], '  END;'), []);
    assert.deepEqual(scan(block.patterns ?? [], '  add rax, 0FFh { mask }'), [
      'add=keyword.other.instruction.pascal',
      '0FFh=constant.numeric.hex.pascal',
      '{ mask }=comment.block.brace.pascal'
    ]);
  });
});

describe('grammar: compiler directives', () => {
  const opener = () => toRegExp(loadGrammar().repository.directives.patterns?.[0].begin ?? '');
  const names = [
    'I', 'INCLUDE', 'R', 'H', 'M', 'PUSH', 'POP', 'MACRO', 'INLINE', 'WARNINGS', 'NOTES', 'HINTS', 'OPTIMIZATION',
    'RANGECHECKS', 'OVERFLOWCHECKS', 'ASMMODE', 'CALLING', 'GOTO', 'ASSERTIONS', 'LONGSTRINGS', 'IOCHECKS',
    'OBJECTCHECKS', 'SMARTLINK', 'TYPEINFO', 'MODE', 'IFDEF', 'ENDIF', 'Q'
  ];
  for (const name of names) {
    it(`scopes the directive name ${name}`, () => {
      const found = opener().exec(`{$${name.toLowerCase()} x}`);
      assert.ok(found, 'no directive');
      assert.equal(found[2], name.toLowerCase());
    });
  }

  it('scopes the name in the (*$ form', () => {
    const second = toRegExp(loadGrammar().repository.directives.patterns?.[1].begin ?? '');
    assert.equal(second.exec('(*$INCLUDE x.inc*)')?.[2], 'INCLUDE');
  });

  it('gives the name capture the directive keyword scope', () => {
    for (const pattern of loadGrammar().repository.directives.patterns ?? []) {
      assert.equal(pattern.beginCaptures?.['2']?.name, 'keyword.preprocessor.directive.pascal');
    }
  });

  it('scopes switches but not symbols inside the directive body', () => {
    const body = rule('directive-body').patterns ?? [];
    assert.deepEqual(scan(body, ' R+,Q-'), ['R=keyword.preprocessor.directive.pascal', 'Q=keyword.preprocessor.directive.pascal']);
    assert.deepEqual(scan(body, ' ERROR'), ['ERROR=variable.other.directive.pascal']);
    assert.deepEqual(scan(body, ' X-1'), ['X=variable.other.directive.pascal', '1=constant.numeric.directive.pascal']);
    assert.deepEqual(scan(body, ' defined(DEBUG)'), ['defined=support.function.directive.pascal', 'DEBUG=variable.other.directive.pascal']);
  });
});

describe('grammar: attributes', () => {
  const opener = () => toRegExp(rule('attributes').begin ?? '');

  for (const line of ['  [Test]', '  [TestCase(\'a]\', 1)]', '  [Weak, Unsafe]', '  [Test] // smoke', '[System.Weak]']) {
    it(`treats as attribute: ${line.trim()}`, () => {
      assert.ok(opener().test(line));
    });
  }

  for (const line of ['  [fsBold, fsItalic]);', '  [A, B] then', '    [skCircle,', '  [A..B]', '  [1, 2]']) {
    it(`treats as set constructor: ${line.trim()}`, () => {
      assert.ok(!opener().test(line));
    });
  }
});

describe('grammar: top level', () => {
  it('tokenizes a declaration line with an unclosed comment', () => {
    assert.deepEqual(scan(loadGrammar().patterns, '  TMethod = procedure of object; { note'), [
      '==keyword.operator.symbolic.pascal',
      'procedure=keyword.other.routine.pascal',
      'of=keyword.control.pascal',
      'object=keyword.other.oop.pascal',
      '{ note=comment.block.brace.pascal'
    ]);
  });

  it('tokenizes an asm statement as one block', () => {
    assert.deepEqual(scan(loadGrammar().patterns, 'asm nop end;'), ['asm nop end=meta.block.asm.pascal']);
  });
});
