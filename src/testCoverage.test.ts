import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  coverageDetailsForFile,
  coverageDetailsForTest,
  CoverageFileReport,
  CoverageReport,
  includedTestKeysForFile,
  mergeCoverageReports,
  toZeroBasedSpan
} from './testCoverage';

const sampleFileA: CoverageFileReport = {
  file: 'C:/proj/src/math.pas',
  unit: 'math',
  statements: { covered: 2, total: 3 },
  branches: { covered: 1, total: 2 },
  declarations: { covered: 1, total: 2 },
  details: {
    statements: [
      {
        line: 10,
        column: 3,
        endLine: 10,
        endColumn: 18,
        count: 2,
        branches: [
          { line: 10, column: 12, label: 'then', count: 2 },
          { line: 12, column: 8, endLine: 12, endColumn: 20, label: 'else', count: 0 }
        ]
      },
      { line: 11, column: 5, count: 2 },
      { line: 20, count: 0 }
    ],
    declarations: [
      { name: 'AbsVal', line: 8, column: 3, endLine: 14, endColumn: 6, count: 2 },
      { name: 'Unused', line: 18, column: 3, count: 0 }
    ]
  },
  perTest: [
    {
      testId: 'Math.Test.TMathTests.TestPositive',
      statements: [
        [0, 2],
        [1, 2],
        [2, 0]
      ],
      declarations: [
        [0, 2],
        [1, 0]
      ],
      branches: [[0, 0, 2]]
    },
    {
      testId: 'Math.Test.TMathTests.TestEmpty',
      statements: [[2, 0]]
    }
  ]
};

describe('toZeroBasedSpan', () => {
  it('converts 1-based positions and ranges and clamps invalid coordinates', () => {
    assert.deepEqual(toZeroBasedSpan(1, 1), {
      startLine: 0,
      startCharacter: 0,
      endLine: 0,
      endCharacter: 0,
      isRange: false
    });
    assert.deepEqual(toZeroBasedSpan(0), {
      startLine: 0,
      startCharacter: 0,
      endLine: 0,
      endCharacter: 0,
      isRange: false
    });
    assert.deepEqual(toZeroBasedSpan(5, 3, 5, 10), {
      startLine: 4,
      startCharacter: 2,
      endLine: 4,
      endCharacter: 9,
      isRange: true
    });
    assert.deepEqual(toZeroBasedSpan(5, 8, 5, 3), {
      startLine: 4,
      startCharacter: 7,
      endLine: 4,
      endCharacter: 7,
      isRange: false
    });
    assert.deepEqual(toZeroBasedSpan(5, 8, 7), {
      startLine: 4,
      startCharacter: 7,
      endLine: 6,
      endCharacter: 0,
      isRange: true
    });
  });
});

describe('coverageDetailsForFile & perTest', () => {
  it('normalizes file statements, branches and declarations to 0-based coordinates', () => {
    const details = coverageDetailsForFile(sampleFileA);
    assert.equal(details.statements.length, 3);
    assert.equal(details.statements[0].count, 2);
    assert.equal(details.statements[0].span.startLine, 9);
    assert.equal(details.statements[0].branches.length, 2);
    assert.equal(details.statements[0].branches[0].label, 'then');
    assert.equal(details.statements[0].branches[1].count, 0);
    assert.equal(details.declarations.length, 2);
    assert.equal(details.declarations[0].name, 'AbsVal');

    const bare = coverageDetailsForFile({
      file: 'C:/proj/src/bare.pas',
      unit: 'bare',
      statements: { covered: 1, total: 1 },
      details: {
        statements: [{ line: 3, count: 1, branches: [{ line: 0, count: 1 }] }]
      }
    });
    assert.equal(bare.declarations.length, 0);
    assert.equal(bare.statements[0].branches[0].span, undefined);
    assert.equal(bare.statements[0].branches[0].label, undefined);

    const noDetails = coverageDetailsForFile({
      file: 'C:/proj/src/empty.pas',
      unit: 'empty',
      statements: { covered: 0, total: 0 }
    });
    assert.deepEqual(noDetails, { statements: [], declarations: [] });
  });

  it('extracts per-test details case-insensitively and skips zero or out-of-range indices', () => {
    const withOutOfBounds: CoverageFileReport = {
      ...sampleFileA,
      perTest: [
        ...(sampleFileA.perTest ?? []),
        {
          testId: 'Math.Test.TMathTests.TestBounds',
          statements: [
            [-1, 1],
            [99, 1],
            [1, 1]
          ],
          declarations: [
            [99, 1],
            [1, 1]
          ]
        }
      ]
    };

    const hit = coverageDetailsForTest(withOutOfBounds, 'math.test.tmathtests.testpositive');
    assert.equal(hit.statements.length, 2);
    assert.equal(hit.statements[0].count, 2);
    assert.equal(hit.statements[0].branches[0].count, 2);
    assert.equal(hit.statements[0].branches[1].count, 0);
    assert.equal(hit.declarations.length, 1);
    assert.equal(hit.declarations[0].name, 'AbsVal');

    const bounds = coverageDetailsForTest(withOutOfBounds, 'MATH.TEST.TMATHTESTS.TESTBOUNDS');
    assert.equal(bounds.statements.length, 1);
    assert.equal(bounds.declarations.length, 1);
    assert.equal(bounds.declarations[0].name, 'Unused');

    assert.deepEqual(coverageDetailsForTest(withOutOfBounds, 'unknown.test'), {
      statements: [],
      declarations: []
    });

    const minimalPerTest: CoverageFileReport = {
      file: 'C:/proj/src/min.pas',
      unit: 'min',
      statements: { covered: 0, total: 0 },
      perTest: [{ testId: 'U.C.M' }]
    };
    assert.deepEqual(coverageDetailsForTest(minimalPerTest, 'U.C.M'), {
      statements: [],
      declarations: []
    });
    assert.deepEqual(
      coverageDetailsForTest({ file: 'C:/proj/src/none.pas', unit: 'none', statements: { covered: 0, total: 0 } }, 'U.C.M'),
      { statements: [], declarations: [] }
    );
  });

  it('lists only tests with at least one positive statement or declaration hit', () => {
    assert.deepEqual(includedTestKeysForFile(sampleFileA), ['math.test.tmathtests.testpositive']);
    const declOnly: CoverageFileReport = {
      file: 'C:/proj/src/d.pas',
      unit: 'd',
      statements: { covered: 0, total: 0 },
      perTest: [{ testId: 'D.T.OnlyDecl', declarations: [[0, 1]] }]
    };
    assert.deepEqual(includedTestKeysForFile(declOnly), ['d.t.onlydecl']);
    assert.deepEqual(
      includedTestKeysForFile({ file: 'C:/proj/src/n.pas', unit: 'n', statements: { covered: 0, total: 0 } }),
      []
    );
  });
});

describe('mergeCoverageReports', () => {
  it('handles empty and single-report inputs directly', () => {
    assert.equal(mergeCoverageReports([]), undefined);
    const single: CoverageReport = {
      statements: { covered: 2, total: 3 },
      files: [sampleFileA]
    };
    assert.equal(mergeCoverageReports([single]), single);
  });

  it('sums statement, branch, declaration and per-test counts across chunks', () => {
    const chunk1: CoverageReport = {
      statements: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
      declarations: { covered: 1, total: 2 },
      files: [sampleFileA]
    };
    const chunk2FileA: CoverageFileReport = {
      file: 'c:/proj/src/math.pas',
      unit: 'math',
      statements: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
      declarations: { covered: 2, total: 2 },
      details: {
        statements: [
          {
            line: 10,
            column: 3,
            endLine: 10,
            endColumn: 18,
            count: 1,
            branches: [
              { line: 10, column: 12, label: 'then', count: 0 },
              { line: 12, column: 8, endLine: 12, endColumn: 20, label: 'else', count: 1 }
            ]
          },
          { line: 11, column: 5, count: 0 },
          { line: 20, count: 4 }
        ],
        declarations: [
          { name: 'AbsVal', line: 8, column: 3, endLine: 14, endColumn: 6, count: 1 },
          { name: 'Unused', line: 18, column: 3, count: 4 }
        ]
      },
      perTest: [
        {
          testId: 'Math.Test.TMathTests.TestPositive',
          statements: [[0, 1]],
          branches: [[0, 0, 1]]
        },
        {
          testId: 'Math.Test.TMathTests.TestNegative',
          statements: [
            [0, 1],
            [2, 4]
          ],
          declarations: [[1, 4]],
          branches: [[0, 1, 1]]
        }
      ]
    };
    const chunk2Other: CoverageFileReport = {
      file: 'C:/proj/src/other.pas',
      unit: 'other',
      statements: { covered: 1, total: 1 },
      details: {
        statements: [{ line: 5, count: 1 }]
      }
    };
    const chunk2: CoverageReport = {
      statements: { covered: 3, total: 4 },
      lcovPath: 'C:/proj/.nik/lcov.info',
      files: [chunk2FileA, chunk2Other]
    };

    const merged = mergeCoverageReports([chunk1, chunk2])!;
    assert.deepEqual(merged.statements, { covered: 4, total: 4 });
    assert.deepEqual(merged.branches, { covered: 2, total: 2 });
    assert.deepEqual(merged.declarations, { covered: 2, total: 2 });
    assert.equal(merged.lcovPath, 'C:/proj/.nik/lcov.info');
    assert.equal(merged.files.length, 2);
    assert.equal(merged.files[0].details!.statements[0].count, 3);
    assert.equal(merged.files[0].details!.statements[2].count, 4);
    assert.equal(merged.files[0].details!.declarations![1].count, 4);

    const pos = coverageDetailsForTest(merged.files[0], 'Math.Test.TMathTests.TestPositive');
    assert.equal(pos.statements[0].count, 3);
    assert.equal(pos.statements[0].branches[0].count, 3);
  });

  it('falls back cleanly when file detail shapes differ or lack branches and declarations', () => {
    const r1: CoverageReport = {
      statements: { covered: 0, total: 1 },
      files: [
        {
          file: 'C:/proj/src/a.pas',
          unit: 'a',
          statements: { covered: 0, total: 1 }
        },
        {
          file: 'C:/proj/src/b.pas',
          unit: 'b',
          statements: { covered: 1, total: 1 },
          details: {
            statements: [{ line: 1, count: 1, branches: [{ line: 0, count: 0 }] }]
          },
          perTest: [{ testId: 'B.T.DeclOnly', declarations: [[0, 1]] }]
        },
        {
          file: 'C:/proj/src/c.pas',
          unit: 'c',
          statements: { covered: 1, total: 2 },
          details: {
            statements: [
              { line: 1, count: 1 },
              { line: 2, count: 0 }
            ]
          }
        }
      ]
    };
    const r2: CoverageReport = {
      statements: { covered: 1, total: 1 },
      files: [
        {
          file: 'C:/proj/src/a.pas',
          unit: 'a',
          statements: { covered: 1, total: 1 }
        },
        {
          file: 'C:/proj/src/b.pas',
          unit: 'b',
          statements: { covered: 1, total: 1 },
          details: {
            statements: [{ line: 1, count: 2 }]
          }
        },
        {
          file: 'C:/proj/src/c.pas',
          unit: 'c',
          statements: { covered: 1, total: 1 },
          details: {
            statements: [{ line: 1, count: 1 }]
          }
        }
      ]
    };
    const merged = mergeCoverageReports([r1, r2])!;
    assert.deepEqual(merged.statements, { covered: 3, total: 3 });
    assert.deepEqual(merged.branches, { covered: 0, total: 1 });
    assert.equal(merged.declarations, undefined);
    assert.equal(merged.lcovPath, undefined);

    const plain1: CoverageReport = {
      statements: { covered: 0, total: 1 },
      files: [{ file: 'C:/proj/src/p.pas', unit: 'p', statements: { covered: 0, total: 1 }, details: { statements: [{ line: 1, count: 0 }] } }]
    };
    const plain2: CoverageReport = {
      statements: { covered: 1, total: 1 },
      files: [{ file: 'C:/proj/src/p.pas', unit: 'p', statements: { covered: 1, total: 1 }, details: { statements: [{ line: 1, count: 1 }] } }]
    };
    const mergedPlain = mergeCoverageReports([plain1, plain2])!;
    assert.deepEqual(mergedPlain.statements, { covered: 1, total: 1 });
    assert.equal(mergedPlain.branches, undefined);
    assert.equal(mergedPlain.files[0].perTest, undefined);
  });
});
