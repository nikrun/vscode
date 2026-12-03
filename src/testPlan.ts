/**
 * Turns a Test Explorer run request (include and exclude lists over the unit > class > method
 * tree) into the leaves that take part and the filters passed to `nik test`.
 * Kept free of the `vscode` API; `vscode.TestItem` fits `PlanNode` structurally.
 */

export interface PlanNode<T extends PlanNode<T>> {
  readonly id: string;
  readonly parent: T | undefined;
  readonly children: { readonly size: number; forEach(callback: (child: T) => unknown): void };
}

export interface TestPlan<T> {
  /** The leaves that take part, keyed by `testIdKey` of their id. */
  readonly leaves: Map<string, T>;
  /**
   * Filters for `nik test`. Empty means "run everything"; only then is `runsEverything` true.
   * A filter matches its id and everything below it (prefix at a `.` boundary).
   */
  readonly filters: string[];
  readonly runsEverything: boolean;
}

/** Test ids are compared like the CLI compares them: without regard to letter case. */
export function testIdKey(id: string): string {
  return id.toLowerCase();
}

interface Cover {
  /** The whole subtree takes part. */
  readonly full: boolean;
  /** The smallest set of ids that selects exactly the taking part of the subtree. */
  readonly filters: string[];
}

export function planTestRun<T extends PlanNode<T>>(
  roots: readonly T[],
  include: readonly T[] | undefined,
  exclude: readonly T[] | undefined
): TestPlan<T> {
  const excludedIds = new Set((exclude ?? []).map((item) => item.id));

  const isExcluded = (item: T): boolean => {
    for (let node: T | undefined = item; node; node = node.parent) {
      if (excludedIds.has(node.id)) {
        return true;
      }
    }
    return false;
  };

  const leaves = new Map<string, T>();
  const cover = (node: T): Cover => {
    if (excludedIds.has(node.id)) {
      return { full: false, filters: [] };
    }
    if (node.children.size === 0) {
      leaves.set(testIdKey(node.id), node);
      return { full: true, filters: [node.id] };
    }
    let full = true;
    const filters: string[] = [];
    node.children.forEach((child) => {
      const sub = cover(child);
      full = full && sub.full;
      filters.push(...sub.filters);
    });
    return full ? { full: true, filters: [node.id] } : { full: false, filters };
  };

  const includeAll = !include || include.length === 0;
  let requested = (includeAll ? roots : include).filter((item) => !isExcluded(item));
  const requestedIds = new Set(requested.map((item) => item.id));
  requested = requested.filter((item) => {
    for (let node = item.parent; node; node = node.parent) {
      if (requestedIds.has(node.id)) {
        return false;
      }
    }
    return true;
  });

  let full = true;
  const filters: string[] = [];
  for (const item of requested) {
    const sub = cover(item);
    full = full && sub.full;
    filters.push(...sub.filters);
  }

  const runsEverything = includeAll && full && requested.length === roots.length;
  return { leaves, filters: runsEverything ? [] : filters, runsEverything };
}
