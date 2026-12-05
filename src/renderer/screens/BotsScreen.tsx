import { useMemo } from 'react';
import type { BotsView, BotTeam } from '../../shared/botView';
import type { BotRisk, BotSize } from '../../shared/botTags';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import {
  BotFact,
  BotStateLine,
  ItemId,
  RiskTags,
} from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import {
  nowLine,
  outcomeWords,
  shellieOf,
  theTeam,
  thisComputer,
  usageWords,
  waitingForYou,
  weekWords,
} from '../components/bots/botWords';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState, useBotTeam } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { compact, dateTime } from '../format';
import { useStore, type Screen } from '../store';

const CHIP = {
  on: 'On here',
  'off-here': 'Off here',
  'needs-tick': 'Waits for your tick',
  'not-on': 'Not on here',
} as const;

type Row = {
  key: string;
  at: string;
  itemId: number;
  title: string;
  ranOn: string;
  said: string | null;
  failed: boolean;
  size: BotSize | null;
  risk: BotRisk | null;
  tokens: number | null;
  open: Screen | null;
  retry: boolean;
};

/** This computer's runs and what Azure DevOps shows of colleagues' computers, newest first, an item once. */
export function runRows(v: BotsView, team: BotTeam | null): Row[] {
  const mine: Row[] = v.runs.map((r) => ({
    key: `run:${r.id}`,
    at: r.endedAt ?? r.startedAt,
    itemId: r.itemId,
    title: r.itemTitle,
    ranOn: 'This computer',
    said: r.outcome === 'posted' ? null : outcomeWords(r),
    failed: r.outcome === 'failed',
    size: r.size,
    risk: r.risk,
    tokens: r.tokens,
    open: r.outcome === 'running' ? null : { kind: 'bot-run', runId: r.id },
    retry: r.outcome === 'failed',
  }));
  const posted = new Set(
    v.runs.filter((r) => r.outcome === 'posted').map((r) => r.itemId),
  );
  const theirs: Row[] = [
    ...(team?.claims ?? []).map((c) => ({
      key: `claim:${c.itemId}`,
      at: c.since,
      itemId: c.itemId,
      title: c.title,
      ranOn: shellieOf(c.by).replace('Shellie', 'computer'),
      said: 'Triaging…',
      failed: false,
      size: null,
      risk: null,
      tokens: null,
      open: null,
      retry: false,
    })),
    ...(team?.triaged ?? [])
      .filter((t) => !posted.has(t.itemId))
      .map((t) => ({
        key: `item:${t.itemId}`,
        at: t.at,
        itemId: t.itemId,
        title: t.title,
        ranOn: shellieOf(t.by).replace('Shellie', 'computer'),
        said: null,
        failed: false,
        size: t.size,
        risk: t.risk,
        tokens: null,
        open: { kind: 'bot-run', itemId: t.itemId } as Screen,
        retry: false,
      })),
  ];
  return [...mine, ...theirs].sort((a, b) => b.at.localeCompare(a.at));
}

/** Bots: the project's bots, on this computer and across the team (board 1). */
export function BotsScreen() {
  const go = useStore((s) => s.go);
  const { view, failed, retry, project } = useBotsState();
  const { team, failed: teamFailed } = useBotTeam(
    view && view.bots.length > 0 ? project : null,
  );
  const { act, run, busy, error } = useBotActions(project);
  const rows = useMemo(() => (view ? runRows(view, team) : []), [view, team]);
  const back = <BotBack to={{ kind: 'project' }} label="Project" />;
  if (project === null || view === null)
    return (
      <BotsLoading title="Bots" failed={failed} retry={retry} before={back} />
    );
  const s = view.settings;
  const now = nowLine(view, team);
  const waits = waitingForYou(view);
  const here = thisComputer(view);
  const crew = theTeam(view);
  return (
    <div className="page bots">
      <PageHeader
        inline
        title="Bots"
        before={back}
        after={
          <span className="muted small bots-sub">
            {view.project} · kept in the project&rsquo;s brain, so your
            colleagues have the same bots
          </span>
        }
        commands={
          s.enabled ? (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => go({ kind: 'bot-setup' })}
              >
                Change setup
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void run(() => api().invoke('bot:pause', project, !s.paused))
                }
              >
                {s.paused ? 'Carry on' : 'Pause on this computer'}
              </button>
            </>
          ) : (
            view.bots.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => go({ kind: 'bot-setup' })}
              >
                Let this computer run them
              </button>
            )
          )
        }
      />
      <div className="page-body bots-body">
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        <section className="card bot-facts" aria-label="Now">
          <BotFact label="This computer" sub={here.sub}>
            {here.text}
          </BotFact>
          <BotFact
            label="Today, here"
            sub="the bots’ own limit · dreaming has its own"
          >
            {usageWords(view)}
          </BotFact>
          <BotFact label="The team" sub={crew.sub}>
            {crew.text}
          </BotFact>
          <div className="bot-fact">
            <span className="muted small">Now</span>
            <BotStateLine line={now} onAction={act} busy={busy} />
          </div>
        </section>

        <section aria-label="Waiting for you" className="bots-section">
          <h2 className="home-band-title">Waiting for you</h2>
          {waits.length === 0 ? (
            <p className="muted">Nothing waits for you.</p>
          ) : (
            <div className="card bot-waits">
              {waits.map((w) => (
                <BotStateLine
                  key={w.text}
                  line={w}
                  onAction={act}
                  busy={busy}
                />
              ))}
            </div>
          )}
        </section>

        <section aria-label="Bots" className="bots-section">
          <h2 className="home-band-title">Bots</h2>
          {view.bots.length === 0 ? (
            <div className="card bot-waits">
              <BotStateLine line={now} onAction={act} busy={busy} />
            </div>
          ) : (
            view.bots.map((b) => (
              <div key={b.bot.id} className="card bot-card">
                <BotAvatar
                  creature={b.creature}
                  size={64}
                  dim={b.state !== 'on'}
                />
                <div className="bot-card-words">
                  <span className="bot-card-name">
                    {b.bot.name}
                    <span
                      className={`tag ${b.state === 'on' ? 'tag-green' : b.state === 'needs-tick' ? 'tag-warn' : 'tag-muted'}`}
                    >
                      {CHIP[b.state]}
                    </span>
                  </span>
                  <span>
                    Reads each new work item against the brain and the code, and
                    says what it found in one comment.
                  </span>
                  <span className="muted small">
                    Starts when a work item is new · writes one comment and
                    three tags · changes nothing else
                  </span>
                </div>
                <span className="muted small bot-card-week">
                  {weekWords(b.week)}
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => go({ kind: 'bot', botId: b.bot.id })}
                >
                  Open
                </button>
              </div>
            ))
          )}
        </section>

        {(view.bots.length > 0 || view.runs.length > 0) && (
          <section aria-label="Runs" className="bots-section">
            <div className="home-band-head">
              <h2 className="home-band-title">Runs</h2>
              <span className="muted small">
                tokens are shown for runs on this computer
              </span>
            </div>
            {teamFailed && (
              <p className="muted small" role="status">
                Could not ask Azure DevOps what your colleagues&rsquo; computers
                did. These are this computer&rsquo;s runs.
              </p>
            )}
            {rows.length === 0 ? (
              <p className="muted">
                No runs yet. A bot starts when a work item is new.
              </p>
            ) : (
              <table className="card bot-runs">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Work item</th>
                    <th scope="col">Ran on</th>
                    <th scope="col">What it said</th>
                    <th scope="col" className="num">
                      Tokens
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td className="muted small">{dateTime(r.at)}</td>
                      <td className="bot-run-item">
                        {r.open ? (
                          <button
                            type="button"
                            className="link bot-run-open"
                            onClick={() => r.open && go(r.open)}
                          >
                            <ItemId id={r.itemId} /> {r.title}
                          </button>
                        ) : (
                          <span>
                            <ItemId id={r.itemId} /> {r.title}
                          </span>
                        )}
                      </td>
                      <td className="muted">{r.ranOn}</td>
                      <td>
                        <span className="bot-said">
                          {r.said && (
                            <span className={r.failed ? 'text-warn' : 'muted'}>
                              {r.said}
                            </span>
                          )}
                          <RiskTags size={r.size} risk={r.risk} />
                          {r.retry && (
                            <button
                              type="button"
                              className="link"
                              disabled={busy}
                              onClick={() =>
                                void run(() =>
                                  api().invoke('bot:retry', project, r.itemId),
                                )
                              }
                            >
                              Try again
                            </button>
                          )}
                        </span>
                      </td>
                      <td className="num mono muted">
                        {r.tokens ? compact(r.tokens) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
