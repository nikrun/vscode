/**
 * Pure data model and aggregation for `nik test --coverage`, kept free of the `vscode` API.
 *
 * Line and column numbers from `nik` are 1-based; the normalized span helpers convert them to
 * 0-based coordinates for VS Code's `Position` and `Range`.
 */
import { testIdKey } from './testPlan';

export interface CoverageCountPair {
  readonly covered: number;
  readonly total: number;
}

export interface CoverageBranchData {
  readonly line: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly label?: string;
  readonly count: number;
}

export interface CoverageStatementData {
  readonly line: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly count: number;
  readonly branches?: readonly CoverageBranchData[];
}

export interface CoverageDeclarationData {
  readonly name: string;
  readonly line: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly count: number;
}

export interface CoveragePerTestFileData {
  readonly testId: string;
  /** `[statementIndex, count]` pairs for statements executed by `testId`. */
  readonly statements?: ReadonlyArray<readonly [number, number]>;
  /** `[declarationIndex, count]` pairs for declarations executed by `testId`. */
  readonly declarations?: ReadonlyArray<readonly [number, number]>;
  /** `[statementIndex, branchIndex, count]` triples for branches executed by `testId`. */
  readonly branches?: ReadonlyArray<readonly [number, number, number]>;
}

export interface CoverageFileDetails {
  readonly statements: readonly CoverageStatementData[];
  readonly declarations?: readonly CoverageDeclarationData[];
}

export interface CoverageFileReport {
  readonly file: string;
  readonly unit: string;
  readonly statements: CoverageCountPair;
  readonly branches?: CoverageCountPair;
  readonly declarations?: CoverageCountPair;
  readonly details?: CoverageFileDetails;
  readonly perTest?: readonly CoveragePerTestFileData[];
}

export interface CoverageReport {
  readonly statements: CoverageCountPair;
  readonly branches?: CoverageCountPair;
  readonly declarations?: CoverageCountPair;
  readonly lcovPath?: string;
  readonly files: readonly CoverageFileReport[];
}

/** 0-based coordinates for `vscode.Position` or `vscode.Range`. */
export interface ZeroBasedSpan {
  readonly startLine: number;
  readonly startCharacter: number;
  readonly endLine: number;
  readonly endCharacter: number;
  readonly isRange: boolean;
}

export interface NormalizedBranchDetail {
  readonly count: number;
  readonly label?: string;
  readonly span?: ZeroBasedSpan;
}

export interface NormalizedStatementDetail {
  readonly count: number;
  readonly span: ZeroBasedSpan;
  readonly branches: readonly NormalizedBranchDetail[];
}

export interface NormalizedDeclarationDetail {
  readonly name: string;
  readonly count: number;
  readonly span: ZeroBasedSpan;
}

export interface NormalizedFileCoverageDetails {
  readonly statements: readonly NormalizedStatementDetail[];
  readonly declarations: readonly NormalizedDeclarationDetail[];
}

export function toZeroBasedSpan(
  line: number,
  column?: number,
  endLine?: number,
  endColumn?: number
): ZeroBasedSpan {
  const startLine = Math.max(0, line - 1);
  const startCharacter = Math.max(0, (column ?? 1) - 1);
  if (endLine !== undefined && endLine > 0) {
    const normEndLine = Math.max(startLine, endLine - 1);
    const rawEndChar = Math.max(0, (endColumn ?? 1) - 1);
    const normEndChar = normEndLine === startLine ? Math.max(startCharacter, rawEndChar) : rawEndChar;
    return {
      startLine,
      startCharacter,
      endLine: normEndLine,
      endCharacter: normEndChar,
      isRange: normEndLine > startLine || normEndChar > startCharacter
    };
  }
  return {
    startLine,
    startCharacter,
    endLine: startLine,
    endCharacter: startCharacter,
    isRange: false
  };
}

function normalizeBranch(branch: CoverageBranchData, countOverride?: number): NormalizedBranchDetail {
  const count = countOverride ?? branch.count;
  const span = branch.line > 0 ? toZeroBasedSpan(branch.line, branch.column, branch.endLine, branch.endColumn) : undefined;
  return {
    count,
    ...(branch.label ? { label: branch.label } : {}),
    ...(span ? { span } : {})
  };
}

/** Builds normalized 0-based statement, branch and declaration details for a file. */
export function coverageDetailsForFile(file: CoverageFileReport): NormalizedFileCoverageDetails {
  const rawStatements = file.details?.statements ?? [];
  const rawDeclarations = file.details?.declarations ?? [];
  return {
    statements: rawStatements.map((stmt) => ({
      count: stmt.count,
      span: toZeroBasedSpan(stmt.line, stmt.column, stmt.endLine, stmt.endColumn),
      branches: (stmt.branches ?? []).map((b) => normalizeBranch(b))
    })),
    declarations: rawDeclarations.map((decl) => ({
      name: decl.name,
      count: decl.count,
      span: toZeroBasedSpan(decl.line, decl.column, decl.endLine, decl.endColumn)
    }))
  };
}

/**
 * Builds normalized 0-based statement, branch and declaration details attributed to a single test
 * (`loadDetailedCoverageForTest`). Only statements and declarations executed (`count > 0`) by that
 * test are returned.
 */
export function coverageDetailsForTest(file: CoverageFileReport, testId: string): NormalizedFileCoverageDetails {
  const key = testIdKey(testId);
  const entry = (file.perTest ?? []).find((item) => testIdKey(item.testId) === key);
  if (!entry) {
    return { statements: [], declarations: [] };
  }
  const rawStatements = file.details?.statements ?? [];
  const rawDeclarations = file.details?.declarations ?? [];

  const branchCounts = new Map<string, number>();
  for (const [stmtIdx, branchIdx, count] of entry.branches ?? []) {
    branchCounts.set(`${stmtIdx}:${branchIdx}`, count);
  }

  const statements: NormalizedStatementDetail[] = [];
  for (const [stmtIdx, count] of entry.statements ?? []) {
    if (count <= 0 || stmtIdx < 0 || stmtIdx >= rawStatements.length) {
      continue;
    }
    const stmt = rawStatements[stmtIdx];
    const branches = (stmt.branches ?? []).map((branch, branchIdx) =>
      normalizeBranch(branch, branchCounts.get(`${stmtIdx}:${branchIdx}`) ?? 0)
    );
    statements.push({
      count,
      span: toZeroBasedSpan(stmt.line, stmt.column, stmt.endLine, stmt.endColumn),
      branches
    });
  }

  const declarations: NormalizedDeclarationDetail[] = [];
  for (const [declIdx, count] of entry.declarations ?? []) {
    if (count <= 0 || declIdx < 0 || declIdx >= rawDeclarations.length) {
      continue;
    }
    const decl = rawDeclarations[declIdx];
    declarations.push({
      name: decl.name,
      count,
      span: toZeroBasedSpan(decl.line, decl.column, decl.endLine, decl.endColumn)
    });
  }

  return { statements, declarations };
}

/** Lower-cased test ids that recorded at least one hit in `file`. */
export function includedTestKeysForFile(file: CoverageFileReport): string[] {
  const seen = new Set<string>();
  for (const entry of file.perTest ?? []) {
    const hasHit =
      (entry.statements ?? []).some(([, c]) => c > 0) ||
      (entry.declarations ?? []).some(([, c]) => c > 0);
    if (hasHit) {
      seen.add(testIdKey(entry.testId));
    }
  }
  return Array.from(seen);
}

function addPairs(
  target: Map<number, number>,
  pairs: ReadonlyArray<readonly [number, number]> | undefined
): void {
  for (const [idx, count] of pairs ?? []) {
    target.set(idx, (target.get(idx) ?? 0) + count);
  }
}

function mergeTwoFiles(a: CoverageFileReport, b: CoverageFileReport): CoverageFileReport {
  if (!a.details || !b.details || a.details.statements.length !== b.details.statements.length) {
    return b;
  }
  const statements: CoverageStatementData[] = a.details.statements.map((stmt, i) => {
    const other = b.details!.statements[i];
    const branches = stmt.branches?.map((br, bi) => ({
      ...br,
      count: br.count + (other.branches?.[bi]?.count ?? 0)
    }));
    return {
      ...stmt,
      count: stmt.count + other.count,
      ...(branches ? { branches } : {})
    };
  });

  const aDecls = a.details.declarations ?? [];
  const bDecls = b.details.declarations ?? [];
  const declarations: readonly CoverageDeclarationData[] | undefined =
    aDecls.length > 0 && aDecls.length === bDecls.length
      ? aDecls.map((decl, i) => ({ ...decl, count: decl.count + bDecls[i].count }))
      : a.details.declarations;

  const perTestMap = new Map<
    string,
    {
      testId: string;
      statements: Map<number, number>;
      declarations: Map<number, number>;
      branches: Map<string, [number, number, number]>;
    }
  >();
  for (const list of [a.perTest ?? [], b.perTest ?? []]) {
    for (const entry of list) {
      const key = testIdKey(entry.testId);
      let acc = perTestMap.get(key);
      if (!acc) {
        acc = {
          testId: entry.testId,
          statements: new Map(),
          declarations: new Map(),
          branches: new Map()
        };
        perTestMap.set(key, acc);
      }
      addPairs(acc.statements, entry.statements);
      addPairs(acc.declarations, entry.declarations);
      for (const [si, bi, count] of entry.branches ?? []) {
        const bk = `${si}:${bi}`;
        const prev = acc.branches.get(bk);
        acc.branches.set(bk, [si, bi, (prev ? prev[2] : 0) + count]);
      }
    }
  }

  const perTest: CoveragePerTestFileData[] = Array.from(perTestMap.values()).map((acc) => ({
    testId: acc.testId,
    ...(acc.statements.size > 0 ? { statements: Array.from(acc.statements.entries()) } : {}),
    ...(acc.declarations.size > 0 ? { declarations: Array.from(acc.declarations.entries()) } : {}),
    ...(acc.branches.size > 0 ? { branches: Array.from(acc.branches.values()) } : {})
  }));

  const stmtCovered = statements.filter((s) => s.count > 0).length;
  let branchTotal = 0;
  let branchCovered = 0;
  for (const s of statements) {
    for (const br of s.branches ?? []) {
      branchTotal++;
      if (br.count > 0) {
        branchCovered++;
      }
    }
  }
  const declList = declarations ?? [];
  const declCovered = declList.filter((d) => d.count > 0).length;

  return {
    file: a.file,
    unit: a.unit,
    statements: { covered: stmtCovered, total: statements.length },
    ...(branchTotal > 0 ? { branches: { covered: branchCovered, total: branchTotal } } : {}),
    ...(declList.length > 0 ? { declarations: { covered: declCovered, total: declList.length } } : {}),
    details: {
      statements,
      ...(declarations ? { declarations } : {})
    },
    ...(perTest.length > 0 ? { perTest } : {})
  };
}

/** Merges the coverage reports of chunked `nik test --coverage` runs into one report. */
export function mergeCoverageReports(reports: readonly CoverageReport[]): CoverageReport | undefined {
  if (reports.length === 0) {
    return undefined;
  }
  if (reports.length === 1) {
    return reports[0];
  }
  const byFile = new Map<string, CoverageFileReport>();
  for (const report of reports) {
    for (const file of report.files) {
      const key = file.file.toLowerCase();
      const existing = byFile.get(key);
      byFile.set(key, existing ? mergeTwoFiles(existing, file) : file);
    }
  }
  const files = Array.from(byFile.values());
  let stmtCovered = 0;
  let stmtTotal = 0;
  let branchCovered = 0;
  let branchTotal = 0;
  let hasBranches = false;
  let declCovered = 0;
  let declTotal = 0;
  let hasDecls = false;

  for (const file of files) {
    stmtCovered += file.statements.covered;
    stmtTotal += file.statements.total;
    if (file.branches) {
      hasBranches = true;
      branchCovered += file.branches.covered;
      branchTotal += file.branches.total;
    }
    if (file.declarations) {
      hasDecls = true;
      declCovered += file.declarations.covered;
      declTotal += file.declarations.total;
    }
  }

  const lcovPath = reports[reports.length - 1].lcovPath;
  return {
    statements: { covered: stmtCovered, total: stmtTotal },
    ...(hasBranches ? { branches: { covered: branchCovered, total: branchTotal } } : {}),
    ...(hasDecls ? { declarations: { covered: declCovered, total: declTotal } } : {}),
    ...(lcovPath ? { lcovPath } : {}),
    files
  };
}
