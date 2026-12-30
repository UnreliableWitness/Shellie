import { capital } from '../../../shared/text';
import { auditKey, isAuditKey, PLAN_PART } from '../../../shared/botAudit';
import { wouldAsk } from '../../../shared/botImplement';
import { fixSaid, isBuildKey } from '../../../shared/botFix';
import { prSaid } from '../../../shared/botPr';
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
import {
  computerOf,
  customSaid,
  implementSaid,
  keeperAnswerWords,
  outcomeWords,
} from './botWords';
import { inSentence } from './botLine';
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
  // The item changed while the Implementer read it: no other computer was involved.
  if (r.botId === 'implementer' && r.outcome === 'lost-claim' && r.reason)
    return r.reason;
  if (isAuditKey(r.itemId) && r.outcome === 'posted')
    return r.itemId === auditKey(PLAN_PART) ? 'Made the plan' : 'Looked at it';
  const result = r.implement
    ? implementSaid(r)
    : r.keeper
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
  if (r.outcome === 'posted')
    return r.keeperAnswer
      ? `${result} · ${keeperAnswerWords(r.keeperAnswer)}`
      : result;
  // Practice is there to be judged: the list says what it would have done.
  if (r.outcome === 'tried' && r.shadow && result !== null)
    return `Practice run: ${wouldAsk(r) ? inSentence(result) : result}`;
  return outcomeWords({ ...r, triage: !r.keeper && !r.custom });
}

/** This computer's runs of a bot, as rows. */
export function ownRows(v: BotsView, runs: BotRunRow[]): RunRow[] {
  const kind = new Map(v.bots.map((b) => [b.bot.id, b.bot.kind]));
  // A run that is going has no row of its own in the first moments, so no run says yet that it is newer.
  const going = v.running?.kind === 'run' ? v.running : null;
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
      // Nor is it offered when a newer run has the target, or had it. One that is a person's try starts on its page.
      retry:
        r.outcome === 'failed' &&
        !isBuildKey(r.itemId) &&
        !r.newer &&
        !r.byTry &&
        !(going?.botId === r.botId && jobKey(going) === jobKey(r))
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
 * What the tracker shows of Triage on colleagues' computers: what this computer triaged is among its own runs. The
 * tracker only says who changed an item last, which need not be the computer that ran the bot, so nobody is named.
 */
export function triageRows(team: BotTeam): RunRow[] {
  return [
    ...team.claims.map((c): RunRow => ({
      ...UNKNOWN,
      key: `claim:${jobKey(c)}`,
      at: c.since,
      itemId: c.itemId,
      repo: c.repo ?? null,
      title: c.title,
      said: 'Triaging…',
      ranWith: computerOf(null),
      state: 'running',
    })),
    ...team.triaged
      .filter((t) => !t.mine)
      .map((t): RunRow => ({
        ...UNKNOWN,
        key: `item:${jobKey(t)}`,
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

/** What the tracker shows of one bot on colleagues' computers this week; a person is named only where it knows. */
export const weekRows = (week: BotTeamWeek, botId: string): RunRow[] =>
  week.did
    .filter((d) => d.botId === botId && !d.mine)
    .map((d, i) => ({
      ...UNKNOWN,
      key: `did:${d.kind}:${d.url ?? ''}:${d.at}:${i}`,
      at: d.at,
      itemId: null,
      repo: null,
      title: capital(d.what),
      said: DID[d.kind],
      ranWith: computerOf(d.by),
      url: d.url,
      state: 'posted' as const,
    }));

export const newestFirst = (rows: RunRow[]): RunRow[] =>
  [...rows].sort((a, b) => b.at.localeCompare(a.at));
