/**
 * The suggestions waiting in `brain/project-relations.json`: read for the Project view (only as Shellie committed it),
 * thinned as a person uses or dismisses a card's, removed with the last one, and merged on sync (the side committed
 * later wins whole).
 */
import {
  RELATIONS_FILE,
  RelationsFileSchema,
  suggestsSomething,
  type RelationsFile,
} from '../../../shared/projectRelations';
import type { GitClient } from '../../services/GitClient';
import {
  MERGE_MESSAGE,
  PROJECT_PAGES_MESSAGE,
  RELATIONS_DISMISSED_MESSAGE,
  RELATIONS_SUGGESTED_MESSAGE,
} from '../brainCommits';
import { keptAtHead } from '../atHead';
import { findSecrets } from '../../secrets/findSecrets';
import { withBrainGit } from '../gitMutex';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { absPath } from '../paths';
import { touches } from '../newCommits';

type Git = Pick<GitClient, 'run'>;

/** The file's text as Shellie writes it. */
export const suggestionsText = (f: RelationsFile): string =>
  `${JSON.stringify(f, null, 2)}\n`;

/** Every string in a value, at any depth. */
const stringsOf = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(stringsOf)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(stringsOf)
        : [];

/** A clock may run a little ahead of another: a pass named up to this far in the future is still shown. */
const SKEW_MS = 5 * 60_000;

/**
 * A text read as suggestions; null when it is not JSON, does not fit the form, holds something that looks like a secret
 * (`findSecrets` on every string), or names a time later than `now` (no pass is from the future).
 */
export function parseSuggestions(
  text: string | null,
  now: Date = new Date(),
): RelationsFile | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = RelationsFileSchema.safeParse(raw);
  if (!r.success) return null;
  if (Date.parse(r.data.at) > now.getTime() + SKEW_MS) return null;
  if (stringsOf(r.data.repositories).some((t) => findSecrets(t).length))
    return null;
  return r.data;
}

/** The subjects of Shellie's own commits of the file: a relate pass's, a dismissal's, a save that used suggestions. */
const OWN_SUBJECTS: ReadonlySet<string> = new Set([
  RELATIONS_SUGGESTED_MESSAGE,
  RELATIONS_DISMISSED_MESSAGE,
  PROJECT_PAGES_MESSAGE,
]);

/** The last commit reachable from `rev` that touched the file, with its subject and parents; null when none did. */
async function lastTouch(
  git: Git,
  dir: string,
  rev: string,
): Promise<{ subject: string; parents: string[] } | null> {
  const out = (
    await git.run(dir, [
      'log',
      '-1',
      '--format=%s%x00%P',
      rev,
      '--',
      RELATIONS_FILE,
    ])
  ).trim();
  if (!out) return null;
  const [subject, parents = ''] = out.split('\0');
  return { subject, parents: parents.split(' ').filter(Boolean) };
}

/**
 * Whether the file as `rev` has it came from Shellie: the last commit that touched it is one of Shellie's own (by its
 * subject), or a sync's merge whose every parent's version came from Shellie (or had no file). Anything else (a job's,
 * a hand edit, a commit by hand) is not shown.
 */
async function fromShellie(
  git: Git,
  dir: string,
  rev = 'HEAD',
  depth = 0,
): Promise<boolean> {
  if (depth > 8) return false;
  const last = await lastTouch(git, dir, rev);
  if (!last) return true;
  if (OWN_SUBJECTS.has(last.subject)) return true;
  if (!last.subject.startsWith(MERGE_MESSAGE) || last.parents.length < 2)
    return false;
  for (const p of last.parents)
    if (!(await fromShellie(git, dir, p, depth + 1))) return false;
  return true;
}

/** The file's text per brain folder, by the HEAD it was read at; null when it has none, or not from Shellie. */
const kept = keptAtHead<string | null>();

async function trustedText(
  git: Git,
  dir: string,
  rev: string,
): Promise<string | null> {
  // Told apart from git failing, which is not kept.
  if (!(await git.run(dir, ['ls-tree', rev, '--', RELATIONS_FILE])).trim())
    return null;
  if (!(await fromShellie(git, dir, rev))) return null;
  return git.run(dir, ['show', `${rev}:${RELATIONS_FILE}`]);
}

/**
 * The suggestions waiting in the brain, as the last commit has them and only when Shellie committed them
 * (`fromShellie`); null when there are none, or they cannot be read or trusted. The working tree is never read.
 */
export async function readSuggestions(
  git: Git,
  dir: string,
  now: Date = new Date(),
): Promise<RelationsFile | null> {
  const text = await kept
    .get(
      git,
      dir,
      '',
      (rev) => trustedText(git, dir, rev),
      (had, commits) =>
        commits.some((c) => touches(c, RELATIONS_FILE)) ? undefined : had,
    )
    .catch(() => null);
  return parseSuggestions(text, now);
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
  git: Git,
  dir: string,
  at: string,
  used: readonly string[] | 'all',
): Promise<{ changed: boolean; was: Buffer | null }> {
  const file = absPath(dir, RELATIONS_FILE);
  const was = await readOrNull(file);
  // As the view showed them: the committed file, never what lies on disk.
  const next = withoutUsed(await readSuggestions(git, dir), at, used);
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
    const { changed, was } = await takeOutUsed(git, dir, at, which);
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

/**
 * The merge rule for `brain/project-relations.json` both sides changed (the texts, null where a side removed it, and
 * when each side last committed the file, in seconds): never conflict markers. Two passes: the side committed later
 * wins whole (a tie: theirs). One pass thinned on both sides: what both left. One side removed the file while the other
 * only thinned the same pass: removed. One side removed it and the other has another pass: that pass. A side that
 * cannot be read (or holds a secret, or a time in the future) loses. `null`: the file is removed.
 */
export function mergeSuggestions(
  base: string | null,
  ours: string | null,
  theirs: string | null,
  committed: { ours: number; theirs: number },
  now: Date = new Date(),
): string | null {
  const b = parseSuggestions(base, now);
  const o = parseSuggestions(ours, now);
  const t = parseSuggestions(theirs, now);
  // A side whose text is there but unreadable loses to the other side.
  if (ours !== null && o === null) return t ? suggestionsText(t) : null;
  if (theirs !== null && t === null) return o ? suggestionsText(o) : null;
  if (o === null || t === null) {
    const left = o ?? t;
    if (left === null) return null;
    // Removed on one side: the other side's file stays only when it is a pass the removing side never saw.
    return b !== null && b.at === left.at ? null : suggestionsText(left);
  }
  if (o.at !== t.at)
    return suggestionsText(committed.ours > committed.theirs ? o : t);
  const kept = new Set(t.repositories.map((r) => r.repository));
  const both = o.repositories.filter((r) => kept.has(r.repository));
  return both.length ? suggestionsText({ ...o, repositories: both }) : null;
}
