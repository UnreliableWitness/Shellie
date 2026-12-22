import path from 'node:path';
import {
  PAGE_LINKS_FILE,
  PageLinksFileSchema,
  type PageLinksFile,
} from '../../../shared/pageLinks';
import { readJson, writeJsonAtomic } from '../../fsRetry';

const fileOf = (dir: string) => path.join(dir, PAGE_LINKS_FILE);

const EMPTY = (): PageLinksFile => PageLinksFileSchema.parse({});

/** brain/page-links.json; a missing or unreadable file reads as empty, never throws. */
export async function readPageLinks(dir: string): Promise<PageLinksFile> {
  try {
    const r = PageLinksFileSchema.safeParse(await readJson(fileOf(dir)));
    return r.success ? r.data : EMPTY();
  } catch {
    return EMPTY();
  }
}

const sorted = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Writes the record with its keys in one fixed order (the known ones first, pages sorted), so merges show no noise. */
export async function writePageLinks(
  dir: string,
  f: PageLinksFile,
): Promise<void> {
  const { reasons, removed, answered, unsure, passes, ...rest } = f;
  await writeJsonAtomic(fileOf(dir), {
    reasons: sorted(
      Object.fromEntries(
        Object.entries(reasons).map(([p, r]) => [p, sorted(r)]),
      ),
    ),
    removed: sorted(removed),
    answered,
    unsure,
    passes,
    ...rest,
  });
}
