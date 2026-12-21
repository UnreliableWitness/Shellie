import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  BOT_ID,
  keptBots,
  NEW_BOT,
  parseBotPage,
  renderBotPage,
  type BotPage,
  type BotPageRead,
  type BotsSettings,
} from '../../shared/bots';
import {
  BOT_COMMIT_PREFIX,
  BOT_RUNNERS_MESSAGE,
  botRemovedMessage,
} from '../brain/brainCommits';
import { withBrainGit } from '../brain/gitMutex';
import { setCommitIdentity } from '../brain/share/keeper';
import type { GitClient } from '../services/GitClient';
import { BOT_REFUSALS } from '../../shared/botView';
import { compareNames } from '../../shared/text';

/**
 * A project's bots live in its brain: one page per bot in `bots/`, so every colleague's Shellie has the same bots
 * and a change travels with the brain. Pages are read as committed (`HEAD`), never from the folder: a brain job's
 * agent may write in the folder, but its commits never take `bots/`, so nothing an agent left there can become a job.
 */
const BOTS_DIR = 'bots';
export const RUNNERS_FILE = 'brain/bots.json';

const RunnersSchema = z.object({
  format: z.literal(1),
  runners: z.array(
    z.object({ installId: z.string(), name: z.string(), since: z.string() }),
  ),
});
/** The computers whose owners let them take bot work for the project. A courtesy list, not a lock. */
export type BotRunners = z.infer<typeof RunnersSchema>;
const noRunners = (): BotRunners => ({ format: 1, runners: [] });

export type BrainWriter = Writer;
type Writer = {
  git: GitClient;
  person: { installId: string; name: string };
};

const LITERAL = ['--literal-pathspecs', '-c', 'core.quotepath=off'];

export async function listBots(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<BotPageRead[]> {
  return (await listBotsChecked(git, brainDir)).read;
}

/** `listBots`, and whether any git call failed: a failure shows as no bots or an 'unreadable' page. */
async function listBotsChecked(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<{ read: BotPageRead[]; failed: boolean }> {
  let failed = false;
  const names = await git
    .run(brainDir, [
      ...LITERAL,
      'ls-tree',
      '--name-only',
      'HEAD',
      `${BOTS_DIR}/`,
    ])
    .catch(() => {
      failed = true;
      return '';
    });
  const out: BotPageRead[] = [];
  for (const file of names.split('\n').filter((n) => n.endsWith('.md'))) {
    const id = path.posix.basename(file, '.md');
    const text = await git
      .run(brainDir, [...LITERAL, 'show', `HEAD:${file}`])
      .catch(() => {
        failed = true;
        return null;
      });
    out.push(
      text === null
        ? { ok: false, id, reason: 'unreadable' }
        : parseBotPage(id, text),
    );
  }
  out.sort((a, b) =>
    (a.ok ? a.bot.id : a.id).localeCompare(b.ok ? b.bot.id : b.id),
  );
  return { read: out, failed };
}

export type BotPages = {
  bots: BotPage[];
  /** Bot pages that cannot be run, and why. */
  broken: { id: string; reason: 'unreadable' | 'newer-shellie' }[];
  /** Git failed on the way: a bot that is missing here may still be in the brain. */
  failed?: true;
};

/** Per brain, the pages as last read and the HEAD they were read at. */
const readAt = new Map<string, { sha: string; pages: BotPages }>();

/**
 * The brain's bot pages, split into the ones that can run and the broken ones. Read once per HEAD: the scheduler's
 * every minute and each screen cost one `rev-parse` while nothing was committed. Callers must not change the result.
 */
export async function readBotPages(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<BotPages> {
  const sha = await git
    .run(brainDir, ['rev-parse', '--verify', '-q', 'HEAD'])
    .then((out) => out.trim())
    .catch(() => '');
  const kept = readAt.get(brainDir);
  if (sha !== '' && kept?.sha === sha) return kept.pages;
  const { read, failed } = await listBotsChecked(git, brainDir);
  const pages: BotPages = {
    bots: read.flatMap((p) => (p.ok ? [p.bot] : [])),
    broken: read.flatMap((p) => (p.ok ? [] : [{ id: p.id, reason: p.reason }])),
    ...(failed ? { failed } : {}),
  };
  if (sha === '' || failed) readAt.delete(brainDir);
  else readAt.set(brainDir, { sha, pages });
  return pages;
}

/**
 * Whether the bot is no longer in the brain. Only pages that were read say so: null (no brain) and a read in which
 * git failed do not, a page that is there and cannot be run is there, and the bot being made has no page yet.
 */
export const isGone = (pages: BotPages | null, id: string): boolean =>
  pages !== null &&
  !pages.failed &&
  id !== NEW_BOT &&
  ![...pages.bots, ...pages.broken].some((b) => b.id === id);
/**
 * The bots something is kept for here that are no longer in the brain: all of it is to go, the OK too, as a bot that
 * gets the same id later is another one. `before`: the settings from before the pages were read, so a bot added
 * meanwhile keeps its own.
 */
export const goneBots = (
  before: BotsSettings,
  pages: BotPages | null,
): string[] => keptBots(before).filter((id) => isGone(pages, id));

/** `text` null: the file is removed. */
type Change = {
  files: { rel: string; text: string | null }[];
  message: string;
};

/**
 * Inside the brain's git queue: asks `make` what to write (so it reads the folder as it is then, after any sync that
 * was waiting), writes or removes the files and commits them alone, in one commit, as the person. No commit when
 * `make` gives null or nothing changed. When the commit fails the files are put back as they were, so nothing
 * half-done stays.
 */
export async function commitMade<T>(
  d: Writer,
  brainDir: string,
  make: () => Promise<{ change: Change | null; result: T }>,
): Promise<T> {
  return withBrainGit(brainDir, async () => {
    const { change, result } = await make();
    if (!change) return result;
    const relsOf = (which: (f: Change['files'][number]) => boolean) =>
      change.files.filter(which).map((f) => f.rel);
    const rels = relsOf(() => true);
    const was = new Map<string, string | null>();
    for (const rel of rels)
      was.set(
        rel,
        await fs.readFile(path.join(brainDir, rel), 'utf8').catch(() => null),
      );
    try {
      for (const f of change.files) {
        const file = path.join(brainDir, f.rel);
        if (f.text === null) {
          await fs.rm(file, { force: true });
          continue;
        }
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, f.text, 'utf8');
      }
      const written = relsOf((f) => f.text !== null);
      if (written.length > 0)
        await d.git.run(brainDir, [...LITERAL, 'add', '--', ...written]);
      const removed = relsOf((f) => f.text === null);
      if (removed.length > 0)
        await d.git.run(brainDir, [
          ...LITERAL,
          'rm',
          '-q',
          '--cached',
          '--ignore-unmatch',
          '--',
          ...removed,
        ]);
      const staged = await d.git.run(brainDir, [
        ...LITERAL,
        'diff',
        '--cached',
        '--name-only',
        '--',
        ...rels,
      ]);
      if (staged.trim() === '') return result;
      await setCommitIdentity(
        d.git,
        brainDir,
        d.person.installId,
        d.person.name,
      );
      await d.git.run(brainDir, [
        ...LITERAL,
        'commit',
        '-q',
        '-m',
        change.message,
        '--',
        ...rels,
      ]);
      return result;
    } catch (e) {
      for (const [rel, text] of was) {
        const file = path.join(brainDir, rel);
        if (text === null)
          await fs.rm(file, { force: true }).catch(() => undefined);
        else await fs.writeFile(file, text, 'utf8').catch(() => undefined);
      }
      await d.git
        .run(brainDir, [...LITERAL, 'reset', '-q', '--', ...rels])
        .catch(() => undefined);
      throw e;
    }
  });
}

/** Writes the files and commits them alone, in one commit, as the person; no commit when nothing changed. */
export function commitFiles(
  d: Writer,
  brainDir: string,
  files: Change['files'],
  message: string,
): Promise<void> {
  return commitMade(d, brainDir, async () => ({
    change: { files, message },
    result: undefined,
  }));
}
const commitFile = (
  d: Writer,
  brainDir: string,
  rel: string,
  text: string,
  message: string,
): Promise<void> => commitFiles(d, brainDir, [{ rel, text }], message);

export async function saveBot(
  d: Writer,
  brainDir: string,
  bot: BotPage,
): Promise<void> {
  if (!BOT_ID.test(bot.id)) throw new Error('Not a bot id');
  await commitFile(
    d,
    brainDir,
    `${BOTS_DIR}/${bot.id}.md`,
    renderBotPage(bot),
    `${BOT_COMMIT_PREFIX}${bot.id}`,
  );
}

/**
 * Changes a bot of the project: `change` gets its page as it is when the brain's git queue comes to it, after any
 * sync that was waiting, and gives it back with only what is meant changed. So what a colleague did meanwhile stays,
 * and a bot they removed is refused, not written back. What `change` throws is refused too, with nothing written.
 */
export async function changeBot(
  d: BrainWriter,
  brainDir: string,
  id: string,
  change: (bot: BotPage, bots: BotPage[]) => BotPage,
): Promise<void> {
  await commitMade(d, brainDir, async () => {
    const { bots } = await readBotPages(d.git, brainDir);
    const bot = bots.find((b) => b.id === id);
    if (!bot) throw new Error(BOT_REFUSALS.gone);
    return {
      change: {
        files: [
          {
            rel: `${BOTS_DIR}/${bot.id}.md`,
            text: renderBotPage(change(bot, bots)),
          },
        ],
        message: `${BOT_COMMIT_PREFIX}${bot.id}`,
      },
      result: undefined,
    };
  });
}

/** Takes the bot's page out of the brain, in a commit of its own; nothing when it is not there any more. */
export async function removeBot(
  d: BrainWriter,
  brainDir: string,
  id: string,
): Promise<void> {
  if (!BOT_ID.test(id)) throw new Error('Not a bot id');
  const rel = `${BOTS_DIR}/${id}.md`;
  await commitMade(d, brainDir, async () => {
    // As committed, like every read of a page: a file an agent left in the folder is no bot.
    const there = await d.git.run(brainDir, [
      ...LITERAL,
      'ls-tree',
      '--name-only',
      'HEAD',
      rel,
    ]);
    return {
      change:
        there.trim() === ''
          ? null
          : { files: [{ rel, text: null }], message: botRemovedMessage(id) },
      result: undefined,
    };
  });
}

export async function readRunners(brainDir: string): Promise<BotRunners> {
  try {
    return RunnersSchema.parse(
      JSON.parse(await fs.readFile(path.join(brainDir, RUNNERS_FILE), 'utf8')),
    );
  } catch {
    return noRunners();
  }
}

/** Adds this computer to, or takes it off, the list of computers that take bot work. */
export async function setRunner(
  d: Writer,
  brainDir: string,
  on: boolean,
  now: string,
): Promise<void> {
  const cur = await readRunners(brainDir);
  const mine = cur.runners.find((r) => r.installId === d.person.installId);
  if (on ? mine !== undefined : mine === undefined) return;
  const others = cur.runners.filter((r) => r.installId !== d.person.installId);
  const runners = on ? [...others, { ...d.person, since: now }] : others;
  await commitFile(
    d,
    brainDir,
    RUNNERS_FILE,
    `${JSON.stringify({ format: 1, runners }, null, 2)}\n`,
    BOT_RUNNERS_MESSAGE,
  );
}

/** Both sides' computers; for one on both sides, the newest `since`. Sorted, so two computers write the same file. */
export function mergeRunners(ours: BotRunners, theirs: BotRunners): BotRunners {
  const byId = new Map<string, BotRunners['runners'][number]>();
  for (const r of [...ours.runners, ...theirs.runners]) {
    const have = byId.get(r.installId);
    if (!have || Date.parse(r.since) > Date.parse(have.since))
      byId.set(r.installId, r);
  }
  return {
    format: 1,
    runners: [...byId.values()].sort((a, b) =>
      compareNames(a.installId, b.installId),
    ),
  };
}

/** `mergeRunners` for the brain's merge: a side that is not a runners file counts as nobody. */
export function mergeRunnersJson(ours: unknown, theirs: unknown): BotRunners {
  const side = (v: unknown) => RunnersSchema.safeParse(v).data ?? noRunners();
  return mergeRunners(side(ours), side(theirs));
}
