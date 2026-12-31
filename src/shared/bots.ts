import { OpensSchema } from './botRecord';
import { oneLine } from './text';
import { z } from 'zod';
import { botAgentOf, isOpencodeBot } from './agentModel';
import { dayLimit, type DayLimit } from './dayLimit';
import { DreamLimitSchema, type DreamLimit } from './dreams';

export * from './agentModel';

/** The title every bot session carries, so its usage is counted apart from tasks, brain jobs and dreams. */
export const BOT_JOB_TITLE = 'Shellie bot';
/** The last line of a triage comment; also how Shellie knows a comment as a bot's. */
export const BOT_SIGNATURE = 'Triage, by Shellie';

/**
 * `triage`, `keeper`, `implementer` and `auditor` are the bots Shellie brought itself: what they start on, read and
 * write is fixed here.
 * `custom` is a bot whose page names its own blocks from the menu below.
 */
export type BotKind =
  | 'triage'
  | 'keeper'
  | 'implementer'
  | 'auditor'
  | 'custom';
export type FixedKind = Exclude<BotKind, 'custom'>;

/** The menu a bot is made from. A value that is not on it makes a page "made by a newer Shellie". */
export const BOT_STARTS = [
  'new-work-item',
  'closed-work-item',
  'pull-request',
  'merged-pull-request',
  'failed-build',
  /** The Implementer's alone: no custom bot may name it. */
  'triaged-work-item',
  /** The Security auditor's alone: it starts when it is due, not on anything in the tracker. */
  'schedule',
] as const;
export type BotStart = (typeof BOT_STARTS)[number];
export const BOT_READS = [
  'brain',
  'repos',
  'work-items',
  'pull-requests',
  'build-log',
  'wiki',
] as const;
export type BotRead = (typeof BOT_READS)[number];
/**
 * What a custom bot may write. (`proposal` and `question` are the Brain keeper's alone, for now, and `pull-request` the
 * Implementer's: what it builds, which a person opens as a pull request. `finding` is the Security auditor's: a weak
 * spot, kept on the computer that found it.)
 */
export const BOT_WRITES = [
  'comment',
  'tags',
  'pr-comment',
  'fix',
  'wiki',
] as const;
export type BotWrite =
  | (typeof BOT_WRITES)[number]
  | 'proposal'
  | 'question'
  | 'pull-request'
  | 'finding';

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

const IMPLEMENTER_JOB = `Work as a senior developer of this team on a small, low-risk bug or task.

Read the brain and the code before asking anybody.

Ask only when two readings would give different software and nothing at hand settles it.

Name what "done" means as things a person or a test can check.

Keep to what the item asks. Do not guess: leave out what you cannot point at.`;

/** The Security auditor's name in the brain and in the cost ledger. */
export const AUDITOR_ID = 'security-auditor';
const AUDITOR_JOB = `Look at this project as a careful security engineer would.

Look for what is generally known to go wrong: who can sign in and who may do what, what comes in from outside and is trusted, secrets, personal data, encryption, what is logged, and unsafe settings.

Look also for where the code does not do what the brain says: a promise to the customer, a rule, a decision. Name the page.

Report only what you can point at in the code and can say how it would go wrong. What the brain says is on purpose is not a finding. Leave out general advice, taste, and old packages: other tools watch those.

Finding nothing is a fine answer.`;

/**
 * The bots' faces: a symbol of the job per kind of bot (`assets/ART.md`). The first eight keep the names of the sea
 * creatures they were until 2026-12-29: a bot's page in the brain says them, and a colleague's older Shellie reads that
 * page too. The rest are for bots people make, which have no job of their own to show.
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
  'markup',
  'lambda',
  'binary',
  'loop',
] as const;
export type BotCreature = (typeof BOT_CREATURES)[number];
/** What a face shows, in words for the screen: the names above are only for the page. */
export const FACE_NAMES: Record<BotCreature, string> = {
  octopus: 'Decision tree',
  puffer: 'Braces',
  angler: 'Shield',
  jelly: 'Terminal',
  snail: 'Knowledge graph',
  shrimp: 'Bug',
  crab: 'Pull request',
  seahorse: 'Page',
  markup: 'Code tag',
  lambda: 'Lambda',
  binary: 'Zero and one',
  loop: 'Loop',
};
/** The faces that say no job: a bot someone makes gets one of these first. */
const PLAIN_FACES: readonly BotCreature[] = [
  'markup',
  'lambda',
  'binary',
  'loop',
];

/**
 * The kinds of bot this Shellie knows. The kind, never the page, fixes when a bot runs, what it may read and what it
 * may write: a colleague can reword a job, but cannot give a bot more reach by editing a page.
 */
export const BOT_KINDS: Record<
  FixedKind,
  {
    name: string;
    trigger: BotStart;
    reads: readonly BotRead[];
    writes: readonly BotWrite[];
    defaultJob: string;
    /** This kind's face (`assets/bots/<name>.svg`). */
    creature: BotCreature;
  }
> = {
  triage: {
    name: 'Triage',
    trigger: 'new-work-item',
    reads: ['brain', 'repos', 'work-items'],
    writes: ['comment', 'tags'],
    defaultJob: TRIAGE_JOB,
    creature: 'octopus',
  },
  keeper: {
    name: 'Brain keeper',
    trigger: 'closed-work-item',
    reads: ['brain', 'repos', 'work-items', 'pull-requests'],
    writes: ['proposal', 'question', 'tags'],
    defaultJob: KEEPER_JOB,
    creature: 'snail',
  },
  implementer: {
    name: 'Implementer',
    trigger: 'triaged-work-item',
    reads: ['brain', 'repos', 'work-items'],
    writes: ['comment', 'tags', 'pull-request'],
    defaultJob: IMPLEMENTER_JOB,
    creature: 'jelly',
  },
  auditor: {
    name: 'Security auditor',
    trigger: 'schedule',
    reads: ['brain', 'repos'],
    writes: ['finding'],
    defaultJob: AUDITOR_JOB,
    creature: 'angler',
  },
};

/**
 * A bot in shadow takes no lock in Azure DevOps (it writes nothing there), so every computer would run the same
 * work: on one computer it runs at most this many times a day, and never twice on the same target.
 */
export const SHADOW_PER_DAY = 5;
/** How a page says its bot is in shadow: this as its `kind`, its real kind under `SHADOW_OF`. */
const SHADOW_KIND = 'shadow';
const SHADOW_OF = 'shadow-of';

export const BOT_ID = /^[a-z][a-z0-9-]{0,39}$/;
/** A custom bot's id is in its lock tags (`<id>-checking`), so it stays short enough to read there. */
const CUSTOM_ID_MAX = 20;
export const BOT_TAGS_MAX = 12;
const BOT_TAG = /^[a-z0-9][a-z0-9-]{0,29}$/;
/**
 * Tags no bot may be given as its own: the locks of any bot (`…-checking`, its mark, `…-checked`,
 * `…-check-failed`), and what Triage, the Brain keeper and the Implementer write.
 */
const TAKEN_TAG =
  /^(triag.*|brain-check.*|implementer-.*|size-.*|risk-.*|.*-checking(-[0-9a-f]{6})?|.*-checked|.*-check-failed)$/;

/** `brain-checking` and its two sisters are the Brain keeper's: no custom bot is called `brain`, nor `implementer`. */
const TAKEN_ID = /^(brain|implementer|triag.*)$/;

/** The bot that is being made on a computer and is not in the brain yet: where its draft is kept. No page has this id. */
export const NEW_BOT = '+new';

/** The name of a bot that is no longer in the brain, as a run of it says: the one it ran under, else a ready-made bot's. */
export const removedBotName = (run: {
  botId: string;
  botName?: string;
}): string => run.botName ?? readyBot(run.botId)?.name ?? 'A removed bot';

/**
 * The id a new bot gets from its name: lower-case letters, digits and dashes, short enough for its lock tags, and
 * no other bot's. "Pull request reviewer" gives `pull-request-reviewe`; taken, it ends in `-2`.
 */
export function newBotId(name: string, taken: readonly string[]): string {
  const cut = (id: string, max: number) => id.slice(0, max).replace(/-+$/, '');
  const plain = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '');
  // A name that begins or ends like another bot's mark ("Triage helper", "Late checked") cannot be an id as it is.
  const marked = (id: string) => TAKEN_TAG.test(id) || TAKEN_ID.test(id);
  const slug =
    [plain, `bot-${plain}`, `${plain}-bot`]
      .map((id) => cut(id, CUSTOM_ID_MAX))
      .find(
        (id) => id !== '' && id !== 'bot-' && !marked(id) && !marked(`${id}-2`),
      ) ?? 'bot';
  if (!taken.includes(slug)) return slug;
  for (let n = 2; n < 1000; n += 1) {
    const end = `-${n}`;
    const id = `${cut(slug, CUSTOM_ID_MAX - end.length)}${end}`;
    if (!taken.includes(id) && !marked(id)) return id;
  }
  throw new Error('No id is free for this bot');
}

/** What a bot is before anyone said what it should do: the least a bot can be, with a face no bot of the project has. */
export function starterBlocks(used: readonly BotCreature[]): BotBlocks {
  return {
    starts: 'new-work-item',
    reads: ['work-items'],
    writes: ['comment'],
    tags: [],
    creature:
      [...PLAIN_FACES, ...BOT_CREATURES].find((c) => !used.includes(c)) ??
      PLAIN_FACES[0],
  };
}

/** What a bot is made of: when it starts, what it may read and write, the tags it may set, and its face. */
export type BotBlocks = {
  starts: BotStart;
  reads: BotRead[];
  writes: BotWrite[];
  /** The tags the bot may put on a work item, when it writes tags. */
  tags: string[];
  creature: BotCreature;
};

/** A bot as its page in the brain (`bots/<id>.md`) defines it. */
export type BotPage = {
  id: string;
  name: string;
  kind: BotKind;
  /** ISO UTC. Work items created before it are never the bot's. */
  since: string;
  /** The job, in the team's own words. */
  job: string;
  /** The bot's own blocks: there exactly when the kind is `custom`. */
  blocks?: BotBlocks;
  /**
   * In shadow: it runs on real work as usual and posts nothing; each run is kept as a try a person can read and
   * post. On the page so the whole team agrees; left out, the bot is live.
   */
  shadow?: boolean;
  /**
   * The one computer that runs it, which only the Security auditor has: what it finds stays there, so two computers
   * would each keep half. On the page so the team sees who it is.
   */
  runner?: { installId: string; name: string };
};
export type BotPageRead =
  | { ok: true; bot: BotPage }
  | { ok: false; id: string; reason: 'unreadable' | 'newer-shellie' };

/** Whether this computer may run the bot, as far as its page says: the Security auditor runs on one only. */
export const runsOn = (
  b: Pick<BotPage, 'kind' | 'runner'>,
  installId: string,
): boolean => b.kind !== 'auditor' || b.runner?.installId === installId;
/**
 * Whether the bot goes off with the others when Shellie switches a project's bots off here. Not the Security auditor:
 * what the others fail on, as a refused token, it does without.
 */
export const goesOffWithOthers = (b: Pick<BotPage, 'kind'>): boolean =>
  b.kind !== 'auditor';
/** Why a person can do nothing with it here, of a bot this computer does not run (`runsOn`). */
export const notHere = (b: Pick<BotPage, 'runner'>): string =>
  b.runner
    ? `It runs on ${b.runner.name}’s computer.`
    : 'It runs on no computer yet.';

/** A bot's blocks, whichever kind it is: its page's, or what Shellie fixed for Triage and the Brain keeper. */
export function blocksOf(bot: Pick<BotPage, 'kind' | 'blocks'>): BotBlocks {
  if (bot.kind === 'custom') {
    if (!bot.blocks) throw new Error('A custom bot without blocks');
    return bot.blocks;
  }
  const k = BOT_KINDS[bot.kind];
  return {
    starts: k.trigger,
    reads: [...k.reads],
    writes: [...k.writes],
    tags: [],
    creature: k.creature,
  };
}

const sorted = (list: readonly string[]) => [...list].sort().join(',');

/**
 * What a colleague accepts when they let a bot run in their name. It changes when the bot starts on something else
 * or may read, write or tag more or other things; never when its name, job or face does. Triage's and the Brain
 * keeper's are the texts they always were, so nobody ticks again for them. `model`: what the bot runs with here. The
 * Implementer promises less with OpenCode than with Claude Code, so an OK to build with it is one of its own.
 */
export function botGrant(
  of: FixedKind | Pick<BotPage, 'kind' | 'blocks'>,
  model: string | null = null,
): string {
  const bot = typeof of === 'string' ? { kind: of } : of;
  if (bot.kind === 'implementer' && isOpencodeBot(model))
    return `${botGrant('implementer')}|opencode`;
  if (bot.kind === 'implementer') return `${GRANT_BEFORE_SERVERS}|servers`;
  if (bot.kind !== 'custom')
    return `${bot.kind}:${BOT_KINDS[bot.kind].writes.join(',')}`;
  const b = blocksOf(bot);
  return `custom:${b.starts}|${sorted(b.reads)}|${sorted(b.writes)}|${sorted(b.tags)}`;
}

/** What a colleague accepted of the Implementer before it could build: it still checks and asks on it, and builds nothing. */
export const GRANT_BEFORE_BUILDS = 'implementer:comment,tags';

/** What a colleague accepted when it could build and was told to stay in its repositories: it builds on a new OK only. */
export const GRANT_BEFORE_SYSTEMS = `implementer:${BOT_KINDS.implementer.writes.join(',')}`;

/** What a colleague accepted when it used other systems, and not yet the MCP servers of their own sessions. */
export const GRANT_BEFORE_SERVERS = `${GRANT_BEFORE_SYSTEMS}|systems`;

/** The older OKs on which the Implementer still checks and asks. */
const EARLIER_GRANTS: readonly string[] = [
  GRANT_BEFORE_BUILDS,
  GRANT_BEFORE_SYSTEMS,
  `${GRANT_BEFORE_SYSTEMS}|opencode`,
  GRANT_BEFORE_SERVERS,
  `${GRANT_BEFORE_SERVERS}|opencode`,
];

/**
 * What a colleague's tick is given for one bot, as the page they read showed it: the screen sends it back, and
 * only a bot that still matches it is accepted. A bot that changed between reading and ticking keeps waiting.
 */
export const botSeen = (
  bot: Pick<BotPage, 'kind' | 'blocks' | 'since'>,
  model: string | null = null,
): string => `${botGrant(bot, model)} from ${bot.since}`;

const START_WORDS: Record<BotStart, string> = {
  'new-work-item': 'a new work item',
  'closed-work-item': 'a closed work item',
  'pull-request': 'a pull request',
  'merged-pull-request': 'a merged pull request',
  'failed-build': 'a failed build',
  'triaged-work-item': 'a triaged work item',
  schedule: 'a schedule',
};
const READ_WORDS: Record<BotRead, string> = {
  brain: 'the brain',
  repos: 'the repositories',
  'work-items': 'work items',
  'pull-requests': 'pull requests',
  'build-log': 'the log of the failed build',
  wiki: 'the project’s wiki',
};
const WRITE_WORDS: Record<BotWrite, string> = {
  comment: 'a comment on the work item',
  tags: 'tags on the work item',
  'pr-comment': 'comments on the pull request',
  fix: 'a fix that waits for a person on the computer that made it',
  wiki: 'one change to a page of the project’s wiki',
  proposal: 'a proposal for the brain',
  question: 'a question for a person',
  'pull-request':
    'a change to the code, which a person opens as a pull request',
  finding: 'findings that stay on the computer that made them',
};

/**
 * What changes between two sets of blocks, a plain line each. `more`: the bot may do something it could not
 * before (start elsewhere, read or write more, set another tag), which every colleague ticks for again.
 */
export function blockChanges(
  before: BotBlocks,
  after: BotBlocks,
): { text: string; more: boolean }[] {
  const out: { text: string; more: boolean }[] = [];
  if (before.starts !== after.starts)
    out.push({
      text: `Starts on ${START_WORDS[after.starts]}, no longer on ${START_WORDS[before.starts]}`,
      more: true,
    });
  const lists = <T extends string>(
    a: readonly T[],
    b: readonly T[],
    gained: (x: T) => string,
    lost: (x: T) => string,
  ) => {
    for (const x of b)
      if (!a.includes(x)) out.push({ text: gained(x), more: true });
    for (const x of a)
      if (!b.includes(x)) out.push({ text: lost(x), more: false });
  };
  lists(
    before.reads,
    after.reads,
    (r) => `May read ${READ_WORDS[r]}`,
    (r) => `No longer reads ${READ_WORDS[r]}`,
  );
  lists(
    before.writes,
    after.writes,
    (w) => `May write ${WRITE_WORDS[w]}`,
    (w) => `No longer writes ${WRITE_WORDS[w]}`,
  );
  lists(
    before.tags,
    after.tags,
    (t) => `May set the tag ${t}`,
    (t) => `No longer sets the tag ${t}`,
  );
  return out;
}

const listOf = (v: unknown): string[] | null =>
  typeof v === 'string'
    ? v
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x !== '')
    : Array.isArray(v) && v.every((x) => typeof x === 'string')
      ? v.map((x) => x.trim()).filter((x) => x !== '')
      : null;
const unique = (list: string[]) => [...new Set(list)];

/**
 * A custom bot's blocks, checked against the menu and its rules. `newer`: a value this Shellie does not have on its
 * menu (a later one may); otherwise the page breaks a rule and no Shellie runs it.
 */
export function checkBlocks(
  id: string,
  raw: {
    starts?: unknown;
    reads?: unknown;
    writes?: unknown;
    tags?: unknown;
    creature?: unknown;
  },
):
  | { ok: true; blocks: BotBlocks }
  | { ok: false; newer: boolean; why: string } {
  const bad = (why: string, newer = false) => ({
    ok: false as const,
    newer,
    why,
  });
  if (id.length > CUSTOM_ID_MAX) return bad('The bot’s id is too long');
  // Its locks are named after its id: an id whose locks would be Triage's or the Brain keeper's is no bot's to have.
  if (TAKEN_TAG.test(id) || TAKEN_ID.test(id))
    return bad('The bot’s id is another bot’s mark');
  const starts = typeof raw.starts === 'string' ? raw.starts.trim() : '';
  if (starts === '') return bad('It does not say when it starts');
  if (!(BOT_STARTS as readonly string[]).includes(starts))
    return bad(
      `It starts on something this Shellie does not know: ${starts}`,
      true,
    );
  if (starts === 'triaged-work-item')
    return bad('Only the Implementer starts on a triaged work item');
  if (starts === 'schedule')
    return bad('Only the Security auditor starts on a schedule');
  const reads = listOf(raw.reads);
  const writes = listOf(raw.writes);
  const tags = listOf(raw.tags ?? '');
  if (!reads || !writes || !tags) return bad('Its blocks cannot be read');
  for (const r of reads)
    if (!(BOT_READS as readonly string[]).includes(r))
      return bad(`It reads something this Shellie does not know: ${r}`, true);
  for (const w of writes)
    if (!(BOT_WRITES as readonly string[]).includes(w))
      return bad(`It writes something this Shellie does not know: ${w}`, true);
  if (writes.length === 0) return bad('It writes nothing');
  if (starts === 'failed-build') {
    // It reads why the build failed and the code it failed on, and all it makes is a fix a person decides on.
    if (!reads.includes('build-log') || !reads.includes('repos'))
      return bad(
        'A bot that starts on a failed build reads its log and the code',
      );
    if (reads.some((r) => r === 'work-items' || r === 'pull-requests'))
      return bad(
        'A bot that starts on a failed build reads the log, the code and the brain only',
      );
    if (writes.length !== 1 || writes[0] !== 'fix')
      return bad(
        'A bot that starts on a failed build makes a fix and nothing else',
      );
  } else if (starts === 'merged-pull-request') {
    if (reads.includes('build-log'))
      return bad('Only a bot that starts on a failed build reads its log');
    // What landed is what it reads, the wiki is what it compares it with, and all it writes is one change there.
    if (!reads.includes('pull-requests') || !reads.includes('wiki'))
      return bad(
        'A bot that starts on a merged pull request reads it and the wiki',
      );
    if (writes.length !== 1 || writes[0] !== 'wiki')
      return bad(
        'A bot that starts on a merged pull request changes the wiki and nothing else',
      );
  } else if (starts === 'pull-request') {
    if (reads.includes('build-log'))
      return bad('Only a bot that starts on a failed build reads its log');
    if (writes.includes('fix'))
      return bad('Only a bot that starts on a failed build makes a fix');
    // What it starts on is what it reads, and all it writes is said on that pull request.
    if (!reads.includes('pull-requests'))
      return bad('A bot that starts on a pull request reads pull requests');
    if (writes.some((w) => w !== 'pr-comment'))
      return bad('A bot that starts on a pull request writes on it only');
  } else {
    if (!reads.includes('work-items'))
      return bad('A bot that starts on a work item reads work items');
    if (reads.includes('pull-requests') && starts !== 'closed-work-item')
      return bad('Pull requests are read for a closed work item only');
    if (writes.includes('pr-comment'))
      return bad('Only a bot that starts on a pull request writes on one');
    if (reads.includes('build-log'))
      return bad('Only a bot that starts on a failed build reads its log');
    if (writes.includes('fix'))
      return bad('Only a bot that starts on a failed build makes a fix');
  }
  if (starts !== 'merged-pull-request') {
    if (reads.includes('wiki'))
      return bad(
        'Only a bot that starts on a merged pull request reads the wiki',
      );
    if (writes.includes('wiki'))
      return bad(
        'Only a bot that starts on a merged pull request changes the wiki',
      );
  }
  const lower = unique(tags.map((t) => t.toLowerCase()));
  if (writes.includes('tags')) {
    if (lower.length === 0) return bad('It writes tags and names none');
    if (lower.length > BOT_TAGS_MAX) return bad('It names too many tags');
  } else if (lower.length > 0)
    return bad('It names tags and does not write them');
  for (const t of lower) {
    if (!BOT_TAG.test(t)) return bad(`Not a tag a bot can set: ${t}`);
    if (TAKEN_TAG.test(t)) return bad(`A tag that is a bot’s own mark: ${t}`);
  }
  const creature = typeof raw.creature === 'string' ? raw.creature.trim() : '';
  if (!(BOT_CREATURES as readonly string[]).includes(creature))
    return bad('It has no face this Shellie knows', creature !== '');
  return {
    ok: true,
    blocks: {
      starts: starts as BotStart,
      reads: unique(reads) as BotRead[],
      writes: unique(writes) as BotWrite[],
      tags: lower,
      creature: creature as BotCreature,
    },
  };
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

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
  // A bot in shadow is written as `kind: shadow` with its real kind beside it, so a Shellie from before shadow
  // calls the page newer than itself and neither runs it live nor writes it back without the shadow.
  const shadow = head.kind === SHADOW_KIND;
  const kind = shadow ? (head[SHADOW_OF] ?? '') : head.kind;
  if (shadow && (kind === '' || kind === SHADOW_KIND)) return bad;
  const page = {
    id,
    name: head.name,
    since: at.toISOString(),
    job,
    ...(shadow ? { shadow: true } : {}),
  };
  if (kind === 'custom') {
    const checked = checkBlocks(id, head);
    return checked.ok
      ? { ok: true, bot: { ...page, kind: 'custom', blocks: checked.blocks } }
      : {
          ok: false,
          id,
          reason: checked.newer ? 'newer-shellie' : 'unreadable',
        };
  }
  if (!Object.hasOwn(BOT_KINDS, kind))
    return { ok: false, id, reason: 'newer-shellie' };
  // An install id has no spaces; the computer's name is the rest of the line.
  const runner =
    kind === 'auditor' ? /^(\S+)\s*(.*)$/.exec(head['runs-on'] ?? '') : null;
  return {
    ok: true,
    bot: {
      ...page,
      kind: kind as FixedKind,
      ...(runner ? { runner: { installId: runner[1], name: runner[2] } } : {}),
    },
  };
}

export function renderBotPage(b: BotPage): string {
  const blocks =
    b.kind === 'custom' && b.blocks
      ? [
          `starts: ${b.blocks.starts}`,
          `reads: ${b.blocks.reads.join(', ')}`,
          `writes: ${b.blocks.writes.join(', ')}`,
          ...(b.blocks.tags.length > 0
            ? [`tags: ${b.blocks.tags.join(', ')}`]
            : []),
          `creature: ${b.blocks.creature}`,
        ]
      : [];
  // Live: the plain form every Shellie reads. In shadow: a kind older Shellies do not know, the real one beside it.
  const kind = b.shadow
    ? [`kind: ${SHADOW_KIND}`, `${SHADOW_OF}: ${b.kind}`]
    : [`kind: ${b.kind}`];
  const runner = b.runner
    ? [`runs-on: ${oneLine(`${b.runner.installId} ${b.runner.name}`)}`]
    : [];
  return `---\n${[`name: ${oneLine(b.name)}`, ...kind, `since: ${b.since}`, ...blocks, ...runner].join('\n')}\n---\n\n${b.job.trim()}\n`;
}

const SCOPE_GUARD_JOB = `See whether a new work item fits what the project is.

Read what is asked. Then read what the brain says the project is and is not: its scope, what the customer was promised, what was decided and why.

Say plainly whether the item fits: in scope, out of scope, or unclear. Name the brain page you rest that on, and what it says.

When it does not fit or is unclear, say what a person should decide before anyone starts.

If the brain says nothing about it, say so and tag it unclear. Write plainly and briefly. Do not guess: leave out what you cannot point at.`;

const CI_FIXER_JOB = `When a build fails, find out why and fix it if the fix is in the code.

Read the log of the step that failed, from the end. Find the first thing that went wrong, not the noise after it. Then open the files it names.

Fix the cause with the smallest change: a test that is right and code that is wrong gets the code fixed; a test that was not updated for a change that was meant gets the test updated, and say which of the two it was.

Leave it alone and say why when the build failed for something that is not in the code: a service that was down, a missing secret, a timeout, an agent out of disk. Leave it alone too when you would have to guess.

Say in a few plain sentences what failed and what you changed, so a colleague can check it against the diff.`;

const PR_REVIEWER_JOB = `Review a pull request the way a careful colleague would.

Read what it says it does, and the work items it is linked to. Then read the change, and open the files around it before you judge a line.

Look for what would hurt once it is merged: a mistake in the logic, a case nobody handled, something that breaks what was there, a secret or a debug leftover, a change the description does not mention. If the brain has a decision or a rule the change goes against, name the page.

Put each such thing on the line it is about, in a sentence or two: what is wrong, and why it matters. Leave out taste, style and praise.

In the summary say in a few plain sentences what the pull request does and what a person should look at first. If you found nothing, say so in one sentence. Do not guess: leave out what you cannot point at.`;

/** The first job of the Wiki keeper, the ready-made bot that starts on a merged pull request. */
const WIKI_KEEPER_JOB = `Keep the project's wiki true to what was merged.

Look at what the pull request changed. If it changes how the product behaves for the people who use it, run it or set it up, and a wiki page describes the old behaviour, change that passage so the page is true again. If it adds behaviour the wiki should describe and a page is clearly the place for it, add a short passage there.

Leave the wiki alone for refactors, tests, renames, dependency updates, and anything a reader of the wiki would not notice. When in doubt, change nothing.`;

/**
 * The bots a project can add with one click, in the order the crew offers them. Triage, the Implementer, the Brain
 * keeper and the Security auditor are kinds of their own; the others are custom bots with blocks and a job a team can
 * change afterwards.
 */
export const READY_BOTS: readonly {
  id: string;
  name: string;
  kind: BotKind;
  job: string;
  blocks?: BotBlocks;
  /** What it does, in a line, for the card that offers it. */
  does: string;
}[] = [
  {
    id: 'triage',
    name: BOT_KINDS.triage.name,
    kind: 'triage',
    job: TRIAGE_JOB,
    does: 'Reads each new work item against the brain and the code, and says what it found in one comment.',
  },
  {
    id: 'implementer',
    name: BOT_KINDS.implementer.name,
    kind: 'implementer',
    job: IMPLEMENTER_JOB,
    does: 'Takes each small, low-risk bug or task that was triaged, asks on the item when it is not clear, and builds what is clear. You open the pull request.',
  },
  {
    id: 'keeper',
    name: BOT_KINDS.keeper.name,
    kind: 'keeper',
    job: KEEPER_JOB,
    does: 'Reads each closed work item and its pull requests, and proposes what the brain should learn from it.',
  },
  {
    id: AUDITOR_ID,
    name: BOT_KINDS.auditor.name,
    kind: 'auditor',
    job: AUDITOR_JOB,
    does: 'Goes through the project’s code, one part at a time, looks for weak spots, and shows them to one person.',
  },
  {
    id: 'scope-guard',
    name: 'Scope guard',
    kind: 'custom',
    job: SCOPE_GUARD_JOB,
    blocks: {
      starts: 'new-work-item',
      reads: ['brain', 'work-items'],
      writes: ['comment', 'tags'],
      tags: ['scope-in', 'scope-out', 'scope-unclear'],
      creature: 'puffer',
    },
    does: 'Reads each new work item against what the brain says the project is and is not, and says whether it fits.',
  },
  {
    id: 'ci-fixer',
    name: 'CI fixer',
    kind: 'custom',
    job: CI_FIXER_JOB,
    blocks: {
      starts: 'failed-build',
      reads: ['build-log', 'repos', 'brain'],
      writes: ['fix'],
      tags: [],
      creature: 'shrimp',
    },
    does: 'Reads why a build failed and the code it failed on, and makes a fix that waits for you to push or discard.',
  },
  {
    id: 'pr-reviewer',
    name: 'Pull request reviewer',
    kind: 'custom',
    job: PR_REVIEWER_JOB,
    blocks: {
      starts: 'pull-request',
      reads: ['pull-requests', 'repos', 'brain', 'work-items'],
      writes: ['pr-comment'],
      tags: [],
      creature: 'crab',
    },
    does: 'Reads each pull request and the code around its change, and leaves a summary and comments on the lines a person should look at.',
  },
  {
    id: 'wiki-keeper',
    name: 'Wiki keeper',
    kind: 'custom',
    job: WIKI_KEEPER_JOB,
    blocks: {
      starts: 'merged-pull-request',
      reads: ['pull-requests', 'wiki', 'repos', 'brain'],
      writes: ['wiki'],
      tags: [],
      creature: 'seahorse',
    },
    does: 'Reads each merged pull request against the project’s wiki, and changes the one page that is no longer true.',
  },
];
export const readyBot = (id: string) => READY_BOTS.find((b) => b.id === id);

/** What a bot does, in a line for its card: a ready-made bot's own line, else how its job begins. */
export function botDoes(bot: Pick<BotPage, 'id' | 'kind' | 'job'>): string {
  const ready = READY_BOTS.find((r) =>
    bot.kind === 'custom'
      ? r.id === bot.id && r.kind === 'custom'
      : r.kind === bot.kind,
  );
  if (ready) return ready.does;
  const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(bot.job.trim())?.[0] ?? bot.job;
  const line = oneLine(first);
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/**
 * Why the Implementer cannot build with this model on this computer, in a sentence; null when it can. `opencode`: what
 * `whyNoOpencode` says of the OpenCode here.
 */
export const whyNoBuild = (
  model: string,
  opencode: string | null,
): string | null =>
  ({
    claude: null,
    opencode,
    codex:
      'The Implementer cannot build with Codex yet: building takes commands, and a bot on Codex cannot run any.',
  })[botAgentOf(model)];

/** Why a bot is held under a limit in euros, and why its model cannot be tried or chosen then. */
export const NO_PRICE =
  'Your limit is in euros and Shellie has no price for this model. Change the limit to tokens first.';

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
  /**
   * Bot id to the `since` the colleague accepted with it (ISO). A bot whose page later reaches back further waits for
   * a tick again; a later `since` does not. Kept apart from `accepted` so a grant from before it stays valid: one
   * accepted before this was kept is recorded as it is at the next look (`unrecordedSince`).
   */
  acceptedSince: z.record(z.string(), z.string()).default({}),
  /**
   * The organization and project the bots were switched on for (`botsPlace`). The settings are kept under the
   * connection's id, and a connection can be saved with another organization or project: a switch-on is for the
   * project the colleague read it for, never for the one the connection points at later. Null from before it was
   * kept: recorded at the next check.
   */
  onFor: z.string().nullable().default(null),
  /** Bot id (or `NEW_BOT`) to the model that bot uses on this computer; only a model that passed `bot:test`. */
  agents: z.record(z.string(), z.string()).default({}),
  /** Bot id to its second model: for what starts by itself while a budget holds the first. Tested as the first is. */
  seconds: z.record(z.string(), z.string()).optional(),
  /** Bot id to the tokens a day that bot may use on this computer. */
  limits: z.record(z.string(), z.number().int().positive()).default({}),
  /** The same in euros, for a limit that was typed in euros: it goes before the tokens. */
  limitsEur: z.record(z.string(), z.number().positive()).optional(),
  /** Bot id to the tokens a day its builds may use on this computer; left out, `BUILD_LIMIT_DEFAULT`. */
  buildLimits: z.record(z.string(), z.number().int().positive()).default({}),
  buildLimitsEur: z.record(z.string(), z.number().positive()).optional(),
  /** Until 2026-12-25 the bots whose agent tidies up its change; now a way in the brain (`moveTidySetting`), then empty. */
  tidies: z.array(z.string()).default([]),
  /** Bot id to what a person answered per kind of work: whether it opens its pull requests by itself (`kindRecords`). */
  opens: z.record(z.string(), z.array(OpensSchema)).default({}),
  /** Bot id to since when it answers comments on its pull requests by itself; absent, it does not. */
  answers: z.record(z.string(), z.string()).default({}),
  /** Bot id to the environments whose logs it may read (`lookKey`), by a person's yes on this computer. */
  looks: z.record(z.string(), z.array(z.string())).default({}),
});
export type BotsSettings = z.infer<typeof BotsSettingsSchema>;
export type BotLimit = DreamLimit;

/**
 * What the builds of one bot may use a day on this computer. A build counts only here: not against the bot's own
 * limit, nor the project's or the computer's, which are for the short runs.
 */
const BUILD_LIMIT_DEFAULT = 20_000_000;
/** What a person can set it to: with less no build would come to its end, and more is no limit. */
export const BUILD_LIMIT_MIN = 1_000_000;
export const BUILD_LIMIT_MAX = 200_000_000;
export const BUILD_LIMIT_EUR = { min: 1, max: 500 };
export const buildLimitOf = (
  s: Pick<BotsSettings, 'buildLimits' | 'buildLimitsEur'>,
  botId: string,
): DayLimit =>
  dayLimit(
    s.buildLimits[botId] ?? BUILD_LIMIT_DEFAULT,
    s.buildLimitsEur?.[botId],
  );
/** The bot's own limit here, on top of the others; null without one. */
export const ownLimitOf = (
  s: Pick<BotsSettings, 'limits' | 'limitsEur'>,
  botId: string,
): DayLimit | null => {
  const tokens = s.limits[botId];
  const eur = s.limitsEur?.[botId];
  return tokens === undefined && !eur ? null : dayLimit(tokens ?? 1, eur);
};
/**
 * What the Security auditor may use a day on this computer until a person sets its limit: about twice what the dearest
 * look at a large codebase took (2 million, 2026-12-28).
 */
export const AUDIT_LIMIT_DEFAULT = 5_000_000;
export const auditLimitOf = (
  s: Pick<BotsSettings, 'limits' | 'limitsEur'>,
  botId: string,
): DayLimit => ownLimitOf(s, botId) ?? dayLimit(AUDIT_LIMIT_DEFAULT, undefined);
/** The settings with the bot's own limit, or that of its builds, as given; null takes it away. */
export function withLimit(
  s: BotsSettings,
  which: 'limits' | 'buildLimits',
  botId: string,
  limit: DayLimit | null,
): BotsSettings {
  const eurs = which === 'limits' ? 'limitsEur' : 'buildLimitsEur';
  const tokens = without(s[which], botId);
  const eur = without(s[eurs] ?? {}, botId);
  return {
    ...s,
    [which]:
      limit?.kind === 'tokens' ? { ...tokens, [botId]: limit.perDay } : tokens,
    [eurs]: limit?.kind === 'eur' ? { ...eur, [botId]: limit.perDay } : eur,
  };
}

/**
 * The daily token limit of this computer over every project's bots, on top of each project's own (owner,
 * 2026-12-07): when it is reached every bot here stops for the day, in every project.
 */
const COMPUTER_LIMIT_DEFAULT = 1_000_000;

export const BotsAllSchema = z
  .object({
    projects: z.record(z.string(), BotsSettingsSchema).default({}),
    /** Tokens a day for all projects' bots on this computer together; left out, `COMPUTER_LIMIT_DEFAULT`. */
    computerLimit: z.number().int().positive().optional(),
    /** The same in euros, for a limit that was typed in euros. */
    computerLimitEur: z.number().positive().optional(),
  })
  .default({ projects: {} });
export type BotsAll = z.infer<typeof BotsAllSchema>;

export const defaultBots = (): BotsSettings => BotsSettingsSchema.parse({});
export const defaultBotsAll = (): BotsAll => ({ projects: {} });
/** This computer's limit for all projects; a settings block from before it was kept has the default. */
export const computerLimitOf = (all: Partial<BotsAll>): DayLimit =>
  dayLimit(all.computerLimit ?? COMPUTER_LIMIT_DEFAULT, all.computerLimitEur);
export const withComputerLimit = (all: BotsAll, limit: DayLimit): BotsAll => {
  const { computerLimitEur: _was, ...rest } = all;
  return limit.kind === 'eur'
    ? { ...rest, computerLimitEur: limit.perDay }
    : { ...rest, computerLimit: limit.perDay };
};
/** One name for an Azure DevOps project across spellings: its organization's address and its own name, in lower case. */
export const botsPlace = (c: {
  organizationUrl: string;
  project: string;
}): string =>
  `${c.organizationUrl.trim().replace(/\/+$/, '')}/${c.project.trim()}`.toLowerCase();
/** The default model, when it passed the test. */
export const defaultModelOf = (s: BotsSettings): string | null =>
  s.model !== null && s.testedModel === s.model ? s.model : null;
/** The model a bot runs with here: its own, else the tested default, else none. */
export const botModelOf = (s: BotsSettings, botId: string): string | null =>
  s.agents[botId] ?? defaultModelOf(s);
const without = <T>(r: Record<string, T>, k: string): Record<string, T> =>
  Object.fromEntries(Object.entries(r).filter(([key]) => key !== k));
/** Settings with everything kept for the bot dropped. */
export function withoutBot(s: BotsSettings, botId: string): BotsSettings {
  return {
    ...withLimit(
      withLimit(s, 'limits', botId, null),
      'buildLimits',
      botId,
      null,
    ),
    agents: without(s.agents, botId),
    ...(s.seconds ? { seconds: without(s.seconds, botId) } : {}),
    tidies: s.tidies.filter((id) => id !== botId),
    opens: without(s.opens, botId),
    answers: without(s.answers, botId),
    looks: without(s.looks, botId),
    off: s.off.filter((id) => id !== botId),
    accepted: without(s.accepted, botId),
    acceptedSince: without(s.acceptedSince, botId),
  };
}
/** The ids of the bots (and `NEW_BOT`) something is kept for in the settings. */
export const keptBots = (s: BotsSettings): string[] => [
  ...new Set([
    ...[
      s.agents,
      s.seconds ?? {},
      s.limits,
      s.limitsEur ?? {},
      s.buildLimits,
      s.buildLimitsEur ?? {},
      s.accepted,
      s.acceptedSince,
      s.opens,
      s.answers,
      s.looks,
    ].flatMap((kept) => Object.keys(kept)),
    ...s.off,
    ...s.tidies,
  ]),
];
/** Moves a bot's own model to another id (the new bot got its id); no-op without one. */
export function moveAgent(
  s: BotsSettings,
  from: string,
  to: string,
): BotsSettings {
  const model = s.agents[from];
  if (model === undefined) return s;
  return { ...s, agents: { ...without(s.agents, from), [to]: model } };
}
export const botsOf = (all: BotsAll, connectionId: string): BotsSettings =>
  all.projects[connectionId] ?? defaultBots();

/** Whether the bot's page now reaches back to older work than the colleague accepted. */
const reachesBack = (s: BotsSettings, b: BotPage): boolean => {
  const was = s.acceptedSince[b.id];
  return was !== undefined && Date.parse(b.since) < Date.parse(was);
};

/** Stands for any model of OpenCode in a grant. */
const ANY_OPENCODE = 'opencode/any';

/** Whether the OK kept for the bot is the one of now, given with this model or with one that promises less. */
const isAccepted = (
  s: BotsSettings,
  b: BotPage,
  model: string | null,
): boolean =>
  [botGrant(b, model), botGrant(b, ANY_OPENCODE)].includes(
    s.accepted[b.id] ?? '',
  );

/** Whether the grant kept for the bot lets it run: the one of now, or for the Implementer an earlier one. */
const isGranted = (s: BotsSettings, b: BotPage): boolean =>
  isAccepted(s, b, null) ||
  (b.kind === 'implementer' && EARLIER_GRANTS.includes(s.accepted[b.id] ?? ''));

/** Whether the colleague's OK covers the bot as it is now. */
const accepts = (s: BotsSettings, b: BotPage): boolean =>
  isGranted(s, b) && !reachesBack(s, b);

/**
 * Whether the colleague's OK also covers building. One given before the bot could build, or before it used other
 * systems or the person's MCP servers, does not: with it the bot goes
 * on checking and asking, and its page asks again. Nor does one for Claude Code cover OpenCode. `model`: of the build,
 * when it is not the bot's of now.
 */
export const mayBuild = (
  s: BotsSettings,
  b: BotPage,
  model: string | null = botModelOf(s, b.id),
): boolean =>
  b.kind === 'implementer' && isAccepted(s, b, model) && !reachesBack(s, b);

/**
 * Whether the OKs kept here were given for this organization and project (`botsPlace`). Null, from before it was
 * kept, counts as the same project on purpose.
 */
export const okIsFor = (s: BotsSettings, place: string): boolean =>
  s.onFor === null || s.onFor === place;

/** Whether the colleague's OK stands for the bot as it is now, also while bots are off on this computer. */
export const allowedHere = (
  s: BotsSettings,
  b: BotPage,
  place: string,
): boolean => okIsFor(s, place) && accepts(s, b);

/**
 * The bots that wait for the colleague's tick before this computer runs them: new ones, ones that may write more
 * than was accepted, and ones whose `since` moved earlier than the one accepted.
 */
export function waitingForTick(s: BotsSettings, bots: BotPage[]): BotPage[] {
  return bots.filter((b) => !s.off.includes(b.id) && !accepts(s, b));
}

/** Accepted bots whose `since` was never recorded (accepted before Shellie kept it): their `since` as it is now. */
export function unrecordedSince(
  s: BotsSettings,
  bots: BotPage[],
): Record<string, string> {
  return Object.fromEntries(
    bots
      .filter((b) => isGranted(s, b) && s.acceptedSince[b.id] === undefined)
      .map((b) => [b.id, b.since]),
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
