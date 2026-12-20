/**
 * The suggestions waiting in `brain/project-relations.json`: read for the Project view, thinned as a person uses or
 * dismisses a card's, removed with the last one, and merged on sync (the newer file wins whole).
 */
import fs from 'node:fs/promises';
import {
  RELATIONS_FILE,
  RelationsFileSchema,
  suggestsSomething,
  type RelationsFile,
} from '../../../shared/projectRelations';
import type { GitClient } from '../../services/GitClient';
import { RELATIONS_DISMISSED_MESSAGE } from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { commitPaths, putBytes } from '../ontology/hooks';
import { absPath } from '../paths';

type Git = Pick<GitClient, 'run'>;

/** The file's text as Shellie writes it. */
export const suggestionsText = (f: RelationsFile): string =>
  `${JSON.stringify(f, null, 2)}\n`;

/** A text read as suggestions; null when it is not JSON or does not fit the form. */
export function parseSuggestions(text: string | null): RelationsFile | null {
  if (text === null) return null;
  try {
    const r = RelationsFileSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** The suggestions waiting in the brain; null when there are none or the file cannot be read. */
export async function readSuggestions(
  dir: string,
): Promise<RelationsFile | null> {
  const text = await fs
    .readFile(absPath(dir, RELATIONS_FILE), 'utf8')
    .catch(() => null);
  return parseSuggestions(text);
}

/**
 * The file once the repositories `used` (or `all`) are taken out of the suggestions made at `at`: `keep` when the
 * file is not that one (a newer pass, or none), `remove` when nothing is left, else the file to write.
 */
export function withoutUsed(
  file: RelationsFile | null,
  at: string,
  used: readonly string[] | 'all',
): { do: 'keep' } | { do: 'remove' } | { do: 'write'; file: RelationsFile } {
  if (file === null || file.at !== at) return { do: 'keep' };
  if (used === 'all') return { do: 'remove' };
  const gone = new Set(used);
  const left = file.repositories.filter((r) => !gone.has(r.repository));
  if (left.length === file.repositories.length) return { do: 'keep' };
  // An entry that only says a repository was not read means nothing once the cards it was for are done.
  if (!left.some(suggestsSomething)) return { do: 'remove' };
  return { do: 'write', file: { ...file, repositories: left } };
}

/**
 * Applies `withoutUsed` to the file on disk; gives whether the file changed (so it is to be committed) and what it was,
 * for putting back. Call under the brain's git lock.
 */
export async function takeOutUsed(
  dir: string,
  at: string,
  used: readonly string[] | 'all',
): Promise<{ changed: boolean; was: Buffer | null }> {
  const file = absPath(dir, RELATIONS_FILE);
  const was = await fs.readFile(file).catch(() => null);
  const next = withoutUsed(
    parseSuggestions(was?.toString('utf8') ?? null),
    at,
    used,
  );
  if (next.do === 'keep') return { changed: false, was };
  await putBytes(
    file,
    next.do === 'remove'
      ? null
      : Buffer.from(suggestionsText(next.file), 'utf8'),
  );
  return { changed: true, was };
}

/**
 * Dismisses the suggestions made at `at` for the repositories given (or all of them): the file is thinned or removed
 * and committed alone, as the person (`Brain: project relations dismissed`). Nothing happens when the file is another
 * pass's or gone. Gives whether anything changed.
 */
export function dismissSuggestions(
  git: Git,
  dir: string,
  at: string,
  which: readonly string[] | 'all',
): Promise<boolean> {
  return withBrainGit(dir, async () => {
    const { changed, was } = await takeOutUsed(dir, at, which);
    if (!changed) return false;
    try {
      await commitPaths(
        git,
        dir,
        [RELATIONS_FILE],
        RELATIONS_DISMISSED_MESSAGE,
      );
    } catch (e) {
      await putBytes(absPath(dir, RELATIONS_FILE), was);
      throw e;
    }
    return true;
  });
}

const timeOf = (f: RelationsFile) => Date.parse(f.at);

/**
 * The merge rule for `brain/project-relations.json` both sides changed (the texts, null where a side removed it): never
 * conflict markers. Two passes: the newer file wins whole. One pass thinned on both sides: what both left. One side
 * removed the file while the other only thinned the same pass: removed. One side removed it and the other has a newer
 * pass: the newer pass. A side that cannot be read loses. `null`: the file is removed.
 */
export function mergeSuggestions(
  base: string | null,
  ours: string | null,
  theirs: string | null,
): string | null {
  const b = parseSuggestions(base);
  const o = parseSuggestions(ours);
  const t = parseSuggestions(theirs);
  // A side whose text is there but unreadable loses to the other side.
  if (ours !== null && o === null) return t ? suggestionsText(t) : null;
  if (theirs !== null && t === null) return o ? suggestionsText(o) : null;
  if (o === null || t === null) {
    const left = o ?? t;
    if (left === null) return null;
    // Removed on one side: the other side's file stays only when it is a pass the removing side never saw.
    return b !== null && b.at === left.at ? null : suggestionsText(left);
  }
  if (o.at !== t.at) return suggestionsText(timeOf(o) > timeOf(t) ? o : t);
  const kept = new Set(t.repositories.map((r) => r.repository));
  const both = o.repositories.filter((r) => kept.has(r.repository));
  return both.length ? suggestionsText({ ...o, repositories: both }) : null;
}
