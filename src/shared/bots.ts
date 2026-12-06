import { z } from 'zod';
import {
  BRAIN_AGENT_LABELS,
  isBrainModel,
  isOpencodeModel,
  type BrainAgent,
  type BrainModel,
} from './brain';
import { DreamLimitSchema, type DreamLimit } from './dreams';

/** The title every bot session carries, so its usage is counted apart from tasks, brain jobs and dreams. */
export const BOT_JOB_TITLE = 'Shellie bot';
/** The last line of a triage comment; also how Shellie knows a comment as a bot's. */
export const BOT_SIGNATURE = 'Triage, by Shellie';

export type BotKind = 'triage' | 'keeper';

const TRIAGE_JOB = `Rate every new work item so the team can pick it up without reading everything first.

Say how big it is: S is a few hours in one place, M is a day or two or touches a few places, L is more than that or needs a plan first.

Say how risky it is: low when a mistake is easy to see and to undo, medium when it touches something customers use every day, high when it touches money, data that cannot be restored, security or a deadline.

Say what the brain knows about it: decisions already taken, things that were tried, what the customer was promised. If the brain says nothing, say "nothing".

Say where it lives in the code, by file. Only name a file you opened.

Say which other work items are close to it, and why.

Say what is missing before someone can start. If nothing is missing, say "nothing".

Write plainly and briefly. Do not guess: leave out what you cannot point at.`;

const KEEPER_JOB = `When a work item is closed, see whether the brain should learn something from it.

Read what was asked, what was said in the comments and what the merged pull requests changed. Work out what was decided or learned: a rule, a promise to the customer, a way of working, a reason something was not done.

Find the brain pages about that area and compare. If the brain already says it, there is nothing to do. If a page says something that is no longer true, or misses something a colleague would need next time, propose one change to that one place.

If the item raises a question nobody answered and the brain cannot answer either, ask that one question.

Propose little: one passage, in the page's own words and tone. Do not guess: leave out what you cannot point at.`;

/**
 * The crew: a little worker from the sea per kind of bot, drawn once (`assets/ART.md`). A kind names one; the ones
 * no kind uses yet wait for theirs.
 */
export const BOT_CREATURES = [
  'octopus',
  'puffer',
  'angler',
  'jelly',
  'snail',
  'shrimp',
  'crab',
  'seahorse',
] as const;
export type BotCreature = (typeof BOT_CREATURES)[number];

/**
 * The kinds of bot this Shellie knows. The kind, never the page, fixes when a bot runs, what it may read and what it
 * may write: a colleague can reword a job, but cannot give a bot more reach by editing a page.
 */
export const BOT_KINDS: Record<
  BotKind,
  {
    name: string;
    trigger: 'new-work-item' | 'closed-work-item';
    reads: readonly ('brain' | 'repos' | 'work-items' | 'pull-requests')[];
    writes: readonly ('comment' | 'tags' | 'proposal' | 'question')[];
    defaultJob: string;
    /** The sea creature that is this kind's face (`assets/bots/<name>.png`). */
    creature: BotCreature;
  }
> = {
  triage: {
    name: 'Triage',
    trigger: 'new-work-item',
    reads: ['brain', 'repos', 'work-items'],
    writes: ['comment', 'tags'],
    defaultJob: TRIAGE_JOB,
    // Many arms, a tag in each.
    creature: 'octopus',
  },
  keeper: {
    name: 'Brain keeper',
    trigger: 'closed-work-item',
    reads: ['brain', 'repos', 'work-items', 'pull-requests'],
    writes: ['proposal', 'question', 'tags'],
    defaultJob: KEEPER_JOB,
    // Slow and careful, and it leaves a trail.
    creature: 'snail',
  },
};

/** What a colleague accepts when they let a bot run in their name: it changes when the kind or what it may write does, not when the job text does. */
export function botGrant(kind: BotKind): string {
  return `${kind}:${BOT_KINDS[kind].writes.join(',')}`;
}

export const BOT_ID = /^[a-z][a-z0-9-]{0,39}$/;

/** A bot as its page in the brain (`bots/<id>.md`) defines it. */
export type BotPage = {
  id: string;
  name: string;
  kind: BotKind;
  /** ISO UTC. Work items created before it are never the bot's. */
  since: string;
  /** The job, in the team's own words. */
  job: string;
};
export type BotPageRead =
  | { ok: true; bot: BotPage }
  | { ok: false; id: string; reason: 'unreadable' | 'newer-shellie' };

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function parseBotPage(id: string, markdown: string): BotPageRead {
  const bad: BotPageRead = { ok: false, id, reason: 'unreadable' };
  if (!BOT_ID.test(id)) return bad;
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(
    markdown.replaceAll('\r\n', '\n'),
  );
  if (!m) return bad;
  const head: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) head[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  const job = m[2].trim();
  const since = head.since ?? '';
  if (!head.name || !head.kind || !job || !ISO_TIME.test(since)) return bad;
  const at = new Date(since);
  if (Number.isNaN(at.getTime())) return bad;
  if (!Object.hasOwn(BOT_KINDS, head.kind))
    return { ok: false, id, reason: 'newer-shellie' };
  return {
    ok: true,
    bot: {
      id,
      name: head.name,
      kind: head.kind as BotKind,
      since: at.toISOString(),
      job,
    },
  };
}

export function renderBotPage(b: BotPage): string {
  return `---\nname: ${oneLine(b.name)}\nkind: ${b.kind}\nsince: ${b.since}\n---\n\n${b.job.trim()}\n`;
}

/**
 * The agent and model a colleague's computer runs bots with, as one string in `BotsSettings.model`: an OpenCode
 * `provider/model`, or `claude-code:<sonnet|opus|haiku>` for Claude Code. One string, so "tested" stays one comparison.
 */
export type BotAgent = BrainAgent;
export const BOT_AGENTS: BotAgent[] = ['claude', 'opencode'];
export const BOT_AGENT_LABELS = BRAIN_AGENT_LABELS;
const CLAUDE_BOT = 'claude-code:';
/** Claude Code's models as bot model strings, in the order a person is offered them. */
export const CLAUDE_BOT_MODELS: string[] = (
  ['sonnet', 'opus', 'haiku'] satisfies BrainModel[]
).map((m) => `${CLAUDE_BOT}${m}`);
/** Claude Code's model of a bot model string; null when it is an OpenCode one (or names no model Claude Code has). */
export function claudeModelOf(model: string | null): BrainModel | null {
  if (!model?.startsWith(CLAUDE_BOT)) return null;
  const m = model.slice(CLAUDE_BOT.length);
  return isBrainModel(m) ? m : null;
}
export const botAgentOf = (model: string | null): BotAgent =>
  model?.startsWith(CLAUDE_BOT) ? 'claude' : 'opencode';
/** A model a bot can run with: a Claude Code one or an OpenCode `provider/model`. */
export const isBotModel = (model: string): boolean =>
  botAgentOf(model) === 'claude'
    ? claudeModelOf(model) !== null
    : isOpencodeModel(model);
/** The model without its agent: "Sonnet", or OpenCode's own `provider/model`. */
export function botModelName(model: string): string {
  const c = claudeModelOf(model);
  return c ? `${c[0].toUpperCase()}${c.slice(1)}` : model;
}
/** The model as a person reads it: "Claude Code · Sonnet", or OpenCode's own `provider/model`. */
export const botModelLabel = (model: string): string =>
  botAgentOf(model) === 'claude'
    ? claudeModelOf(model)
      ? `${BOT_AGENT_LABELS.claude} · ${botModelName(model)}`
      : BOT_AGENT_LABELS.claude
    : model;

export const BotsSettingsSchema = z.object({
  /** Only `bot:switchOn` sets this, after the colleague's tick. */
  enabled: z.boolean().default(false),
  paused: z.boolean().default(false),
  /** Bots switched off on this computer. */
  off: z.array(z.string()).default([]),
  model: z.string().nullable().default(null),
  testedModel: z.string().nullable().default(null),
  limit: DreamLimitSchema.default({ kind: 'tokens', perDay: 500_000 }),
  when: z.enum(['agents-idle', 'open']).default('agents-idle'),
  mainsOnly: z.boolean().default(true),
  /** Bot id to the grant (`botGrant`) the colleague accepted for it. */
  accepted: z.record(z.string(), z.string()).default({}),
});
export type BotsSettings = z.infer<typeof BotsSettingsSchema>;
export type BotLimit = DreamLimit;

export const BotsAllSchema = z
  .object({ projects: z.record(z.string(), BotsSettingsSchema).default({}) })
  .default({ projects: {} });
export type BotsAll = z.infer<typeof BotsAllSchema>;

export const defaultBots = (): BotsSettings => BotsSettingsSchema.parse({});
export const defaultBotsAll = (): BotsAll => ({ projects: {} });
export const botsOf = (all: BotsAll, connectionId: string): BotsSettings =>
  all.projects[connectionId] ?? defaultBots();

/** The bots that wait for the colleague's tick before this computer runs them: new ones, and ones that may write more than was accepted. */
export function waitingForTick(s: BotsSettings, bots: BotPage[]): BotPage[] {
  return bots.filter(
    (b) => !s.off.includes(b.id) && s.accepted[b.id] !== botGrant(b.kind),
  );
}

/** What the agent hands back. Every line is checked against what it could really have read before anything is posted. */
export const BotReportSchema = z.object({
  size: z.enum(['s', 'm', 'l']),
  risk: z.enum(['low', 'medium', 'high']),
  summary: z.string(),
  brain: z.array(z.object({ page: z.string(), says: z.string() })).default([]),
  code: z
    .array(
      z.object({
        repo: z.string(),
        file: z.string(),
        lines: z.tuple([z.number().int(), z.number().int()]).optional(),
        says: z.string(),
      }),
    )
    .default([]),
  closeTo: z
    .array(z.object({ id: z.number().int(), why: z.string() }))
    .default([]),
  missing: z.array(z.string()).default([]),
});
export type BotReport = z.infer<typeof BotReportSchema>;
