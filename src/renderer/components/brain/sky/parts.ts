import type { BrainPageRow } from '../../../../shared/brain';

type Repository = NonNullable<BrainPageRow['repository']>;

/** A repository of the project, as far as its column depends on it. */
export type PartInput = Pick<Repository, 'role' | 'relations'> & {
  path: string;
};

/**
 * Which column each part stands in, by path: what we look things up in right, a part another one gets data from or
 * depends on in the middle, the rest left. Only relations between the given parts count. Higher in a column with
 * more `lines` (by path); without them, and on a tie, in the order given.
 */
export function partColumns(
  parts: PartInput[],
  lines?: ReadonlyMap<string, number>,
): { left: string[]; middle: string[]; right: string[] } {
  const needed = new Set(
    parts.flatMap((part) =>
      part.relations
        .filter(
          (r) =>
            r.to !== part.path &&
            (r.kind === 'callsRepository' || r.kind === 'dependsOnRepository'),
        )
        .map((r) => r.to),
    ),
  );
  const columns = {
    left: [] as string[],
    middle: [] as string[],
    right: [] as string[],
  };
  for (const { path, role } of parts) {
    if (role === 'reference' || role === 'sample') columns.right.push(path);
    else if (needed.has(path)) columns.middle.push(path);
    else columns.left.push(path);
  }
  const of = (path: string) => lines?.get(path) ?? 0;
  for (const column of Object.values(columns))
    column.sort((a, b) => of(b) - of(a));
  return columns;
}
