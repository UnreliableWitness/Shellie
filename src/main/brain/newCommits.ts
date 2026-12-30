/**
 * The commits a brain got since its history was last read. What is known of a history changes little by one commit
 * more, and reading all of it again takes git longer the older the brain is.
 */
import type { GitClient } from '../services/GitClient';

type Git = Pick<GitClient, 'run'>;

/** A commit as `git log` tells it, with the files it changed (renames as two files). */
export type LoggedCommit = {
  id: string;
  /** When it was written, by its author, and when it was committed; `…Secs` in seconds since the epoch. */
  at: string;
  atSecs: number;
  committedAt: string;
  committedSecs: number;
  who: string;
  email: string;
  subject: string;
  body: string;
  files: { status: string; path: string }[];
};

/** What each commit is asked for, NUL between them: no message and no file name can hold one. */
const FIELDS = [
  '%m%H',
  '%P',
  '%aI',
  '%at',
  '%cI',
  '%ct',
  '%aN',
  '%aE',
  '%s',
  '%b',
];
/** Past this many, reading the history anew is as good. */
const MAX_NEW = 1000;

/** The git arguments of a log `parseLog` reads; `range`: options and revisions. */
export const logArgs = (range: string[]): string[] => [
  'log',
  '-z',
  '--no-renames',
  '--name-status',
  `--format=${FIELDS.map((f) => `%x00${f}`).join('')}%x00`,
  ...range,
  '--',
];

type Parsed = LoggedCommit & { side: string; parents: number };

const COMMIT = /^.[0-9a-f]{40,64}$/;
const STATUS = /^\n?([A-Z])\d*$/;

/** Throws on what it cannot read: a commit left out would go unnoticed in all that is kept. */
const parse = (out: string): Parsed[] => {
  const t = out.split('\0');
  const commits: Parsed[] = [];
  for (let i = 0; i < t.length;) {
    const status = STATUS.exec(t[i]);
    if (t[i] === '' || t[i] === '\n') i++;
    else if (status && commits.length && t[i + 1]) {
      commits[commits.length - 1].files.push({
        status: status[1],
        path: t[i + 1],
      });
      i += 2;
    } else if (COMMIT.test(t[i]) && i + FIELDS.length <= t.length) {
      const [id, parents, at, atSecs, cAt, cSecs, who, email, subject, body] =
        t.slice(i, i + FIELDS.length);
      commits.push({
        side: id[0],
        id: id.slice(1),
        parents: parents.split(' ').filter(Boolean).length,
        at,
        atSecs: Number(atSecs),
        committedAt: cAt,
        committedSecs: Number(cSecs),
        who,
        email,
        subject,
        body,
        files: [],
      });
      i += FIELDS.length;
    } else throw new Error('git log could not be read');
  }
  return commits;
};

/** The commits in the output of `git log` with `logArgs`, newest first. */
export const parseLog = (out: string): LoggedCommit[] => parse(out);

async function read(
  git: Git,
  dir: string,
  was: string,
  head: string,
): Promise<LoggedCommit[] | null> {
  // What only one of the two has, on either side: a commit that went means the history was rewritten.
  const commits = parse(
    await git.run(
      dir,
      logArgs(['-n', String(MAX_NEW + 1), `${was}...${head}`]),
    ),
  );
  if (commits.length > MAX_NEW) return null;
  return commits.some((c) => c.side !== '>' || c.parents > 1) ? null : commits;
}

/** Per brain folder, the reads up to the HEAD last asked for, by the commit they start after. */
const reads = new Map<
  string,
  { head: string; from: Map<string, Promise<LoggedCommit[] | null>> }
>();

/**
 * The commits made after `was` up to `head`, newest first. Null when they are not simply on top of it: the history was
 * rewritten, a merge brought in older ones, there are too many, or git could not tell. Whoever keeps something of the
 * brain's history asks this when HEAD moved, so they share one git. The commits are shared: do not change them.
 */
export function commitsSince(
  git: Git,
  dir: string,
  was: string,
  head: string,
): Promise<LoggedCommit[] | null> {
  let at = reads.get(dir);
  if (at?.head !== head) reads.set(dir, (at = { head, from: new Map() }));
  const { from } = at;
  let commits = from.get(was);
  if (!commits) {
    commits = read(git, dir, was, head).catch(() => {
      from.delete(was);
      return null;
    });
    from.set(was, commits);
  }
  return commits;
}

/** Whether a commit may have renamed a file under `folder/`: git's logs name such a file once, these commits twice. */
export const mayRename = (c: LoggedCommit, folder: string): boolean => {
  const has = (status: string) =>
    c.files.some((f) => f.status === status && f.path.startsWith(`${folder}/`));
  return has('D') && has('A');
};

export const touches = (c: LoggedCommit, path: string): boolean =>
  c.files.some((f) => f.path === path);
