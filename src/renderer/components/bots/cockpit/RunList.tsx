import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BotCard,
  BotRunRow,
  BotsView,
  BotTeam,
  BotTeamWeek,
} from '../../../../shared/botView';
import { api } from '../../../api';
import { compact, dateTime, eur } from '../../../format';
import { useStore } from '../../../store';
import { HelpTip } from '../../ui';
import { ItemId, Refused, RiskTags } from '../BotBits';
import { trackerWords } from '../../../../shared/trackers';
import {
  knownRuns,
  newestFirst,
  ownRows,
  triageRows,
  weekRows,
  type RunRow,
} from '../runRows';
import { botError } from '../useBotActions';

type Filter = 'here' | 'team' | 'failed';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'here', label: 'This computer' },
  { key: 'team', label: 'Whole team' },
  { key: 'failed', label: 'Failed' },
];

type Own = { rows: BotRunRow[]; more: boolean };

/**
 * One bot's runs on this computer, as many as were asked for. Read again, as many as are shown, when something on this
 * computer changed (`stamp`): what was shown stays until the new answer is there.
 */
function useOwnRuns(
  project: string,
  botId: string,
  failed: boolean,
  stamp: string,
) {
  const [got, setGot] = useState<(Own & { failed: boolean }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const shown = useRef(0);
  const asked = useRef(0);
  const load = async (atLeast: number) => {
    const n = (asked.current += 1);
    try {
      let rows: BotRunRow[] = [];
      let more = true;
      let skip = 0;
      while (more && (skip === 0 || rows.length < atLeast)) {
        const r = await api().invoke('bot:runs', project, botId, {
          ...(failed ? { failed: true } : {}),
          skip,
        });
        rows = knownRuns(rows, r.rows);
        skip += r.rows.length;
        more = r.more && r.rows.length > 0;
      }
      if (n !== asked.current) return;
      shown.current = rows.length;
      setGot({ rows, more, failed });
      setError(null);
    } catch (e) {
      if (n === asked.current) setError(botError(e));
    }
  };
  const was = useRef(failed);
  useEffect(() => {
    if (was.current !== failed) shown.current = 0;
    was.current = failed;
    void load(shown.current);
    return () => {
      asked.current += 1;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `load` is new each time the list is drawn
  }, [project, botId, failed, stamp, again]);
  return {
    // Another filter's rows are not this one's.
    own: got && got.failed === failed ? got : null,
    error,
    retry: () => setAgain((x) => x + 1),
    more: () => load(shown.current + 1),
  };
}

type Team =
  | { state: 'loading' }
  | { state: 'failed'; why: string }
  | { state: 'ok'; week: BotTeamWeek }
  | { state: 'ok'; triage: BotTeam };

function RunLine({
  r,
  onRetry,
  given,
}: {
  r: RunRow;
  onRetry: () => void;
  /** What came of Try again on this row, once it was used. */
  given: { ok: true } | { ok: false; why: string } | undefined;
}) {
  const go = useStore((s) => s.go);
  const what = (
    <>
      {r.itemId !== null && <ItemId id={r.itemId} repo={r.repo} />}{' '}
      <span className="bot-run-title">{r.title}</span>
    </>
  );
  const open = r.open;
  const url = r.url;
  return (
    <tr>
      <td className="muted small">{dateTime(r.at)}</td>
      <td className="bot-run-item" title={r.title}>
        {open || url ? (
          <button
            type="button"
            className="link bot-run-open"
            onClick={() =>
              open
                ? go(open)
                : void api().invoke('shell:openExternal', url as string)
            }
          >
            {what}
          </button>
        ) : (
          <span className="bot-run-open">{what}</span>
        )}
      </td>
      <td>
        <span className="bot-said">
          <span className="bot-run-line">
            <span className={`bot-mark is-${r.state}`} aria-hidden="true" />
            <span>{r.said ?? (r.size || r.risk ? 'Triaged' : 'Posted')}</span>
          </span>
          <RiskTags size={r.size} risk={r.risk} />
          {given?.ok ? (
            <span className="muted small" role="status">
              Given to the bot again
            </span>
          ) : (
            r.retry && (
              <button
                type="button"
                className="link"
                aria-label={`Try again: ${r.title}`}
                onClick={onRetry}
              >
                Try again
              </button>
            )
          )}
        </span>
        {given?.ok === false && <Refused why={given.why} />}
      </td>
      <td className="muted">{r.ranWith}</td>
      <td className="num">{r.tokens ? compact(r.tokens) : ''}</td>
      <td className="num">{r.eur !== null ? eur(r.eur) : ''}</td>
      <td className="num muted">{r.took ?? ''}</td>
    </tr>
  );
}

/**
 * The bot's runs, newest first. What the tracker shows of colleagues' computers is asked for only when Whole team is
 * chosen, once: it can take up to 51 requests.
 */
export function RunList({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const go = useStore((s) => s.go);
  const botId = card.bot.id;
  const triage = card.bot.kind === 'triage';
  const isAuditor = card.bot.kind === 'auditor';
  const { tracker } = trackerWords(view);
  const [filter, setFilter] = useState<Filter>('here');
  // Every event of the bots brings a new view: the runs are read again only when it says something else. The step of a
  // running run is told apart from that.
  const stamp = useMemo(
    () => JSON.stringify({ ...view, running: view.running?.runId }),
    [view],
  );
  const { own, error, retry, more } = useOwnRuns(
    project,
    botId,
    filter === 'failed',
    stamp,
  );
  const [team, setTeam] = useState<Team | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const askTeam = async () => {
    setTeam({ state: 'loading' });
    let next: Team;
    try {
      next = triage
        ? { state: 'ok', triage: await api().invoke('bot:team', project) }
        : { state: 'ok', week: await api().invoke('bot:teamWeek', project) };
    } catch (e) {
      next = { state: 'failed', why: botError(e) };
    }
    if (live.current) setTeam(next);
  };
  const choose = (f: Filter) => {
    setFilter(f);
    if (f === 'team' && team === null) void askTeam();
  };
  const [given, setGiven] = useState<
    Record<string, { ok: true } | { ok: false; why: string }>
  >({});
  const giveBack = async (r: RunRow) => {
    if (!r.retry) return;
    const { itemId, repo } = r.retry;
    let came: (typeof given)[string] = { ok: true };
    try {
      await api().invoke('bot:retry', project, itemId, botId, repo);
    } catch (e) {
      came = { ok: false, why: botError(e) };
    }
    setGiven((g) => ({ ...g, [r.key]: came }));
  };

  const mine = own ? ownRows(view, own.rows) : [];
  const theirs =
    filter !== 'team' || team?.state !== 'ok'
      ? []
      : 'week' in team
        ? weekRows(team.week, botId)
        : triageRows(team.triage);
  const rows = theirs.length > 0 ? newestFirst([...mine, ...theirs]) : mine;
  const waits = !own && !error;
  return (
    <section aria-label="Runs" className="bots-section">
      <div className="bot-runs-head">
        <h2 className="home-band-title">Runs</h2>
        <div className="bot-filters" role="group" aria-label="Which runs">
          {/* The tracker knows nothing of the Security auditor. */}
          {FILTERS.filter((f) => !isAuditor || f.key !== 'team').map((f) => (
            <button
              key={f.key}
              type="button"
              className="bot-filter"
              aria-pressed={filter === f.key}
              onClick={() => choose(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {filter === 'team' && team?.state === 'loading' && (
        <p role="status" className="muted small">
          Asking {tracker} what the bot did on your colleagues&rsquo;
          computers&hellip;
        </p>
      )}
      {filter === 'team' && team?.state === 'failed' && (
        <p role="alert" className="small text-red">
          Could not ask {tracker} what the bot did: {team.why}{' '}
          <button type="button" className="link" onClick={() => void askTeam()}>
            Try again
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="small text-red">
          The runs could not be read: {error}{' '}
          <button type="button" className="link" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {rows.length > 0 ? (
        <div className="card bot-table-box">
          <table className="bot-runs" aria-label="Runs">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">{isAuditor ? 'Part' : 'Started by'}</th>
                <th scope="col">What came of it</th>
                <th scope="col">
                  {/* Of a colleague's run nothing is known but the computer. */}
                  {filter === 'team' ? 'Agent, or whose computer' : 'Agent'}
                </th>
                <th scope="col" className="num">
                  Tokens{' '}
                  <HelpTip label="Tokens">
                    <p>
                      Everything the agent read and wrote in the run. Empty when
                      it used none, or when that is not known.
                    </p>
                  </HelpTip>
                </th>
                <th scope="col" className="num">
                  Cost{' '}
                  <HelpTip label="Cost of a run">
                    <p>
                      The run&rsquo;s tokens at Shellie&rsquo;s own prices.
                      Empty when that is not known: Shellie has no price for the
                      model, or the run was cut off.
                    </p>
                  </HelpTip>
                </th>
                <th scope="col" className="num">
                  How long{' '}
                  <HelpTip label="How long">
                    <p>From the start of the run until it ended.</p>
                  </HelpTip>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <RunLine
                  key={r.key}
                  r={r}
                  given={given[r.key]}
                  onRetry={() => void giveBack(r)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : waits ? (
        <p className="muted">Loading&hellip;</p>
      ) : (
        !error &&
        !(filter === 'team' && team?.state !== 'ok') && (
          <p className="muted">
            {filter === 'failed'
              ? 'No run failed on this computer.'
              : filter === 'team'
                ? 'No runs on any computer yet.'
                : 'No runs on this computer yet.'}
          </p>
        )
      )}
      {own?.more && (
        <div>
          <button type="button" className="btn" onClick={() => void more()}>
            Show more
          </button>
        </div>
      )}
      {filter === 'team' && team?.state === 'ok' && (
        <p className="muted small">
          What {tracker} shows of your colleagues&rsquo; computers in the last{' '}
          {triage ? '14' : '7'} days. What a run cost stays on the computer that
          ran it.
          {'week' in team &&
            team.week.unread.length > 0 &&
            ` Could not read: ${team.week.unread.join(', ')}.`}{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ kind: 'bot-team' })}
          >
            All bots, the team this week
          </button>
        </p>
      )}
    </section>
  );
}
