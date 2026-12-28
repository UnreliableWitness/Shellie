import { z } from 'zod';
import {
  BOT_CREATURES,
  BOT_READS,
  BOT_STARTS,
  BOT_WRITES,
  botGrant,
  checkBlocks,
  type BotBlocks,
} from './bots';

/** The longest ask `bot:ask` takes, and the longest quote sent with one. */
export const BOT_ASK_MAX = 2000;
export const BOT_QUOTE_MAX = 400;
export const BOT_NAME_MAX = 60;
/** Azure DevOps cuts a comment far above this; a job text has no need of more. */
export const BOT_JOB_MAX = 20_000;
/** How many asks are kept per bot on a computer. */
export const BOT_ASKS_KEPT = 20;

const BlocksSchema = z.object({
  starts: z.enum(BOT_STARTS),
  reads: z.array(z.enum(BOT_READS)),
  writes: z.array(
    z.enum([...BOT_WRITES, 'proposal', 'question', 'pull-request', 'finding']),
  ),
  tags: z.array(z.string()),
  creature: z.enum(BOT_CREATURES),
});
const TextSchema = z.object({
  name: z.string(),
  job: z.string(),
  /** What the bot is made of: there for a bot made of blocks, whose asks may change it. */
  blocks: BlocksSchema.optional(),
});
/** What an ask can change of a bot. */
export type BotText = z.infer<typeof TextSchema>;

/** What an edit made by hand on a bot's form is called among the asks. */
export const HAND_EDIT = 'Edited by hand';
/**
 * A bot's text as a form sends it (`bot:draftEdit`): the menu's values only, within Shellie's limits. It may still
 * be unfinished (no name yet, tags not named): what runs or joins the crew is checked again where that happens.
 */
export const EditedTextSchema = z.object({
  name: z.string().max(200),
  job: z.string().max(BOT_JOB_MAX),
  blocks: z
    .object({
      starts: z.enum(BOT_STARTS),
      reads: z.array(z.enum(BOT_READS)).max(BOT_READS.length),
      writes: z.array(z.enum(BOT_WRITES)).max(BOT_WRITES.length),
      tags: z.array(z.string().max(60)).max(40),
      creature: z.enum(BOT_CREATURES),
    })
    .optional(),
});

const AskRowSchema = z.object({
  id: z.string(),
  /** ISO UTC. */
  at: z.string(),
  ask: z.string(),
  quote: z.string().nullable(),
  outcome: z.enum(['changed', 'answer', 'failed', 'stopped']),
  /** The agent's note or answer; a failure's reason. */
  note: z.string(),
  /** The bot before and after this ask. Only when `changed`. */
  before: TextSchema.optional(),
  after: TextSchema.optional(),
  /** An edit made by hand on the bot's form, not an ask to the agent. */
  hand: z.boolean().optional(),
  /** Taken back with Undo. */
  undone: z.boolean().optional(),
  /** Part of a draft that was saved for the team: it cannot be taken back any more. */
  saved: z.boolean().optional(),
  /** Taken back, and the bot was changed again since: it can no longer be put back. */
  spent: z.boolean().optional(),
  tookMs: z.number().nullable(),
});
/** One ask a colleague made about a bot on its page (`bot:ask`) and what came of it. */
export type BotAskRow = z.infer<typeof AskRowSchema>;

export const BotDraftSchema = z.object({
  /** The bot as the asks left it, not saved for the team yet; null when there is no draft, only what was asked. */
  text: TextSchema.nullable(),
  /**
   * The bot's page as it was when the draft began. The asks kept are only the newest, so this, not the oldest
   * row, is what tells that the team changed the page since, and that taking a change back ends the draft.
   */
  base: TextSchema.nullable().default(null),
  asks: z.array(AskRowSchema),
});
/** A bot's draft on this computer: nothing of it is in the brain until it is saved for the team. */
export type BotDraft = z.infer<typeof BotDraftSchema>;
export const noDraft = (): BotDraft => ({ text: null, base: null, asks: [] });

const made = (b: BotBlocks | undefined): string =>
  b ? `${botGrant({ kind: 'custom', blocks: b })}|${b.creature}` : '';
export const sameText = (a: BotText, b: BotText): boolean =>
  a.name === b.name && a.job === b.job && made(a.blocks) === made(b.blocks);

/**
 * What saving a draft writes, and so what the page marks: each part (name, job, face, the other blocks) is the
 * draft's where the draft changed it from its base, else the page's as it is now. A part both changed is the
 * draft's. A draft with no base is written as it is.
 */
export function savedText(
  base: BotText | null,
  draft: BotText,
  page: BotText,
): BotText {
  const mine = <T>(of: (t: BotText) => T): T =>
    base === null || of(draft) !== of(base) ? of(draft) : of(page);
  const name = mine((t) => t.name);
  const job = mine((t) => t.job);
  if (!draft.blocks || !page.blocks)
    return { name, job, ...(page.blocks ? { blocks: page.blocks } : {}) };
  const grant = (t: BotText) =>
    t.blocks ? botGrant({ kind: 'custom', blocks: t.blocks }) : '';
  const rest =
    base === null || grant(draft) !== grant(base) ? draft.blocks : page.blocks;
  return {
    name,
    job,
    blocks: {
      ...rest,
      creature: mine((t) => t.blocks?.creature) ?? rest.creature,
    },
  };
}

export type AskReply =
  | { ok: true; kind: 'changed'; text: BotText; note: string }
  | { ok: true; kind: 'answer'; note: string }
  | { ok: false; reason: string };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const NOTE_MAX = 2000;

/** Whether an object an agent said is an ask's reply, and not something else it happened to print. */
export const isAskReply = (r: Record<string, unknown>): boolean =>
  typeof r.job === 'string' || typeof r.answer === 'string';

export const UNRUNNABLE = 'The agent made a bot Shellie cannot run';

/**
 * What an ask's agent handed back, checked: a whole new name and job (and, for a bot made of blocks, its blocks),
 * or an answer. Nothing of it is trusted
 * beyond being text: the limits are Shellie's, and a reply that changes nothing is an answer (there is nothing
 * to take back).
 */
export function checkAskReply(
  raw: unknown,
  now: BotText,
  /** The bot's id: what its blocks are checked under, when it is made of blocks. */
  id = '',
): AskReply {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    return { ok: false, reason: 'The agent handed back nothing readable' };
  const r = raw as Record<string, unknown>;
  if (typeof r.job !== 'string') {
    const answer = str(r.answer);
    return answer
      ? { ok: true, kind: 'answer', note: answer.slice(0, NOTE_MAX) }
      : { ok: false, reason: 'The agent handed back nothing readable' };
  }
  const job = r.job.replaceAll('\r\n', '\n').trim();
  if (job === '')
    return { ok: false, reason: 'The agent handed back an empty job' };
  if (job.length > BOT_JOB_MAX)
    return { ok: false, reason: 'The agent’s job is too long' };
  const name =
    str(r.name).replace(/\s+/g, ' ').slice(0, BOT_NAME_MAX).trim() || now.name;
  // Only a bot that is being made has no name to keep.
  if (name === '')
    return { ok: false, reason: 'The agent gave the bot no name' };
  const note = (str(r.note) || str(r.answer)).slice(0, NOTE_MAX);
  let text: BotText = { name, job };
  if (now.blocks) {
    // A part the agent left out stays as it is. What it names goes through the menu's rules like any page.
    const b = now.blocks;
    const writes = r.writes ?? b.writes;
    const tagging = Array.isArray(writes) && writes.includes('tags');
    const checked = checkBlocks(id, {
      starts: r.starts ?? b.starts,
      reads: r.reads ?? b.reads,
      writes: r.writes ?? b.writes,
      // A bot that stops writing tags has none, said or not.
      tags: r.tags ?? (tagging ? b.tags : []),
      // The face is not an ask's to change.
      creature: b.creature,
    });
    if (!checked.ok)
      return { ok: false, reason: `${UNRUNNABLE}: ${checked.why}` };
    text = { ...text, blocks: checked.blocks };
  }
  if (sameText(text, now))
    return { ok: true, kind: 'answer', note: note || 'Nothing was changed.' };
  return { ok: true, kind: 'changed', text, note };
}

const stands = (a: BotAskRow) => a.outcome === 'changed' && !a.undone;

/** The change Undo takes back: the newest that stands and is not saved for the team; -1 when there is none. */
export const undoAt = (asks: BotAskRow[]): number => {
  const at = asks.findLastIndex(stands);
  return at !== -1 && !asks[at].saved && asks[at].before ? at : -1;
};

/** What was taken back can no longer be put back: the bot was changed again, on another text than it stood on. */
export const spend = (asks: BotAskRow[]): BotAskRow[] =>
  asks.map((a) => (a.undone && !a.spent ? { ...a, spent: true } : a));

/**
 * The change Redo puts back: the oldest that was taken back after the newest change that stands; -1 when there is
 * none. Once the bot is changed again, what was taken back before can no longer be put back.
 */
export const redoAt = (asks: BotAskRow[]): number => {
  const from = asks.findLastIndex(stands) + 1;
  const at = asks.findIndex(
    (a, i) =>
      i >= from &&
      a.outcome === 'changed' &&
      !!a.undone &&
      !a.saved &&
      !a.spent,
  );
  return at !== -1 && asks[at].after ? at : -1;
};
