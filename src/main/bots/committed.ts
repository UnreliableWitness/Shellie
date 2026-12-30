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
/** How many pages are read at once when each needs a git process of its own. */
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

/** The texts of these blobs, read by one git process; one it does not give is left out. */
async function blobTexts(
  git: Git,
  brainDir: string,
  blobs: string[],
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  // Byte for byte: git says a blob's size in bytes.
  const raw = await git
    .run(brainDir, ['cat-file', '--batch'], {
      input: blobs.map((b) => `${b}\n`).join(''),
      encoding: 'latin1',
    })
    .catch(() => '');
  let at = 0;
  for (const blob of blobs) {
    const eol = raw.indexOf('\n', at);
    const [, id, size] =
      /^([0-9a-f]+) blob (\d+)$/.exec(raw.slice(at, Math.max(at, eol))) ?? [];
    const end = eol + 1 + Number(size);
    // Not what was asked, or cut off: each that is left is asked by itself.
    if (id !== blob || raw[end] !== '\n') break;
    texts.set(
      blob,
      Buffer.from(raw.slice(eol + 1, end), 'latin1').toString('utf8'),
    );
    at = end + 1;
  }
  return texts;
}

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
  // Most commits in a brain touch no bot: what has the same content is not read again.
  const known = ({ blob, file }: (typeof entries)[number]): File | null => {
    const was = before?.files?.get(file);
    return was?.blob === blob && was.text !== null ? was : null;
  };
  const news = [
    ...new Set(entries.filter((e) => !known(e)).map((e) => e.blob)),
  ];
  const texts =
    news.length > 1
      ? await blobTexts(git, brainDir, news)
      : new Map<string, string>();
  const files = await mapLimit(
    entries,
    SHOWS_AT_ONCE,
    async (e): Promise<[string, File]> => {
      const { blob, file } = e;
      const was = known(e);
      if (was) return [file, was];
      const text =
        texts.get(blob) ??
        (await git
          .run(brainDir, [...LITERAL, 'show', `${at}:${file}`])
          .catch(() => null));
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
 * Who changed each of these bots' pages last, and when, in the order of `ids`; null when nobody did or git failed.
 * Asking walks the brain's history back to that commit, so an answer is kept until a commit touches a bot page. All
 * are told at one HEAD, which is read once: finding it opens a handful of files.
 */
export async function lastBotChanges(
  git: Git,
  brainDir: string,
  ids: string[],
): Promise<(LastChange | null)[]> {
  if (ids.length === 0) return [];
  const pages = ids.map((id) => `${BOTS_DIR}/${id}.md`);
  const sha = await headOfFolder(git, brainDir);
  if (sha === '')
    return Promise.all(
      pages.map((file) =>
        lastOf(git, brainDir, 'HEAD', file).catch(() => null),
      ),
    );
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
  return Promise.all(
    pages.map((file) => {
      let answer = by.get(file);
      if (!answer) {
        answer = lastOf(git, brainDir, sha, file);
        keep(by, file, answer);
      }
      return answer.catch(() => null);
    }),
  );
}
