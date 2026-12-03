/**
 * Command lines for `nik build` and `nik test`, kept free of the `vscode` API.
 *
 * `nik` reads every argument that starts with `-` as an option, so a test filter such as
 * `-Leading` would be taken for an (unknown) option. `nik` stops reading options at `--`; the
 * filters therefore always follow a `--`, after all options.
 */

export interface NikCommandOptions {
  readonly profile?: string;
  readonly clean?: boolean;
  readonly manifest?: string;
  /** Further options, such as `--json-stream`. */
  readonly flags?: readonly string[];
  /** Test id filters (only meaningful for `nik test`). */
  readonly filters?: readonly string[];
}

export function nikCommandArgs(command: 'build' | 'test', options: NikCommandOptions): string[] {
  const args: string[] = [command];
  const profile = (options.profile ?? '').trim();
  if (profile.length > 0) {
    args.push('--profile', profile);
  }
  if (options.clean) {
    args.push('--clean');
  }
  const manifest = (options.manifest ?? '').trim();
  if (manifest.length > 0) {
    args.push('--manifest', manifest);
  }
  args.push(...(options.flags ?? []));
  const filters = (options.filters ?? []).map((f) => f.trim()).filter((f) => f.length > 0);
  if (filters.length > 0) {
    args.push('--', ...filters);
  }
  return args;
}

/** The fields of a `nik` task definition (tasks.json or provided) that make up its command line. */
export interface NikTaskArgsDefinition {
  readonly command: 'build' | 'test';
  readonly profile?: string;
  readonly clean?: boolean;
  readonly manifest?: string;
  readonly filter?: readonly string[];
}

/** The command line of a `nik` task; `activeProfile` applies when the task names no profile. */
export function nikTaskArgs(definition: NikTaskArgsDefinition, activeProfile: string): string[] {
  return nikCommandArgs(definition.command, {
    profile: definition.profile ?? activeProfile,
    clean: definition.clean,
    manifest: definition.manifest,
    filters: definition.command === 'test' ? definition.filter : undefined
  });
}
