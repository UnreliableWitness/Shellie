import { fixSaid, isBuildKey } from '../../../shared/botFix';
import { prSaid } from '../../../shared/botPr';
import { newerRun } from '../../../shared/botRetry';
import type { BotRisk, BotSize } from '../../../shared/botTags';
import { jobKey } from '../../../shared/botTracker';
import type { BotsView, BotTeam } from '../../../shared/botView';
import { wikiSaid } from '../../../shared/botWiki';
import type { Screen } from '../../store';
import { computerOf, customSaid, outcomeWords } from './botWords';
import { KEEPER_SAID } from './KeeperCards';

/** One run in a list: this computer's own, or what the tracker shows of a colleague's. */
export type RunRow = {
  key: string;
  at: string;
  itemId: number;
  /** The repository the item's number counts in (GitHub); null on Azure DevOps. */
  repo: string | null;
  title: string;
  ranOn: string;
  said: string | null;
  failed: boolean;
  size: BotSize | null;
  risk: BotRisk | null;
  tokens: number | null;
  open: Screen | null;
  retry: boolean;
  /** The bot that ran; null for a colleague's computer, where the tracker does not say which. */
  botId: string | null;
  running: boolean;
  /** It ended as it should: what it says is a result, not a reason it did not post. */
  done: boolean;
};

/** This computer's runs and what the tracker shows of colleagues' computers, newest first, an item once. */
export function runRows(v: BotsView, team: BotTeam | null): RunRow[] {
  const isTriage = (botId: string) =>
    (v.bots.find((b) => b.bot.id === botId)?.bot.kind ?? 'triage') === 'triage';
  // A run that is going has no row of its own in the first moments.
  const going =
    v.running?.kind === 'run' && v.running.botId !== null
      ? [
          { ...v.running, botId: v.running.botId, outcome: 'running' },
          ...v.runs,
        ]
      : v.runs;
  const mine: RunRow[] = v.runs.map((r) => ({
    key: `run:${r.id}`,
    at: r.endedAt ?? r.startedAt,
    itemId: r.itemId,
    repo: r.repo ?? null,
    title: r.itemTitle,
    ranOn: 'This computer',
    // A keeper's or a custom bot's run says what it came to; a Triage's that posted says it with its tags.
    said:
      r.outcome === 'posted'
        ? r.keeper
          ? KEEPER_SAID[r.keeper]
          : r.custom
            ? r.fix
              ? fixSaid(r.fix)
              : r.wiki
                ? wikiSaid(r.wiki.change)
                : r.pr
                  ? prSaid({
                      nothing: r.custom.nothing,
                      findings: r.pr.findings.length,
                    })
                  : customSaid(r.custom)
            : null
        : outcomeWords({ ...r, triage: isTriage(r.botId) }),
    done: r.outcome === 'posted',
    failed: r.outcome === 'failed',
    size: r.size,
    risk: r.risk,
    tokens: r.tokens,
    open: r.outcome === 'running' ? null : { kind: 'bot-run', runId: r.id },
    // A build stays marked whatever this computer forgets, so Try again would do nothing: a try is the way.
    // Nor is it offered when a newer run has the target, or had it.
    retry:
      r.outcome === 'failed' &&
      !isBuildKey(r.itemId) &&
      newerRun(going, {
        botId: r.botId,
        itemId: r.itemId,
        repo: r.repo ?? null,
      }) === null,
    botId: r.botId,
    running: r.outcome === 'running',
  }));
  // What colleagues' computers show here is Triage's work: only this computer's own triage of an item replaces it.
  const keyOf = (t: { itemId: number; repo?: string | null }) =>
    jobKey({ itemId: t.itemId, repo: t.repo ?? null });
  const posted = new Set(
    v.runs
      .filter((r) => r.outcome === 'posted' && !r.custom && !r.keeper)
      .map(keyOf),
  );
  const theirs: RunRow[] = [
    ...(team?.claims ?? []).map((c) => ({
      key: `claim:${keyOf(c)}`,
      at: c.since,
      itemId: c.itemId,
      repo: c.repo ?? null,
      title: c.title,
      ranOn: computerOf(c.by),
      said: 'Triaging…',
      failed: false,
      size: null,
      risk: null,
      tokens: null,
      open: null,
      retry: false,
      botId: null,
      running: true,
      done: false,
    })),
    ...(team?.triaged ?? [])
      .filter((t) => !posted.has(keyOf(t)))
      .map((t) => ({
        key: `item:${keyOf(t)}`,
        at: t.at,
        itemId: t.itemId,
        repo: t.repo ?? null,
        title: t.title,
        ranOn: computerOf(t.by),
        said: null,
        failed: false,
        size: t.size,
        risk: t.risk,
        tokens: null,
        open: {
          kind: 'bot-run',
          itemId: t.itemId,
          ...(t.repo ? { repo: t.repo } : {}),
        } as Screen,
        retry: false,
        botId: null,
        running: false,
        done: true,
      })),
  ];
  return [...mine, ...theirs].sort((a, b) => b.at.localeCompare(a.at));
}
