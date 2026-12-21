import { fixSaid, isBuildKey } from '../../../shared/botFix';
import { prSaid } from '../../../shared/botPr';
import { newerRun } from '../../../shared/botRetry';
import { botModelLabel } from '../../../shared/bots';
import type { BotRisk, BotSize } from '../../../shared/botTags';
import { jobKey } from '../../../shared/botTracker';
import type {
  BotRunRow,
  BotsView,
  BotTeam,
  BotTeamDid,
  BotTeamWeek,
} from '../../../shared/botView';
import { wikiSaid } from '../../../shared/botWiki';
import { duration } from '../../format';
import type { Screen } from '../../store';
import { computerOf, customSaid, outcomeWords } from './botWords';
import { KEEPER_SAID } from './KeeperCards';

/** One run of a bot in a list: this computer's own, or what the tracker shows of a colleague's. */
export type RunRow = {
  key: string;
  at: string;
  /** Null when `title` names what it was about by itself. */
  itemId: number | null;
  /** The repository the item's number counts in (GitHub); null on Azure DevOps. */
  repo: string | null;
  title: string;
  said: string | null;
  size: BotSize | null;
  risk: BotRisk | null;
  /** The agent and model it ran with; of a colleague's run, whose computer it was, as nothing else is known. */
  ranWith: string;
  tokens: number | null;
  eur: number | null;
  took: string | null;
  /** The run's page; null while it runs, and where the tracker is all there is. */
  open: Screen | null;
  /** Where the tracker has it, for a row without a page. */
  url: string | null;
  /** What Try again gives back to the bot; null where it is not offered. */
  retry: { itemId: number; repo: string | null } | null;
  /** `other`: it ended without posting and without failing. */
  state: 'running' | 'posted' | 'failed' | 'other';
};

/** The same runs from several reads as one list, newest first. */
export const knownRuns = (...lists: BotRunRow[][]): BotRunRow[] =>
  [...new Map(lists.flat().map((r) => [r.id, r])).values()].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );

/** What a run came to; null for a Triage run that posted, whose tags say it. */
function saidOf(r: BotRunRow): string | null {
  const result = r.keeper
    ? KEEPER_SAID[r.keeper]
    : !r.custom
      ? null
      : r.fix
        ? fixSaid(r.fix)
        : r.wiki
          ? wikiSaid(r.wiki.change)
          : r.pr
            ? prSaid({
                nothing: r.custom.nothing,
                findings: r.pr.findings.length,
              })
            : customSaid(r.custom);
  if (r.outcome === 'posted') return result;
  // Practice is there to be judged: the list says what it would have done.
  if (r.outcome === 'tried' && r.shadow && result !== null)
    return `Practice run: ${result}`;
  return outcomeWords({ ...r, triage: !r.keeper && !r.custom });
}

/**
 * This computer's runs of a bot, as rows. `known`: every run this computer knows of, newest first, as a run that
 * failed cannot be given back once a newer one took care of its item.
 */
export function ownRows(
  v: BotsView,
  runs: BotRunRow[],
  known: BotRunRow[] = runs,
): RunRow[] {
  const kind = new Map(v.bots.map((b) => [b.bot.id, b.bot.kind]));
  // A run that is going has no row of its own in the first moments.
  const going =
    v.running?.kind === 'run' && v.running.botId !== null
      ? [{ ...v.running, botId: v.running.botId, outcome: 'running' }, ...known]
      : known;
  return runs.map((r) => {
    const target = { itemId: r.itemId, repo: r.repo ?? null };
    return {
      key: `run:${r.id}`,
      at: r.endedAt ?? r.startedAt,
      ...target,
      title: r.itemTitle,
      said:
        r.outcome === 'running'
          ? outcomeWords({
              ...r,
              triage: (kind.get(r.botId) ?? 'triage') === 'triage',
            })
          : saidOf(r),
      size: r.size,
      risk: r.risk,
      ranWith: botModelLabel(r.model),
      tokens: r.tokens,
      eur: r.eur,
      took: r.endedAt ? duration(r.startedAt, r.endedAt) : null,
      open: r.outcome === 'running' ? null : { kind: 'bot-run', runId: r.id },
      url: null,
      // A build stays marked whatever this computer forgets, so Try again would do nothing: a try is the way.
      // Nor is it offered when a newer run has the target, or had it.
      retry:
        r.outcome === 'failed' &&
        !isBuildKey(r.itemId) &&
        newerRun(going, { botId: r.botId, ...target }) === null
          ? target
          : null,
      state:
        r.outcome === 'running' ||
        r.outcome === 'posted' ||
        r.outcome === 'failed'
          ? r.outcome
          : 'other',
    };
  });
}

/** What a row of the tracker's does not know. */
const UNKNOWN = {
  size: null,
  risk: null,
  tokens: null,
  eur: null,
  took: null,
  open: null,
  url: null,
  retry: null,
} as const;

/**
 * What the tracker shows of Triage on colleagues' computers. An item this computer triaged itself is not among them.
 * The tracker only says who changed an item last, which need not be the computer that ran the bot, so nobody is named.
 */
export function triageRows(team: BotTeam, known: BotRunRow[]): RunRow[] {
  const keyOf = (t: { itemId: number; repo?: string | null }) =>
    jobKey({ itemId: t.itemId, repo: t.repo ?? null });
  const mine = new Set(
    known
      .filter((r) => r.outcome === 'posted' && !r.custom && !r.keeper)
      .map(keyOf),
  );
  return [
    ...team.claims.map((c): RunRow => ({
      ...UNKNOWN,
      key: `claim:${keyOf(c)}`,
      at: c.since,
      itemId: c.itemId,
      repo: c.repo ?? null,
      title: c.title,
      said: 'Triaging…',
      ranWith: computerOf(null),
      state: 'running',
    })),
    ...team.triaged
      .filter((t) => !mine.has(keyOf(t)))
      .map((t): RunRow => ({
        ...UNKNOWN,
        key: `item:${keyOf(t)}`,
        at: t.at,
        itemId: t.itemId,
        repo: t.repo ?? null,
        title: t.title,
        said: null,
        size: t.size,
        risk: t.risk,
        ranWith: computerOf(null),
        open: {
          kind: 'bot-run',
          itemId: t.itemId,
          ...(t.repo ? { repo: t.repo } : {}),
        },
        state: 'posted',
      })),
  ];
}

const DID: Record<BotTeamDid['kind'], string> = {
  reviewed: 'Read it',
  'merged-read': 'Read it',
  'build-read': 'Read it',
  'fix-opened': 'Opened a fix as a pull request',
  'item-checked': 'Checked it',
};

/** Whether a thing the tracker shows is one of this computer's own runs, which has its row already. */
function isOwn(d: BotTeamDid, known: BotRunRow[]): boolean {
  const target = d.target;
  if (!target) return false;
  // Its mark is there as soon as a run takes it, whatever comes of the run.
  const marked = d.kind === 'merged-read' || d.kind === 'build-read';
  return known.some(
    (r) =>
      r.botId === d.botId &&
      jobKey({ itemId: r.itemId, repo: r.repo ?? null }) === jobKey(target) &&
      (marked ? r.outcome !== 'tried' : r.outcome === 'posted') &&
      (target.version == null || r.pr?.version === target.version),
  );
}

/** What the tracker shows of one bot on colleagues' computers this week; a person is named only where it knows. */
export const weekRows = (
  week: BotTeamWeek,
  botId: string,
  known: BotRunRow[],
): RunRow[] =>
  week.did
    .filter((d) => d.botId === botId && !isOwn(d, known))
    .map((d, i) => ({
      ...UNKNOWN,
      key: `did:${d.kind}:${d.url ?? ''}:${d.at}:${i}`,
      at: d.at,
      itemId: null,
      repo: null,
      title: d.what.charAt(0).toUpperCase() + d.what.slice(1),
      said: DID[d.kind],
      ranWith: computerOf(d.by),
      url: d.url,
      state: 'posted' as const,
    }));

export const newestFirst = (rows: RunRow[]): RunRow[] =>
  [...rows].sort((a, b) => b.at.localeCompare(a.at));
