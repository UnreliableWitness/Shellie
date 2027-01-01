import fs from 'node:fs/promises';
import { sameName } from '../../../shared/text';
import path from 'node:path';
import {
  applyProposal,
  emptyKeeper,
  isDuplicate,
  KEEPER_FILE,
  KeeperFileSchema,
  type KeeperFile,
  type KeeperProposal,
  type KeeperQuestion,
} from '../../../shared/botKeeper';
import {
  BOT_KEEPER_MESSAGE,
  keeperAcceptedMessage,
  keeperDeclinedMessage,
} from '../../brain/brainCommits';
import {
  PAGE_NAME_REFUSAL,
  SHELLIE_PAGES_REFUSAL,
  WAYS_REFUSAL,
} from '../../../shared/brain';
import {
  isInstructionFile,
  isShellieTarget,
  isWayTarget,
} from '../../brain/projectGuard';
import { commitMade, type BrainWriter } from '../pages';
import { isWikiPage, KEEPER_LIMITS } from './report';

/** The keeper's file is there and this Shellie cannot read it: a newer Shellie wrote it, or it is damaged. */
export class KeeperUnreadable extends Error {
  constructor() {
    super(
      'The Brain keeper’s file in the brain cannot be read by this Shellie',
    );
  }
}

/**
 * The keeper's file in the brain as it is in the folder now. Empty only when there is none: a file that cannot be
 * read throws, so nothing is ever written over what a newer Shellie keeps there.
 */
export async function readKeeper(brainDir: string): Promise<KeeperFile> {
  let text: string;
  try {
    text = await fs.readFile(path.join(brainDir, KEEPER_FILE), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return emptyKeeper();
    throw new KeeperUnreadable();
  }
  try {
    return KeeperFileSchema.parse(JSON.parse(text));
  } catch {
    throw new KeeperUnreadable();
  }
}

const text = (file: KeeperFile) => `${JSON.stringify(file, null, 2)}\n`;

/**
 * Notes what a run did: the pull requests it read, and its proposal or question if it made one. A proposal that is
 * already there in other words (same section, same source) is not stored again; the pull requests are noted all
 * the same. The file is read inside the brain's git queue, so what a sync brought meanwhile is never written over.
 */
export function noteRun(
  d: BrainWriter,
  brainDir: string,
  o: {
    itemId: number;
    prs: number[];
    /** The keys the record keeps the pull requests under (`keeperPrKey`); their numbers when left out. */
    prKeys?: string[];
    at: string;
    proposal: KeeperProposal | null;
    question?: KeeperQuestion | null;
  },
): Promise<'stored' | 'duplicate' | 'noted'> {
  return commitMade(d, brainDir, async () => {
    const file = await readKeeper(brainDir);
    for (const key of o.prKeys ?? o.prs.map(String))
      file.prs[key] ??= { item: o.itemId, at: o.at };
    const duplicate = o.proposal !== null && isDuplicate(file, o.proposal);
    if (o.proposal && !duplicate) file.proposals.push(o.proposal);
    if (o.question) file.questions.push(o.question);
    return {
      change: {
        files: [{ rel: KEEPER_FILE, text: text(file) }],
        message: BOT_KEEPER_MESSAGE,
      },
      result:
        o.question || (o.proposal && !duplicate)
          ? ('stored' as const)
          : duplicate
            ? ('duplicate' as const)
            : ('noted' as const),
    };
  });
}

/**
 * The page's file when it is safe to write: every folder on the way is a real folder (a link committed in the brain
 * could point anywhere on this disk), and the file, when it is there, is a plain file under exactly that name (on
 * macOS and Windows another case opens the same file, and git would then refuse the commit).
 */
export async function safePage(
  brainDir: string,
  page: string,
): Promise<{ file: string; now: string | null } | null> {
  if (!isWikiPage(page)) return null;
  const parts = page.split('/');
  let dir = brainDir;
  for (const [i, name] of parts.entries()) {
    const last = i === parts.length - 1;
    const names = await fs.readdir(dir).catch(() => null);
    // The folder is not there yet: a new page in a new folder.
    if (names === null)
      return last || i > 0
        ? { file: path.join(brainDir, page), now: null }
        : null;
    if (!names.includes(name)) {
      // Another case of the name is the same file on this disk.
      if (names.some((n) => sameName(n, name))) return null;
      return { file: path.join(brainDir, page), now: null };
    }
    const at = path.join(dir, name);
    const stat = await fs.lstat(at);
    if (last ? !stat.isFile() : !stat.isDirectory()) return null;
    dir = at;
  }
  const file = path.join(brainDir, page);
  return { file, now: await fs.readFile(file, 'utf8') };
}

/** A colleague answers a question, or sets it aside. The first answer stands. */
export function answerQuestion(
  d: BrainWriter,
  brainDir: string,
  o: { id: string; at: string; answer: string | null },
): Promise<'ok' | 'answered'> {
  return commitMade<'ok' | 'answered'>(d, brainDir, async () => {
    const file = await readKeeper(brainDir);
    const q = file.questions.find((x) => x.id === o.id);
    if (!q || q.state !== 'open') return { change: null, result: 'answered' };
    const answer = o.answer?.trim() ?? '';
    q.state = answer ? 'answered' : 'dismissed';
    q.answered = {
      by: d.person.name,
      at: o.at,
      ...(answer ? { answer } : {}),
    };
    return {
      change: {
        files: [{ rel: KEEPER_FILE, text: text(file) }],
        message: BOT_KEEPER_MESSAGE,
      },
      result: 'ok',
    };
  });
}

type AnswerResult =
  | 'ok'
  /** Someone answered it first, or it is not there. */
  | 'answered'
  /** The page changed since the run: the change no longer fits and was not applied. */
  | 'stale';

/**
 * A colleague's answer to a proposal. Accepting writes the page and the answer in one commit, and only while the
 * change still fits the page as it is now. `after` is the text the colleague edited first, when they did. All of it
 * happens inside the brain's git queue, on the folder as it is then.
 */
export function answerProposal(
  d: BrainWriter,
  brainDir: string,
  o: {
    id: string;
    accept: boolean;
    at: string;
    reason?: string;
    after?: string;
  },
): Promise<AnswerResult> {
  return commitMade<AnswerResult>(d, brainDir, async () => {
    const none = (result: AnswerResult) => ({ change: null, result });
    const file = await readKeeper(brainDir);
    const p = file.proposals.find((x) => x.id === o.id);
    if (!p || p.state !== 'open') return none('answered');
    const answered = {
      by: d.person.name,
      at: o.at,
      ...(o.reason?.trim() ? { reason: o.reason.trim() } : {}),
    };
    if (!o.accept) {
      p.state = 'declined';
      p.answered = answered;
      return {
        change: {
          files: [{ rel: KEEPER_FILE, text: text(file) }],
          // The page's name comes from the file, perhaps from a colleague's computer: only a real one is said.
          message: isWikiPage(p.page)
            ? keeperDeclinedMessage(p.page, p.itemId)
            : BOT_KEEPER_MESSAGE,
        },
        result: 'ok',
      };
    }
    // Checked again here: what is in the file (it may have come from a colleague's computer) is trusted no more
    // than what an agent handed back.
    const after = o.after?.trim() ? o.after : p.after;
    if (
      after.length > KEEPER_LIMITS.after ||
      p.before.length > KEEPER_LIMITS.before
    )
      return none('stale');
    const page = await safePage(brainDir, p.page);
    if (!page) return none('stale');
    const applied = applyProposal(page.now, { before: p.before, after });
    if (applied === 'stale') return none('stale');
    // Shellie's own pages, by path or by the type before or after the change: never applied, whoever proposed it.
    if (isShellieTarget(p.page, page.now, applied.text))
      throw new Error(SHELLIE_PAGES_REFUSAL);
    if (isWayTarget(p.page, page.now, applied.text))
      throw new Error(WAYS_REFUSAL);
    if (isInstructionFile(p.page)) throw new Error(PAGE_NAME_REFUSAL);
    p.state = 'accepted';
    p.after = after;
    p.answered = answered;
    return {
      change: {
        files: [
          { rel: p.page, text: applied.text },
          { rel: KEEPER_FILE, text: text(file) },
        ],
        message: keeperAcceptedMessage(p.page, p.itemId),
      },
      result: 'ok',
    };
  });
}
