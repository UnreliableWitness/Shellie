import path from 'node:path';
import { z } from 'zod';
import {
  DECISION_TEXT_MAX,
  DECISION_TITLE_MAX,
  dueAt,
  FINE_REASON_MAX,
  fixTypes,
  isUndecided,
  ITEM_FIELD_MAX,
  ITEM_TEXT_MAX,
  ITEM_TITLE_MAX,
  lookedAt,
  partOf,
  type Audit,
  type Finding,
} from '../../../shared/botAudit';
import { notHere, runsOn, type BotPage } from '../../../shared/bots';
import {
  BOT_REFUSALS,
  type AuditView,
  type BotsView,
  type FindingView,
} from '../../../shared/botView';
import type { BotTarget } from '../../../shared/botTracker';
import type { Handlers } from '../../../shared/ipc';
import { dayKey } from '../../../shared/time';
import { refuseSecret } from '../../brain/lessons/lessonPages';
import type { ItemsPart, ReposPart } from '../../trackers/Tracker';
import type { BrainWriter } from '../pages';
import type { Bots } from '../startBots';
import { AuditUnreadable } from './AuditStore';
import { keepDecision, logNotKept } from './fine';
import { isGone, withPart } from './look';

/** What a person does with the Security auditor: its plan, its findings, and whose computer runs it. */

type Channel =
  | 'bot:audit'
  | 'bot:auditSet'
  | 'bot:auditNow'
  | 'bot:auditFine'
  | 'bot:auditItemForm'
  | 'bot:auditItemFields'
  | 'bot:auditItem'
  | 'bot:auditReopen'
  | 'bot:takeOver';
export type AuditHandlers = Pick<Handlers, Channel>;
export const AUDIT_CHANNELS = [
  'bot:audit',
  'bot:auditSet',
  'bot:auditNow',
  'bot:auditFine',
  'bot:auditItemForm',
  'bot:auditItemFields',
  'bot:auditItem',
  'bot:auditReopen',
  'bot:takeOver',
] as const satisfies readonly Channel[];

/** A finding is not in the state a press is for. */
class FindingMoved extends Error {}

const part = z.number().int();
const SetSchema = z.union([
  z.object({ every: z.enum(['day', 'week', 'month']) }).strict(),
  z.object({ part, weight: z.enum(['high', 'normal', 'low']) }).strict(),
  z.object({ part, leftOut: z.boolean() }).strict(),
]);

type Deps = {
  /** Throws until the bots have started: the one store of the audits is theirs. */
  bots: () => Pick<Bots, 'audits' | 'auditNow' | 'startable'>;
  /** The project's tracker with the place its items are in; throws when it has none. */
  tracker: (project: string) => {
    place: string;
    items: Pick<ItemsPart, 'types' | 'newIn' | 'create' | 'link' | 'fields'>;
    repos: Pick<ReposPart, 'isPublic'>;
  };
  /** What the tracker calls a repository that findings know by its name here. */
  trackerRepo: (project: string, repo: string) => string;
  installId: string;
  /** The bots of the project as its brain has them; throws for a project that is not in Shellie. */
  botsOf: (project: string) => Promise<BotPage[]>;
  writer: (project: string) => BrainWriter;
  brainOf: (project: string) => { id: string; dir: string } | null;
  afterBrainCommit: (brainId: string) => void;
  /** Writes a change to a bot's page, for the whole team. */
  changePage: (
    project: string,
    botId: string,
    fn: (bot: BotPage) => BotPage,
  ) => Promise<void>;
  /** Forgets what the person said of the bot here: their OK, or that it is off. */
  forgetAnswer: (project: string, botId: string) => Promise<unknown>;
  changed: () => void;
  now: () => number;
};

const openIn = (a: Audit) => a.findings.filter((f) => f.state === 'open');

/** What the bots' view says of the audit of this computer: a count, and no word of a finding. */
export async function auditCount(
  audits: Pick<Bots['audits'], 'read'>,
  project: string,
  botId: string,
): Promise<NonNullable<BotsView['audit']>> {
  try {
    return {
      botId,
      open: (await audits.read(project)).findings.filter(isUndecided).length,
    };
  } catch {
    return { botId, open: 0, unreadable: true };
  }
}

/** A finding with the page that still calls it fine, though it is open again. */
async function withDecision(
  f: Finding,
  brainDir: string | null,
): Promise<FindingView> {
  const page = f.state === 'open' ? f.fine?.decision : null;
  return page && brainDir && !(await isGone(path.join(brainDir, page)))
    ? { ...f, decisionStands: page }
    : f;
}

async function viewOf(
  a: Audit,
  now: number,
  brainDir: string | null,
): Promise<AuditView> {
  const parts = openIn(a).map((f) => partOf(a, f)?.n);
  return {
    here: true,
    unreadable: false,
    every: a.every,
    nextAt: dueAt(a, now),
    round: a.round,
    planned: a.plannedAt !== null,
    looked: a.parts.filter((p) => !p.leftOut && lookedAt(a, p)).length,
    parts: a.parts.map((p) => ({
      ...p,
      open: parts.filter((n) => n === p.n).length,
    })),
    uncovered: a.uncovered,
    findings: await Promise.all(
      a.findings.map((f) => withDecision(f, brainDir)),
    ),
  };
}

/** A person's reason, and the page they want in the brain, as they may be kept; throws why they may not. */
function checkFine(o: unknown): {
  reason: string;
  inBrain: { title: string; text: string } | null;
} {
  const said = (o ?? {}) as { reason?: unknown; inBrain?: unknown };
  const words = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const reason = words(said.reason);
  if (reason === '') throw new Error('Say in a few words why it is fine.');
  if (reason.length > FINE_REASON_MAX)
    throw new Error(
      `The reason is too long: ${FINE_REASON_MAX} characters at most.`,
    );
  if (!said.inBrain) return { reason, inBrain: null };
  const page = said.inBrain as { title?: unknown; text?: unknown };
  const title = words(page.title);
  const text = words(page.text);
  if (title === '' || text === '')
    throw new Error('The page needs a title and a text.');
  if (title.length > DECISION_TITLE_MAX || /[\r\n]/.test(title))
    throw new Error(
      `The title must be one line of at most ${DECISION_TITLE_MAX} characters.`,
    );
  if (text.length > DECISION_TEXT_MAX)
    throw new Error(
      `The text is too long: ${DECISION_TEXT_MAX} characters at most.`,
    );
  return { reason, inBrain: { title, text } };
}

const NOT_OPEN = 'This finding is not open any more.';

type ItemAsked = Parameters<Handlers['bot:auditItem']>[3];
/** A work item as a person wrote it, as it may be made; throws why it may not. */
function checkItem(o: Partial<Record<keyof ItemAsked, unknown>>): ItemAsked {
  const words = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const [title, text] = [words(o?.title), words(o?.text)];
  if (title === '' || text === '')
    throw new Error('The work item needs a title and a text.');
  if (title.length > ITEM_TITLE_MAX || /[\r\n]/.test(title))
    throw new Error(
      `The title must be one line of at most ${ITEM_TITLE_MAX} characters.`,
    );
  if (text.length > ITEM_TEXT_MAX)
    throw new Error(
      `The text is too long: ${ITEM_TEXT_MAX} characters at most.`,
    );
  const fields = Object.entries(o.fields ?? {})
    .map(([id, v]) => [id, words(v)] as const)
    .filter(([, v]) => v !== '');
  if (fields.some(([, v]) => v.length > ITEM_FIELD_MAX))
    throw new Error(`A field can hold ${ITEM_FIELD_MAX} characters at most.`);
  refuseSecret([title, text, ...fields.map(([, v]) => v)].join('\n'));
  return {
    title,
    text,
    ...(fields.length ? { fields: Object.fromEntries(fields) } : {}),
    type: words(o.type),
    repo: words(o.repo) || null,
    publicOk: o.publicOk === true,
    ...(typeof o.instead === 'number' ? { instead: o.instead } : {}),
  };
}

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createAuditHandlers(d: Deps): AuditHandlers {
  const auditorOf = async (
    project: string,
    botId: string,
  ): Promise<BotPage> => {
    const bot = (await d.botsOf(project)).find((b) => b.id === botId);
    if (!bot) throw new Error(BOT_REFUSALS.gone);
    if (bot.kind !== 'auditor') throw new Error(BOT_REFUSALS.notAuditor);
    return bot;
  };
  /** The audits, for a change: only on the computer the bot's page names. */
  const auditsHere = async (
    project: string,
    botId: string,
  ): Promise<Bots['audits']> => {
    const bot = await auditorOf(project, botId);
    if (!runsOn(bot, d.installId)) throw new Error(notHere(bot));
    return d.bots().audits;
  };
  /** The findings that are being answered: a second press would write a second page. */
  const answering = new Set<string>();

  /** The audit with a finding as `fn` makes it; throws `FindingMoved` with `refusal` unless it is in this state. */
  const withFinding = (
    a: Audit,
    id: string,
    from: Finding['state'],
    refusal: string,
    fn: (f: Finding) => Finding,
  ): Audit => {
    if (!a.findings.some((f) => f.id === id && f.state === from))
      throw new FindingMoved(refusal);
    return {
      ...a,
      findings: a.findings.map((f) => (f.id === id ? fn(f) : f)),
    };
  };

  /** The brain is written first: one that refuses leaves the finding open. */
  const answerFine = async (
    project: string,
    audits: Bots['audits'],
    id: string,
    { reason, inBrain }: ReturnType<typeof checkFine>,
  ): Promise<void> => {
    const now = new Date(d.now());
    const fine =
      (decision: string | null) =>
      ({ reopened: _was, ...f }: Finding): Finding => ({
        ...f,
        state: 'fine',
        fine: { reason, decision, at: now.toISOString() },
      });
    if (!inBrain) {
      await audits.change(project, (a) =>
        withFinding(a, id, 'open', NOT_OPEN, fine(null)),
      );
      return;
    }
    const isOpen = openIn(await audits.read(project)).some((f) => f.id === id);
    if (!isOpen) throw new Error(NOT_OPEN);
    const brain = d.brainOf(project);
    if (!brain) throw new Error(BOT_REFUSALS.brain);
    const page = await keepDecision(d.writer(project), brain.dir, {
      ...inBrain,
      today: dayKey(now),
    });
    d.afterBrainCommit(brain.id);
    try {
      await audits.change(project, (a) =>
        withFinding(
          a,
          id,
          'open',
          'The page is in the brain, but this finding was answered or went in the meantime.',
          fine(page),
        ),
      );
    } catch (e) {
      if (e instanceof FindingMoved) throw e;
      logNotKept('an answer to a finding was not saved', e);
      throw new Error(
        'The page is in the brain, but your answer could not be saved on this computer. Try again.',
      );
    }
  };

  /** Runs one answer to a finding at a time. */
  const answer = async <T>(
    project: string,
    findingId: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const key = `${project} ${findingId}`;
    if (answering.has(key))
      throw new Error('This finding is being answered already.');
    answering.add(key);
    try {
      return await fn();
    } finally {
      answering.delete(key);
      // Refused too: what became of the finding is why.
      d.changed();
    }
  };

  const openFinding = async (
    audits: Bots['audits'],
    project: string,
    id: string,
  ): Promise<Finding> => {
    const found = openIn(await audits.read(project)).find((f) => f.id === id);
    if (!found) throw new Error(NOT_OPEN);
    return found;
  };

  type Of = ReturnType<Deps['tracker']>;
  const typesOf = async (t: Of) =>
    fixTypes((await t.items.types(t.place)).map((x) => x.name));
  /** Null when the tracker does not say, or does not answer. */
  const isPublic = (t: Of, repo: string | null) =>
    t.repos.isPublic(t.place, repo ?? '').catch(() => null);

  const makeItem = async (
    project: string,
    audits: Bots['audits'],
    id: string,
    { publicOk, instead, ...o }: ItemAsked,
  ): Promise<BotTarget & { title: string }> => {
    const was = (await openFinding(audits, project, id)).item;
    if (was && was.id !== instead)
      throw new Error('This finding has a work item already.');
    const t = d.tracker(project);
    const repos = await t.items.newIn();
    const repo = repos?.find((r) => sameRepo(r, o.repo ?? '')) ?? null;
    if (repos && repo === null) throw new Error('Choose a repository for it.');
    const [{ types }, seenByAll] = await Promise.all([
      typesOf(t),
      publicOk ? null : isPublic(t, repo),
    ]);
    if (!types.includes(o.type))
      throw new Error('The project has no such type of work item.');
    if (seenByAll === true)
      throw new Error(
        'Everyone on the internet can read it there. Say that this is all right first.',
      );
    const made = await t.items.create(t.place, { ...o, repo });
    const url = t.items.link(made);
    const item = {
      id: made.id,
      repo,
      url,
      at: new Date(d.now()).toISOString(),
    };
    try {
      // Whatever became of the finding meanwhile: the item is there.
      await audits.change(project, (a) => ({
        ...a,
        findings: a.findings.map((f) => {
          if (f.id !== id) return f;
          const { reopened: _was, ...kept } = f;
          return { ...kept, item };
        }),
      }));
    } catch (e) {
      logNotKept('the work item of a finding was not kept', e);
      throw new Error(
        `The work item was made (${url}), but this computer could not keep that with the finding. Do not make it again.`,
      );
    }
    return { itemId: made.id, repo, title: o.title };
  };

  return {
    'bot:audit': async (project, botId) => {
      const bot = await auditorOf(project, botId);
      // Not even when an old audit is on this disk: it is not what the bot knows now.
      if (!runsOn(bot, d.installId))
        return { here: false, runner: bot.runner?.name ?? null };
      try {
        const audit = await d.bots().audits.read(project);
        const brainDir = d.brainOf(project)?.dir ?? null;
        return await viewOf(audit, d.now(), brainDir);
      } catch (e) {
        if (e instanceof AuditUnreadable)
          return { here: true, unreadable: true };
        throw e;
      }
    },

    'bot:auditSet': async (project, botId, given) => {
      const audits = await auditsHere(project, botId);
      const set = SetSchema.safeParse(given).data;
      if (!set) throw new Error('That cannot be set.');
      await audits.change(project, (a) => {
        if ('every' in set) return { ...a, every: set.every };
        if (!a.parts.some((p) => p.n === set.part))
          throw new Error('That part is not in the plan any more.');
        return withPart(a, set.part, (p) => {
          if ('weight' in set) return { ...p, byPerson: set.weight };
          const { leftOut: _was, ...kept } = p;
          return set.leftOut ? { ...kept, leftOut: true } : kept;
        });
      });
      d.changed();
    },

    'bot:auditNow': async (project, botId) => {
      const bot = await auditorOf(project, botId);
      return runsOn(bot, d.installId)
        ? d.bots().auditNow(project)
        : { ok: false, reason: notHere(bot) };
    },

    'bot:auditFine': async (project, botId, findingId, o) => {
      const audits = await auditsHere(project, botId);
      const said = checkFine(o);
      await answer(project, findingId, () =>
        answerFine(project, audits, findingId, said),
      );
    },

    'bot:auditItemForm': async (project, botId, findingId) => {
      const audits = await auditsHere(project, botId);
      const finding = await openFinding(audits, project, findingId);
      const t = d.tracker(project);
      const [types, repos, bots] = await Promise.all([
        typesOf(t),
        t.items.newIn(),
        // Without an answer an item can still be made.
        d
          .bots()
          .startable(project)
          .catch(() => []),
      ]);
      const name = d.trackerRepo(project, finding.repo);
      const bot = bots.find((b) => b.kind === 'implementer');
      return {
        ...types,
        places: await Promise.all(
          (repos ?? [null]).map(async (repo) => ({
            repo,
            isPublic: await isPublic(t, repo),
          })),
        ),
        repo: repos?.find((r) => sameRepo(r, name)) ?? null,
        implementer: bot
          ? { botId: bot.botId, name: bot.name, practising: bot.practising }
          : null,
      };
    },

    'bot:auditItemFields': async (project, botId, _findingId, type) => {
      await auditsHere(project, botId);
      const t = d.tracker(project);
      return t.items.fields(t.place, type);
    },

    'bot:auditItem': async (project, botId, findingId, o) => {
      const audits = await auditsHere(project, botId);
      const asked = checkItem(o);
      return answer(project, findingId, () =>
        makeItem(project, audits, findingId, asked),
      );
    },

    'bot:auditReopen': async (project, botId, findingId) => {
      const audits = await auditsHere(project, botId);
      await audits.change(project, (a) =>
        withFinding(
          a,
          findingId,
          'fine',
          'This finding was not answered with “This is fine”.',
          (f) => ({ ...f, state: 'open', reopened: 'Opened again by you.' }),
        ),
      );
      d.changed();
    },

    'bot:takeOver': async (project, botId) => {
      const bot = await auditorOf(project, botId);
      if (runsOn(bot, d.installId)) return;
      // What was said when it ran here before is not for now: gone before the page names this computer.
      await d.forgetAnswer(project, botId);
      const { person } = d.writer(project);
      await d.changePage(project, botId, (b) => ({ ...b, runner: person }));
    },
  };
}
