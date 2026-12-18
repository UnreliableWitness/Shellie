/**
 * The notes the line's merges keep of lost edits, for the machine whose install made the edit: it captures them. Every
 * machine makes or receives the same merge, so who captures is read from the history.
 */
import { pathExists } from '../../../fsRetry';
import {
  DREAM_PREFIX,
  isPersonFree,
  parseJobSubject,
} from '../../brainCommits';
import { absPath } from '../../paths';
import { parseSourceFrontmatter } from '../../sourceFile';
import { readState } from '../../state';
import { lines, READ_FLAGS, type GitRun } from '../gitUtil';
import { installEmail } from '../keeper';
import { LINE_MERGER } from './layout';

const RAW = [...READ_FLAGS, '-c', 'core.quotepath=off'];

/** Whether a commit's text is kept as a note when it loses (`share/merge.ts`): an outside edit, or a dream's change. */
const holdsText = (subject: string) =>
  !parseJobSubject(subject) &&
  (!isPersonFree(subject) || subject.startsWith(DREAM_PREFIX));

/**
 * The notes merges between `from` and `to` made of an edit by `installId` that are still to be captured. In a merge of
 * the line the first parent lost ("Local edit of …"), or, when a scrub kept its page, the second ("Dropped edit of …").
 * The edit is the newest one of the page on the losing side.
 */
export async function ownNotes(
  git: GitRun,
  dir: string,
  from: string,
  to: string,
  installId: string,
): Promise<string[]> {
  const made = await git.run(dir, [
    ...RAW,
    'log',
    '--merges',
    '--full-history',
    '--diff-merges=combined',
    '--name-status',
    '--format=%x01%H %ae',
    `${from}..${to}`,
    '--',
    'sources/notes',
  ]);
  const out = new Set<string>();
  for (const block of made.split('\x01').slice(1)) {
    const [first, ...changes] = lines(block);
    const [merge, email] = first.split(' ');
    if (email !== LINE_MERGER.email) continue;
    for (const c of changes) {
      // in neither parent: the merge wrote it
      const note = /^AA\t(.+\.md)$/.exec(c)?.[1];
      if (
        note &&
        (await editorOf(git, dir, merge, note)) === installEmail(installId)
      )
        out.add(note);
    }
  }
  if (!out.size) return [];
  const captured = (await readState(dir)).state?.captured ?? {};
  const open: string[] = [];
  for (const note of out)
    if (!captured[note] && (await pathExists(absPath(dir, note))))
      open.push(note);
  return open;
}

/** The author email of the newest edit of the page `note` is about, on the side of `merge` that lost it. */
async function editorOf(
  git: GitRun,
  dir: string,
  merge: string,
  note: string,
): Promise<string | null> {
  const about = parseSourceFrontmatter(
    await git.run(dir, [...RAW, 'show', `${merge}:${note}`]),
  );
  if (!about) return null;
  const [lost, kept] = about.title.startsWith('Dropped edit of ')
    ? [2, 1]
    : [1, 2];
  const log = await git.run(dir, [
    ...RAW,
    'log',
    '--no-merges',
    '--format=%ae %s',
    `${merge}^${lost}`,
    '--not',
    `${merge}^${kept}`,
    '--',
    `:(literal)${about.source_url}`,
  ]);
  for (const l of lines(log)) {
    const space = l.indexOf(' ');
    if (holdsText(l.slice(space + 1))) return l.slice(0, space);
  }
  return null;
}
