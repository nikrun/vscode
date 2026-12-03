/**
 * Whether a file is a test unit for `nik test`: the name ends in `_test.pas`, `_test.pp`,
 * `.test.pas` or `.test.pp`, in any letter case (`Pascaline.Term.Test.pas` counts).
 * Mirrors `IsTestUnitFileName` in the `nik` CLI.
 */
export function isTestUnitFileName(filePath: string): boolean {
  const name = filePath.replace(/^.*[\\/]/, '').toLowerCase();
  for (const suffix of ['_test.pas', '_test.pp', '.test.pas', '.test.pp']) {
    if (name.length > suffix.length && name.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}
