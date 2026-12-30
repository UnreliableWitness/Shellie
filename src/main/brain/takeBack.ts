import fs from 'node:fs/promises';
import type { GitClient } from '../services/GitClient';
import { keptAtHead } from './atHead';
import {
  isOntologyApply,
  jobSubject,
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_EDITED_MESSAGE,
  ONTOLOGY_ASKED_AGAIN_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
  ONTOLOGY_PREFIX,
  ONTOLOGY_PROPOSAL_MESSAGE,
  ONTOLOGY_TAKEN_BACK_MESSAGE,
  TIDY_TAKEN_BACK_MESSAGE,
} from './brainCommits';
import { withBrainGit } from './gitMutex';
import {
  changedPaths,
  putBytes,
  readOrNull,
  wikiPages,
} from './ontology/hooks';
import { hasOwnModule } from './ontology/modules';
import {
  PROPOSAL_FILE,
  readRecord,
  RECORD_FILE,
  writeRecord,
} from './ontology/proposal';
import { absPath } from './paths';

const TIDY_MESSAGE = jobSubject({ kind: 'tidy', source: null });
/** The commit that puts a tidy's pages back. Not a job's subject (`parseJobSubject`): nothing runs it again. */
export { TIDY_TAKEN_BACK_MESSAGE };
const DAY_MS = 24 * 3600 * 1000;
const NOT_A_TIDY = 'That is not a tidy';

type TakeBack = { ok: true; pages: string[] } | { ok: false; reason: string };

/** `wiki/component-order.md` as people say it: `component-order`. */
const pageName = (p: string) => p.replace(/^wiki\//, '').replace(/\.md$/, '');

/**
 * Puts the wiki pages one tidy changed back as they were before it, in a new commit (nothing is rewritten, so a
 * shared brain syncs it like any other). `log.md` and the brain's own files stay: every job writes them, so they
 * would clash at once. When a page changed since the tidy, nothing is written and the answer says which.
 */
export function takeBackTidy(
  git: Pick<GitClient, 'run'>,
  dir: string,
  commit: string,
): Promise<TakeBack> {
  return withBrainGit(dir, async () => {
    // Only a full hash: never an option or a ref name.
    if (!/^[0-9a-f]{40}$/.test(commit))
      return { ok: false, reason: NOT_A_TIDY };
    const subject = await git
      .run(dir, ['log', '-1', '--format=%s', commit, '--'])
      .catch(() => null);
    if (subject?.trim() !== TIDY_MESSAGE)
      return { ok: false, reason: NOT_A_TIDY };
    const pages = (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'diff',
        // A rename is its old name and its new one: both are put back.
        '--no-renames',
        '--name-only',
        `${commit}^`,
        commit,
        '--',
        'wiki/',
      ])
    )
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!pages.length)
      return { ok: false, reason: 'That tidy changed no page' };
    // Against the working tree, so an edit not committed yet counts too.
    const changed = (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'diff',
        '--name-only',
        commit,
        '--',
        ...pages,
      ])
    )
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (changed.length)
      return {
        ok: false,
        reason: `These pages changed since: ${changed.map(pageName).join(', ')}`,
      };
    const before = new Set(
      (
        await git.run(dir, [
          '-c',
          'core.quotepath=off',
          'ls-tree',
          '-r',
          '--name-only',
          `${commit}^`,
          '--',
          ...pages,
        ])
      )
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    );
    const restore = pages.filter((p) => before.has(p));
    const remove = pages.filter((p) => !before.has(p));
    if (restore.length)
      // As they were committed: no line-ending change (Windows' autocrlf) on the pages put back.
      await git.run(dir, [
        '-c',
        'core.autocrlf=false',
        'checkout',
        `${commit}^`,
        '--',
        ...restore,
      ]);
    for (const p of remove) await fs.rm(absPath(dir, p), { force: true });
    await git.run(dir, ['add', '-A', '--', ...pages]);
    await git.run(dir, [
      'commit',
      '-q',
      '-m',
      TIDY_TAKEN_BACK_MESSAGE,
      '--',
      ...pages,
    ]);
    return { ok: true, pages };
  });
}

const TIDIES: ReadonlySet<string> = new Set([
  TIDY_MESSAGE,
  TIDY_TAKEN_BACK_MESSAGE,
]);
type TidyCommit = { commit: string; subject: string; at: string; secs: number };
/** The tidies and take backs since a day's start, per brain folder, by the HEAD they were read at. */
const keptTidies = keptAtHead<TidyCommit[]>();

/**
 * The tidy Health offers to take back: the newest of the last day, unless a take back is newer (then that tidy is
 * dealt with). Null when there is none.
 */
export async function lastTidy(
  git: Pick<GitClient, 'run'>,
  dir: string,
  now: Date,
): Promise<{ commit: string; at: string } | null> {
  const from = new Date(now.getTime() - DAY_MS);
  // Read from the start of that day, so the log holds for every later moment of it; the exact time is judged below.
  const day = from.toISOString().slice(0, 10);
  const found = await keptTidies
    .get(
      git,
      dir,
      day,
      async (rev) => {
        const out = await git.run(dir, [
          'log',
          `--since=${day}T00:00:00Z`,
          '--format=%H%x01%s%x01%cI%x01%ct',
          '-E',
          '--grep=^Brain: tidy( taken back)?$',
          rev,
          // Only one that changed a page: a tidy that fixed nothing (its log line only) has nothing to take back.
          '--',
          'wiki',
        ]);
        return out.split('\n').flatMap((line) => {
          const [commit, subject, at, secs] = line.split('\u0001');
          return secs ? [{ commit, subject, at, secs: Number(secs) }] : [];
        });
      },
      (had, commits) => [
        ...commits.flatMap((c) =>
          TIDIES.has(c.subject) &&
          c.files.some((f) => f.path.startsWith('wiki/'))
            ? [
                {
                  commit: c.id,
                  subject: c.subject,
                  at: c.committedAt,
                  secs: c.committedSecs,
                },
              ]
            : [],
        ),
        ...had,
      ],
    )
    .catch(() => []);
  for (const { commit, subject, at, secs } of found) {
    if (secs < Math.floor(from.getTime() / 1000)) continue;
    // --grep also matches a body line: the subject decides.
    if (subject === TIDY_MESSAGE) return { commit, at };
    if (subject === TIDY_TAKEN_BACK_MESSAGE) return null;
  }
  return null;
}

/** Paths handed to one git call: a long back-fill would pass Windows' command line limit at once. */
const CHUNK = 100;
async function inChunks(
  paths: string[],
  fn: (chunk: string[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < paths.length; i += CHUNK)
    await fn(paths.slice(i, i + CHUNK));
}

/** Git's lines; a `-z` list (`\0`) is taken as it is, a path may hold spaces at either end. */
const lines = (out: string, sep = '\n') =>
  out
    .split(sep)
    .map((l) => (sep === '\n' ? l.trim() : l))
    .filter(Boolean);

/**
 * The accept found per brain folder, by the HEAD it was found at: the whole history is read again only after another
 * accept, edit or take back.
 */
const keptAccept = keptAtHead<string | null>();

/**
 * The accept Take back puts back: the newest `Brain: ontology accepted` that no `Brain: ontology taken back` answers
 * (each take back answers the newest accept before it). Null when there is none.
 */
function acceptToTakeBack(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<string | null> {
  return keptAccept
    .get(
      git,
      dir,
      '',
      (rev) => readAcceptToTakeBack(git, dir, rev),
      // Only a commit of these subjects changes it: seldom one.
      (had, commits) =>
        commits.some((c) => ACCEPTS.has(c.subject)) ? undefined : had,
    )
    .catch(() => null);
}

const ACCEPTS: ReadonlySet<string> = new Set([
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_EDITED_MESSAGE,
  ONTOLOGY_TAKEN_BACK_MESSAGE,
]);

async function readAcceptToTakeBack(
  git: Pick<GitClient, 'run'>,
  dir: string,
  rev: string,
): Promise<string | null> {
  const out = await git.run(dir, [
    'log',
    '--format=%H%x01%s',
    '-E',
    '--grep=^Brain: ontology (accepted|edited|taken back)$',
    rev,
    '--',
  ]);
  let answered = 0;
  for (const line of lines(out)) {
    const [commit, subject] = line.split('\u0001');
    // --grep also matches a body line: the subject decides.
    if (subject === ONTOLOGY_TAKEN_BACK_MESSAGE) answered++;
    else if (
      subject === ONTOLOGY_ACCEPTED_MESSAGE ||
      subject === ONTOLOGY_EDITED_MESSAGE
    ) {
      if (answered === 0) return commit;
      answered--;
    }
  }
  return null;
}

/** Commits after an accept that decide on a proposal of their own: the accepted one is not brought back over them. */
const PROPOSAL_DECIDED: ReadonlySet<string> = new Set([
  ONTOLOGY_PROPOSAL_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
  ONTOLOGY_ASKED_AGAIN_MESSAGE,
]);

/** Whether the brain has an accepted ontology that Take back can put back. */
export async function canTakeBackOntology(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<boolean> {
  return (await acceptToTakeBack(git, dir)) !== null;
}

/** What a take back names a path by: a wiki page as people say it, anything else by its path. */
const shortName = (p: string) => (p.startsWith('wiki/') ? pageName(p) : p);

/**
 * Takes back the latest accepted ontology: one new commit (`Brain: ontology taken back`, nothing rewritten) that puts
 * the module file and every page the accept and the `/ontology apply` commits after it changed back as they were
 * before the accept, and starts the record's back-fill afresh (offered, unsure, failed emptied, `backfill` off,
 * `acceptedAt` now). The proposal it accepted waits again unless one was proposed, dismissed or asked for since, or
 * one waits now. The log stays. Refused, nothing changed, when a commit after the
 * accept that is not an ontology commit, or an edit not committed yet, changed one of those paths.
 */
export function takeBackOntology(
  git: Pick<GitClient, 'run'>,
  dir: string,
  now: Date,
): Promise<TakeBack> {
  return withBrainGit(dir, async () => {
    const accept = await acceptToTakeBack(git, dir);
    if (!accept)
      return {
        ok: false,
        reason: 'There is no accepted ontology to take back.',
      };
    const ours = new Set<string>();
    // What commits that are not the ontology's changed after the accept.
    const others = new Set<string>();
    let proposalSince = false;
    const add = (files: string[]) => files.forEach((f) => ours.add(f));
    add(await commitFiles(git, dir, accept));
    for (const chunk of (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'log',
        '--no-merges',
        '--no-renames',
        '--format=%x00%s',
        '--name-only',
        `${accept}..HEAD`,
      ])
    ).split('\0')) {
      if (!chunk.trim()) continue;
      const [subject = '', ...files] = chunk.split('\n');
      const changed = files.map((f) => f.trim()).filter(Boolean);
      if (
        subject === ONTOLOGY_ACCEPTED_MESSAGE ||
        subject === ONTOLOGY_EDITED_MESSAGE ||
        subject === ONTOLOGY_TAKEN_BACK_MESSAGE ||
        isOntologyApply(subject)
      )
        add(changed);
      else if (PROPOSAL_DECIDED.has(subject)) proposalSince = true;
      else if (!subject.startsWith(ONTOLOGY_PREFIX))
        for (const f of changed) others.add(f);
    }
    ours.delete('log.md');
    ours.delete(RECORD_FILE);
    const proposal = ours.delete(PROPOSAL_FILE);
    const paths = [...ours].sort();

    const dirty = new Set(await changedPaths(git, dir));
    const changed = paths.filter((p) => dirty.has(p) || others.has(p));
    if (changed.length)
      return {
        ok: false,
        reason: `These changed since the ontology was accepted: ${changed.map(shortName).join(', ')}`,
      };

    const before = new Set(
      lines(
        await git.run(dir, [
          '-c',
          'core.quotepath=off',
          'ls-tree',
          '-r',
          '-z',
          '--name-only',
          `${accept}^`,
        ]),
        '\0',
      ),
    );
    // The proposal the accept removed waits again, unless another was decided on since or one waits now.
    const restoreProposal =
      proposal &&
      !proposalSince &&
      before.has(PROPOSAL_FILE) &&
      (await readOrNull(absPath(dir, PROPOSAL_FILE))) === null;
    const touched = restoreProposal ? [...paths, PROPOSAL_FILE] : paths;
    const restore = touched.filter((p) => before.has(p));
    const remove = touched.filter((p) => !before.has(p));
    const inHeadNow = new Set(
      lines(
        await git.run(dir, [
          '-c',
          'core.quotepath=off',
          'ls-tree',
          '-r',
          '-z',
          '--name-only',
          'HEAD',
        ]),
        '\0',
      ),
    );
    // Only what git can stage: a path in neither the last commit nor the folder afterwards would fail `add` each time.
    const stageable = (p: string) => inHeadNow.has(p) || before.has(p);
    const staged = [...touched.filter(stageable), RECORD_FILE];
    // A long list is committed without naming it: only when nothing else is staged, so nothing else goes with it.
    const named = staged.length <= CHUNK;
    if (!named) {
      const mine = new Set(staged);
      const other = lines(
        await git.run(dir, ['diff', '--cached', '--name-only', '-z']),
        '\0',
      ).filter((p) => !mine.has(p));
      if (other.length)
        return {
          ok: false,
          reason: `Something else is staged in the brain: ${other.map(shortName).join(', ')}`,
        };
    }
    const recordFile = absPath(dir, RECORD_FILE);
    const recordWas = await readOrNull(recordFile);
    const record = await readRecord(dir);
    const literal = ['-c', 'core.autocrlf=false', '--literal-pathspecs'];
    try {
      // As they were committed: no line-ending change (Windows' autocrlf) on what is put back.
      await inChunks(restore, (c) =>
        git.run(dir, [...literal, 'checkout', `${accept}^`, '--', ...c]),
      );
      for (const p of remove) await fs.rm(absPath(dir, p), { force: true });
      // An edit taken back leaves the module as a person had it: as after that save, nothing waits to be tagged.
      const editTakenBack =
        (await git.run(dir, ['log', '-1', '--format=%s', accept])).trim() ===
          ONTOLOGY_EDITED_MESSAGE && (await hasOwnModule(dir));
      await writeRecord(dir, {
        ...record,
        offered: editTakenBack ? await wikiPages(dir) : [],
        unsure: [],
        failed: [],
        failedAt: null,
        backfill: false,
        acceptedAt: now.toISOString(),
      });
      await inChunks(staged, (c) =>
        git.run(dir, [...literal, 'add', '-A', '--', ...c]),
      );
      await git.run(dir, [
        'commit',
        '-q',
        '-m',
        ONTOLOGY_TAKEN_BACK_MESSAGE,
        '--',
        ...(named ? staged : []),
      ]);
    } catch (e) {
      // Put back as the last commit has them: none had an edit of its own (checked above), but the record.
      const inHead = inHeadNow;
      await inChunks(
        staged.filter((p) => inHead.has(p)),
        (c) => git.run(dir, [...literal, 'checkout', 'HEAD', '--', ...c]),
      ).catch(() => undefined);
      for (const p of staged.filter((x) => !inHead.has(x))) {
        await git
          .run(dir, [
            ...literal,
            'rm',
            '-q',
            '--cached',
            '--ignore-unmatch',
            '--',
            p,
          ])
          .catch(() => undefined);
        await fs.rm(absPath(dir, p), { force: true });
      }
      await putBytes(recordFile, recordWas);
      throw e;
    }
    return { ok: true, pages: paths.filter((p) => p.startsWith('wiki/')) };
  });
}

/** The files one commit changed (its first parent's view), renames as their two names. */
async function commitFiles(
  git: Pick<GitClient, 'run'>,
  dir: string,
  commit: string,
): Promise<string[]> {
  return lines(
    await git.run(dir, [
      '-c',
      'core.quotepath=off',
      'diff-tree',
      '-r',
      '-z',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      commit,
    ]),
    '\0',
  );
}
