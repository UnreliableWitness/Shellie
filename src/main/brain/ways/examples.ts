/**
 * The good example a way points to (`WayPageRow.example`): a file of the project's repositories, by its path in its
 * repository. An agent is told of it only where that file is there.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { WayPageRow } from '../../../shared/ways';
import type { GivenWay } from './offer';

/** The first of these checkouts that has the file, as its full path; null when none has. */
export async function exampleIn(
  dirs: readonly string[],
  example: string,
): Promise<string | null> {
  for (const dir of dirs) {
    const file = path.join(dir, ...example.split('/'));
    const found = await fs.stat(file).catch(() => null);
    if (found?.isFile()) return file;
  }
  return null;
}

/** The ways given in full with the full path of their example, for those that have one in these checkouts. */
export const withExamples = (
  given: readonly GivenWay[],
  ways: readonly Pick<WayPageRow, 'page' | 'example'>[],
  dirs: readonly string[],
): Promise<GivenWay[]> =>
  Promise.all(
    given.map(async (w) => {
      const said = w.full && ways.find((x) => x.page === w.page)?.example;
      const example = said ? await exampleIn(dirs, said) : null;
      return example && !example.includes('`') ? { ...w, example } : w;
    }),
  );
