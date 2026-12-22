import { mapLimit } from '../async';
import { headOfFolder } from '../brain/share/onDisk';
import type { GitClient } from '../services/GitClient';

/**
 * What a brain has committed about its bots: the pages in `bots/`, the team's pause, and who changed a page last.
 * All of it is read as committed, so the brain's HEAD is all that can change it: it is read once per HEAD and shared
 * by the scheduler's every minute, the bot screens and the brain's own pages. Whoever asks gets what the HEAD of that
 * moment holds, never something older; finding that HEAD starts no git (each start costs about 100 ms on Windows).
 */
type Git = Pick<GitClient, 'run'>;

export const BOTS_DIR = 'bots';
/** The team's pause (`teamPause.ts`). */
export const TEAM_PAUSE_FILE = 'brain/bots-pause.json';

const LITERAL = ['--literal-pathspecs', '-c', 'core.quotepath=off'];
/** How many pages are read at once: each is a git process. */
const SHOWS_AT_ONCE = 4;

type File = {
  blob: string;
  /** Null when git could not show it. */
  text: string | null;
};
export type Committed = {
  /** The bot pages and the pause file, by their path in the brain; null when git could not list them. */
  files: Map<string, File> | null;
};

const failed = (c: Committed): boolean =>
  c.files === null || [...c.files.values()].some((f) => f.text === null);

async function readAt(
  git: Git,
  brainDir: string,
  at: string,
  before: Committed | null,
): Promise<Committed> {
  const listed = await git
    .run(brainDir, [...LITERAL, 'ls-tree', at, `${BOTS_DIR}/`, TEAM_PAUSE_FILE])
    .catch(() => null);
  if (listed === null) return { files: null };
  const entries = listed.split('\n').flatMap((line) => {
    const [, blob, file] = /^\d+ \w+ ([0-9a-f]+)\t(.+)$/.exec(line) ?? [];
    return file && (file.endsWith('.md') || file === TEAM_PAUSE_FILE)
      ? [{ blob, file }]
      : [];
  });
  const files = await mapLimit(
    entries,
    SHOWS_AT_ONCE,
    async ({ blob, file }): Promise<[string, File]> => {
      // Most commits in a brain touch no bot: what has the same content is not shown again.
      const was = before?.files?.get(file);
      if (was?.blob === blob && was.text !== null) return [file, was];
      const text = await git
        .run(brainDir, [...LITERAL, 'show', `${at}:${file}`])
        .catch(() => null);
      return [file, { blob, text }];
    },
  );
  return { files: new Map(files) };
}

/** Per brain: the HEAD that was read last, and its read (shared while it runs). */
const kept = new Map<string, { sha: string; read: Promise<Committed> }>();

/** The bots' files as the brain's HEAD has them now. A read in which git failed is not kept. */
export async function committedBots(
  git: Git,
  brainDir: string,
): Promise<Committed> {
  const sha = await headOfFolder(git, brainDir);
  if (sha === '') return readAt(git, brainDir, 'HEAD', null);
  const was = kept.get(brainDir);
  if (was?.sha === sha) return was.read;
  const now = {
    sha,
    read: (async () =>
      readAt(git, brainDir, sha, was ? await was.read : null))(),
  };
  kept.set(brainDir, now);
  const out = await now.read;
  if (failed(out) && kept.get(brainDir) === now) kept.delete(brainDir);
  return out;
}

export type LastChange = { by: string; at: string };
type Changes = Map<string, Promise<LastChange | null>>;

const lastOf = async (
  git: Git,
  brainDir: string,
  at: string,
  file: string,
): Promise<LastChange | null> => {
  const out = await git.run(brainDir, [
    '--literal-pathspecs',
    'log',
    '-1',
    '--format=%an%x00%aI',
    at,
    '--',
    file,
  ]);
  const [by, when] = out.trim().split('\0');
  return by && when ? { by, at: new Date(when).toISOString() } : null;
};

/** Per brain: the HEAD the last changes were asked at, and what was answered. */
const changes = new Map<string, { sha: string; by: Promise<Changes> }>();

/** Keeps an answer, also one still under way (it may be handed on to the next HEAD's); a failure is not kept. */
const keep = (
  by: Changes,
  file: string,
  answer: Promise<LastChange | null>,
): void => {
  by.set(file, answer);
  answer.catch(() => {
    if (by.get(file) === answer) by.delete(file);
  });
};

/**
 * Who changed the bot's page last, and when; null when nobody did or git failed. Asking walks the brain's history
 * back to that commit, so an answer is kept until a commit touches a bot page.
 */
export async function lastBotChange(
  git: Git,
  brainDir: string,
  id: string,
): Promise<LastChange | null> {
  const file = `${BOTS_DIR}/${id}.md`;
  const sha = await headOfFolder(git, brainDir);
  if (sha === '') return lastOf(git, brainDir, 'HEAD', file).catch(() => null);
  let at = changes.get(brainDir);
  if (at?.sha !== sha) {
    const was = at;
    at = {
      sha,
      by: (async (): Promise<Changes> => {
        const known = await was?.by;
        if (!was || !known || known.size === 0) return new Map();
        // What only one of the two HEADs has, on either side: a rewritten history counts too.
        const touched = await git
          .run(brainDir, [
            '--literal-pathspecs',
            'rev-list',
            '-1',
            '--full-history',
            `${was.sha}...${sha}`,
            '--',
            `${BOTS_DIR}/`,
          ])
          .catch(() => 'unknown');
        const next: Changes = new Map();
        if (touched.trim() === '')
          for (const [f, answer] of known) keep(next, f, answer);
        return next;
      })(),
    };
    changes.set(brainDir, at);
  }
  const by = await at.by;
  let answer = by.get(file);
  if (!answer) {
    answer = lastOf(git, brainDir, sha, file);
    keep(by, file, answer);
  }
  return answer.catch(() => null);
}
