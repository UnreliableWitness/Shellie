import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applyProposal,
  isDuplicate,
  KEEPER_FILE,
  keeperOf,
  type KeeperFile,
  type KeeperProposal,
  type KeeperQuestion,
} from '../../../shared/botKeeper';
import {
  BOT_COMMIT_PREFIX,
  BOT_KEEPER_MESSAGE,
} from '../../brain/brainCommits';
import { commitFiles, type BrainWriter } from '../pages';
import { isWikiPage } from './report';

/** The keeper's file in the brain as it is in the folder now; empty when there is none or it cannot be read. */
export async function readKeeper(brainDir: string): Promise<KeeperFile> {
  try {
    return keeperOf(
      JSON.parse(await fs.readFile(path.join(brainDir, KEEPER_FILE), 'utf8')),
    );
  } catch {
    return keeperOf(null);
  }
}

const text = (file: KeeperFile) => `${JSON.stringify(file, null, 2)}\n`;

/**
 * Notes what a run did: the pull requests it read, and its proposal or question if it made one. A proposal that is already
 * there in other words (same section, same source) is not stored again; the pull requests are noted all the same.
 */
export async function noteRun(
  d: BrainWriter,
  brainDir: string,
  o: {
    itemId: number;
    prs: number[];
    at: string;
    proposal: KeeperProposal | null;
    question?: KeeperQuestion | null;
  },
): Promise<'stored' | 'duplicate' | 'noted'> {
  const file = await readKeeper(brainDir);
  for (const id of o.prs) file.prs[String(id)] ??= { item: o.itemId, at: o.at };
  const duplicate = o.proposal !== null && isDuplicate(file, o.proposal);
  if (o.proposal && !duplicate) file.proposals.push(o.proposal);
  if (o.question) file.questions.push(o.question);
  await commitFiles(
    d,
    brainDir,
    [{ rel: KEEPER_FILE, text: text(file) }],
    BOT_KEEPER_MESSAGE,
  );
  if (o.question) return 'stored';
  return o.proposal === null ? 'noted' : duplicate ? 'duplicate' : 'stored';
}

export type AnswerResult =
  | 'ok'
  /** Someone answered it first, or it is not there. */
  | 'answered'
  /** The page changed since the run: the change no longer fits and was not applied. */
  | 'stale';

/**
 * A colleague's answer to a proposal. Accepting writes the page and the answer in one commit, and only while the
 * change still fits the page as it is now. `after` is the text the colleague edited first, when they did.
 */
export async function answerProposal(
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
  const file = await readKeeper(brainDir);
  const p = file.proposals.find((x) => x.id === o.id);
  if (!p || p.state !== 'open') return 'answered';
  const answered = {
    by: d.person.name,
    at: o.at,
    ...(o.reason?.trim() ? { reason: o.reason.trim() } : {}),
  };
  if (!o.accept) {
    p.state = 'declined';
    p.answered = answered;
    await commitFiles(
      d,
      brainDir,
      [{ rel: KEEPER_FILE, text: text(file) }],
      BOT_KEEPER_MESSAGE,
    );
    return 'ok';
  }
  // The page is checked again here: what is in the file is not trusted more than what an agent handed back.
  if (!isWikiPage(p.page)) return 'stale';
  const after = o.after?.trim() ? o.after : p.after;
  const now = await fs
    .readFile(path.join(brainDir, p.page), 'utf8')
    .catch(() => null);
  const applied = applyProposal(now, { before: p.before, after });
  if (applied === 'stale') return 'stale';
  p.state = 'accepted';
  p.after = after;
  p.answered = answered;
  await commitFiles(
    d,
    brainDir,
    [
      { rel: p.page, text: applied.text },
      { rel: KEEPER_FILE, text: text(file) },
    ],
    `${BOT_COMMIT_PREFIX}keeper, ${p.page} from #${p.itemId}`,
  );
  return 'ok';
}
