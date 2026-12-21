import { fixSaid, isBuildKey } from '../../shared/botFix';
import { itemName, prSaid } from '../../shared/botPr';
import { newerRun } from '../../shared/botRetry';
import { wikiSaid } from '../../shared/botWiki';
import { useMemo, useState } from 'react';
import { blocksOf, botDoes, NEW_BOT, readyBot } from '../../shared/bots';
import type { BotsView, BotTeam } from '../../shared/botView';
import type { BotRisk, BotSize } from '../../shared/botTags';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotStateLine, ItemId, RiskTags } from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { KEEPER_SAID } from '../components/bots/KeeperCards';
import {
  WaitingList,
  waitingCount,
  waitingItems,
} from '../components/bots/WaitingList';
import {
  botsDo,
  chipOf,
  computerNearer,
  holdWords,
  keeperWeekWords,
  needsAgent,
  nowLine,
  stripLine,
  customSaid,
  outcomeWords,
  computerOf,
  theTeam,
  thisComputer,
  usageWords,
  waitingForYou,
  shadowRunsWords,
  weekCost,
  weekWords,
} from '../components/bots/botWords';
import { useBotActions } from '../components/bots/useBotActions';
import {
  useBotsState,
  useBotTeam,
  useTrackerWords,
} from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { compact, dateTime, plural } from '../format';
import { jobKey } from '../../shared/botTracker';
import { useStore, type Screen } from '../store';

type Row = {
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
  /** The bot that ran; null for a colleague's computer, where Azure DevOps does not say which. */
  botId: string | null;
  running: boolean;
  /** It ended as it should: what it says is a result, not a reason it did not post. */
  done: boolean;
};

/** This computer's runs and what Azure DevOps shows of colleagues' computers, newest first, an item once. */
export function runRows(v: BotsView, team: BotTeam | null): Row[] {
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
  const mine: Row[] = v.runs.map((r) => ({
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
  const theirs: Row[] = [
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

const DAY_MS = 24 * 60 * 60_000;
const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/** This computer's runs of the last seven days, a day each, oldest first; tries and stopped runs are left out. */
export function weekDays(
  runs: BotsView['runs'],
  now: Date,
): { key: string; day: string; posted: number; failed: number }[] {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getTime() - (6 - i) * DAY_MS);
    return {
      key: dayKey(d),
      day: d.toLocaleDateString('en-US', { weekday: 'short' }),
      posted: 0,
      failed: 0,
    };
  });
  for (const r of runs) {
    const day = days.find((d) => d.key === dayKey(new Date(r.startedAt)));
    if (!day) continue;
    if (r.outcome === 'posted') day.posted += 1;
    else if (r.outcome === 'failed') day.failed += 1;
  }
  return days;
}

const BAR_PX = 36;
/** A bar's height: the busiest day fills the tile, a day with nothing keeps a hairline. */
const barPx = (n: number, top: number): number =>
  n === 0 ? 2 : Math.max(4, Math.round((n / Math.max(top, 1)) * BAR_PX));

/** "1 bot · working", "3 bots · 1 waits for your tick"; nothing while the crew is only offers. */
function crewLine(v: BotsView): string {
  if (v.bots.length === 0) return '';
  const ticks = v.bots.filter((b) => b.state === 'needs-tick').length;
  return [
    plural(v.bots.length, 'bot'),
    v.running?.kind === 'run' ? 'one is working' : null,
    ticks > 0
      ? `${ticks} ${ticks === 1 ? 'waits' : 'wait'} for your tick`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** How a run ended, as a mark before its row. */
function RunMark({ row }: { row: Row }) {
  const [cls, label] = row.failed
    ? ['is-failed', 'Failed']
    : row.running
      ? ['is-running', 'Running']
      : row.said && !row.done
        ? ['is-other', 'Not posted']
        : ['is-posted', row.said ? 'Done' : 'Posted'];
  return <span className={`bot-mark ${cls}`} role="img" aria-label={label} />;
}

/** Bots: the project's bots, on this computer and across the team (board 1). */
export function BotsScreen() {
  const go = useStore((s) => s.go);
  const { view, failed, retry, project } = useBotsState();
  const words = useTrackerWords();
  const { team, failed: teamFailed } = useBotTeam(
    view && view.bots.length > 0 ? project : null,
  );
  const { act, run, busy, error } = useBotActions(project);
  const rows = useMemo(() => (view ? runRows(view, team) : []), [view, team]);
  const [show, setShow] = useState('all');
  /** The reason being typed for a pause of the whole team; null while that is not asked. */
  const [pausing, setPausing] = useState<string | null>(null);
  const week = useMemo(
    () => weekDays(view?.runs ?? [], new Date()),
    [view?.runs],
  );
  const back = <BotBack to={{ kind: 'project' }} label="Project" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="Bots"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const s = view.settings;
  const pauseTeam = async () => {
    if (pausing === null) return;
    const reason = pausing.trim() || null;
    if (await run(() => api().invoke('bot:teamPause', project, { reason })))
      setPausing(null);
  };
  const waits = waitingForYou(view);
  const now = stripLine(view, team);
  const asks = view.proposals.length + view.questions.length;
  const waiting = waitingItems(project, view, waits);
  // Nothing to count yet (no brain, no bot, or bots not on here and nothing ran): one sentence and the way on.
  const empty =
    view.running === null &&
    view.runs.length === 0 &&
    // A pause for the whole team is said to every colleague, with the way to resume.
    view.teamPause === null &&
    (view.brain === null
      ? !view.brainOutdated && !s.enabled
      : view.bots.length === 0 || !s.enabled);
  const emptyLine = empty ? nowLine(view, team) : null;
  const canPauseTeam =
    !empty &&
    view.brain !== null &&
    view.bots.length > 0 &&
    view.teamPause === null;
  // No bot yet, but the crew offers some: the offers are the way on.
  const offersOnly =
    view.brain !== null && view.bots.length === 0 && view.addable.length > 0;
  const here = thisComputer(view);
  const crew = theTeam(view);
  const weekRuns = week.reduce((n, d) => n + d.posted + d.failed, 0);
  const weekFailed = week.reduce((n, d) => n + d.failed, 0);
  const weekTop = Math.max(...week.map((d) => d.posted + d.failed));
  const limit = view.usage.limit;
  // This computer's limit for all projects, when it is the nearer one: the tile shows both, the meter that one.
  const nearer = computerNearer(view);
  const meter = nearer
    ? nearer.share
    : limit.kind === 'tokens' && limit.perDay > 0
      ? view.usage.tokens / limit.perDay
      : null;
  const creatureOf = (botId: string | null) =>
    (view.bots.find((b) => b.bot.id === botId) ?? view.bots[0])?.creature;
  // One chip per bot only when there is more than one; "Failed" only when something did.
  const filters = [
    { id: 'all', label: 'All' },
    ...(view.bots.length > 1
      ? view.bots.map((b) => ({ id: `bot:${b.bot.id}`, label: b.bot.name }))
      : []),
    ...(rows.some((r) => r.failed) ? [{ id: 'failed', label: 'Failed' }] : []),
    ...(rows.some((r) => r.ranOn !== 'This computer')
      ? [{ id: 'here', label: 'This computer' }]
      : []),
  ];
  const picked = filters.some((f) => f.id === show) ? show : 'all';
  const shown = rows.filter((r) =>
    picked === 'all'
      ? true
      : picked === 'failed'
        ? r.failed
        : picked === 'here'
          ? r.ranOn === 'This computer'
          : r.botId === picked.slice(4),
  );
  return (
    <div className="page bots">
      <PageHeader
        inline
        title="Bots"
        before={back}
        after={
          <span className="muted small bots-sub">
            {view.project} ·{' '}
            {view.brain
              ? 'kept in the project’s brain, so your colleagues have the same bots'
              : view.brainOutdated
                ? 'its brain needs a newer Shellie'
                : 'bots are kept in a project’s brain, and this one has none yet'}
          </span>
        }
        commands={
          <>
            {s.enabled ? (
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
                    void run(() =>
                      api().invoke('bot:pause', project, !s.paused),
                    )
                  }
                >
                  {s.paused ? 'Carry on' : 'Pause on this computer'}
                </button>
              </>
            ) : (
              view.bots.length > 0 &&
              !empty && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => go({ kind: 'bot-setup' })}
                >
                  Let this computer run them
                </button>
              )
            )}
          </>
        }
      />
      <div className="page-body bots-body">
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        {emptyLine && (
          <section aria-label="Now" className="card bots-empty">
            <p className="bots-empty-what">{botsDo(words)}</p>
            {/* Bots not on here: where they run instead. */}
            {view.bots.length > 0 && emptyLine.sub && (
              <p className="muted small">{emptyLine.sub}</p>
            )}
            {offersOnly ? (
              <p className="muted small">
                Add a ready-made bot from the crew, or make your own.
              </p>
            ) : (
              emptyLine.action && (
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      act(emptyLine.action!.kind, emptyLine.action!.botId)
                    }
                  >
                    {emptyLine.action.label}
                  </button>
                </div>
              )
            )}
          </section>
        )}
        {!empty && (
          <section aria-label="Now" className="bots-now">
            {now && (
              <div className="card bot-strip">
                <BotStateLine line={now} onAction={act} busy={busy} />
              </div>
            )}
            <div className="bot-tiles">
              <div className="card bot-stat">
                <span className="muted small">Today, on this computer</span>
                <span className="bot-stat-big">{usageWords(view)}</span>
                {meter !== null && (
                  <span
                    className={`bot-meter${meter >= 1 ? ' is-full' : ''}`}
                    aria-hidden="true"
                  >
                    <span style={{ width: `${Math.min(1, meter) * 100}%` }} />
                  </span>
                )}
                <span className="muted small">
                  {nearer
                    ? nearer.text
                    : 'the bots’ own limit · dreaming has its own'}
                </span>
                <span className="bot-stat-here">
                  <span className="muted small">This computer</span>
                  <span>{here.text}</span>
                  <span className="muted small">{here.sub}</span>
                  {/* The quieter second choice: any colleague may stop the bots on every computer. */}
                  {canPauseTeam && pausing === null && (
                    <button
                      type="button"
                      className="link bot-stat-link"
                      onClick={() => setPausing('')}
                    >
                      Pause for the whole team&hellip;
                    </button>
                  )}
                  {pausing !== null && canPauseTeam && (
                    <section
                      aria-label="Pause for the whole team"
                      className="bot-team-pause"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setPausing(null);
                        }
                      }}
                    >
                      <label htmlFor="bot-team-reason">
                        Why, in a line, if you like. Your colleagues see it.
                      </label>
                      <input
                        id="bot-team-reason"
                        // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by the person, to type the reason
                        autoFocus
                        className="field"
                        maxLength={200}
                        value={pausing}
                        onChange={(e) => setPausing(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void pauseTeam();
                          }
                        }}
                      />
                      <span className="muted small">
                        No bot runs on any computer until someone resumes them.
                        A colleague&rsquo;s computer stops when its brain next
                        syncs, within about 15 minutes. Tries still work.
                      </span>
                      <div className="actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busy}
                          onClick={() => void pauseTeam()}
                        >
                          Pause for everyone
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => setPausing(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </section>
                  )}
                </span>
              </div>
              <div className="card bot-stat">
                <span className="muted small">This week, on this computer</span>
                <div className="bot-week">
                  <span className="bot-stat-big">
                    {plural(weekRuns, 'run')}
                  </span>
                  <span
                    className="bot-days"
                    role="img"
                    aria-label={`Runs a day: ${week.map((d) => `${d.day} ${d.posted + d.failed}`).join(', ')}`}
                  >
                    {week.map((d) => (
                      <span key={d.key} className="bot-day">
                        <span className="bot-day-bars">
                          {d.failed > 0 && (
                            <span
                              className="is-failed"
                              style={{ height: barPx(d.failed, weekTop) }}
                            />
                          )}
                          <span
                            className={d.posted > 0 ? undefined : 'is-none'}
                            style={{ height: barPx(d.posted, weekTop) }}
                          />
                        </span>
                        <span className="bot-day-name">{d.day}</span>
                      </span>
                    ))}
                  </span>
                </div>
                <span className="muted small">
                  {weekFailed > 0
                    ? `${weekFailed} failed`
                    : weekRuns > 0
                      ? 'none failed'
                      : 'nothing ran here this week'}
                </span>
              </div>
              <div className="card bot-stat">
                <span className="muted small">The team</span>
                <span className="bot-stat-big">{crew.text}</span>
                <span className="muted small">{crew.sub}</span>
                {view.bots.length > 0 && (
                  <span className="bot-stat-here">
                    <button
                      type="button"
                      className="link bot-stat-link"
                      onClick={() => go({ kind: 'bot-team' })}
                    >
                      The team this week
                    </button>
                  </span>
                )}
              </div>
            </div>
          </section>
        )}

        {waiting.length > 0 && (
          <section aria-label="Waiting for you" className="bots-section">
            <div className="home-band-head">
              <h2 className="home-band-title">Waiting for you</h2>
              <span className="muted small">
                {waitingCount(waiting.length)}
                {asks > 0 &&
                  ' · any colleague may answer the Brain keeper, the first answer counts'}
              </span>
            </div>
            <WaitingList items={waiting} onAction={act} busy={busy} />
          </section>
        )}

        {(view.bots.length > 0 || view.addable.length > 0) && (
          <section aria-label="The crew" className="bots-section">
            <div className="home-band-head">
              <h2 className="home-band-title">The crew</h2>
              <span className="muted small">{crewLine(view)}</span>
            </div>
            <div className="bot-crew">
              {view.bots.map((b) => {
                const working = view.running?.botId === b.bot.id;
                return (
                  <button
                    key={b.bot.id}
                    type="button"
                    className={`card bot-card${working ? ' is-working' : ''}`}
                    onClick={() => go({ kind: 'bot', botId: b.bot.id })}
                  >
                    <span className="bot-card-top">
                      <span className={`bot-face is-${b.creature}`}>
                        <BotAvatar
                          creature={b.creature}
                          size={64}
                          dim={b.state !== 'on' || needsAgent(b)}
                        />
                      </span>
                      <span className="bot-card-words">
                        <span className="bot-card-name">
                          {b.bot.name}
                          <span
                            className={`tag ${working ? 'tag-green' : chipOf(b).tag}`}
                          >
                            {working ? 'Working' : chipOf(b).text}
                          </span>
                          {b.bot.shadow && (
                            <span className="tag tag-muted">In shadow</span>
                          )}
                        </span>
                        <span className="muted small">{botDoes(b.bot)}</span>
                      </span>
                    </span>
                    <span className="bot-card-foot small">
                      {working && view.running ? (
                        <>
                          <span className="bot-pulse" aria-hidden="true" />
                          Working on{' '}
                          {itemName(
                            view.running.itemId,
                            view.running.itemTitle,
                            view.running.repo,
                          )}
                        </>
                      ) : b.hold && b.state === 'on' ? (
                        <span
                          className={
                            b.hold.why === 'models-unread'
                              ? 'muted'
                              : 'text-warn'
                          }
                        >
                          {holdWords(b.hold, b)}
                        </span>
                      ) : b.lookFailed && b.state === 'on' ? (
                        <span className="text-warn">
                          Cannot look for work: {b.lookFailed}
                        </span>
                      ) : b.notFor && b.state === 'on' ? (
                        <span className="text-warn">{b.notFor}</span>
                      ) : b.bot.shadow ? (
                        <span className="muted">
                          {shadowRunsWords(b.shadowRuns)}
                        </span>
                      ) : b.state === 'not-on' &&
                        b.week.posted + b.week.failed === 0 ? null : (
                        <span className="muted">
                          {b.keeper
                            ? [keeperWeekWords(b.keeper), weekCost(b.week)]
                                .filter(Boolean)
                                .join(' · ')
                            : weekWords(b.week, b.bot)}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
              {view.addable.map((id) => {
                const ready = readyBot(id);
                if (!ready) return null;
                const creature = blocksOf(ready).creature;
                return (
                  <div key={id} className="card bot-card bot-card-add">
                    <span className="bot-card-top">
                      <span className={`bot-face is-${creature}`}>
                        <BotAvatar creature={creature} size={64} dim />
                      </span>
                      <span className="bot-card-words">
                        <span className="bot-card-name">
                          {ready.name}
                          <span className="tag tag-muted">Not in the crew</span>
                        </span>
                        <span className="muted small">{ready.does}</span>
                      </span>
                    </span>
                    <span className="bot-card-foot small">
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() =>
                          void run(() => api().invoke('bot:add', project, id))
                        }
                      >
                        Add {ready.name} to the crew
                      </button>
                      <span className="muted">
                        For every colleague; each ticks before it runs on their
                        computer. It starts in shadow, posting nothing.
                      </span>
                    </span>
                  </div>
                );
              })}
              {view.making && (
                <div className="card bot-card bot-card-add">
                  <span className="bot-card-top">
                    {view.making.draft?.text && (
                      <span className={`bot-face is-${view.making.creature}`}>
                        <BotAvatar
                          creature={view.making.creature}
                          size={64}
                          dim
                        />
                      </span>
                    )}
                    <span className="bot-card-words">
                      <span className="bot-card-name">
                        {view.making.draft?.text
                          ? view.making.bot.name
                          : 'Make a bot'}
                        {view.making.draft?.text && (
                          <span className="tag tag-muted">Your draft</span>
                        )}
                      </span>
                      <span className="muted small">
                        {view.making.draft?.text
                          ? 'A bot you are making. Only you see it until you add it to the crew.'
                          : 'Say what it should do; Shellie drafts the bot for you to try and add.'}
                      </span>
                    </span>
                  </span>
                  <span className="bot-card-foot small">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => go({ kind: 'bot', botId: NEW_BOT })}
                    >
                      {view.making.draft?.text
                        ? 'Open your draft'
                        : 'Make a bot'}
                    </button>
                  </span>
                </div>
              )}
            </div>
          </section>
        )}

        {!empty && (view.bots.length > 0 || view.runs.length > 0) && (
          <section aria-label="Runs" className="bots-section">
            <div className="home-band-head">
              <h2 className="home-band-title">Runs</h2>
              <span className="muted small">
                tokens are shown for runs on this computer
              </span>
            </div>
            {teamFailed && (
              <p className="muted small" role="status">
                Could not ask {words.tracker} what your colleagues&rsquo;
                computers did. These are this computer&rsquo;s runs.
              </p>
            )}
            {filters.length > 2 && (
              <div className="bot-filters" role="group" aria-label="Show">
                {filters.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className="bot-filter"
                    aria-pressed={picked === f.id}
                    onClick={() => setShow(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {shown.length === 0 ? (
              <p className="muted">
                {rows.length === 0
                  ? `No runs yet. A bot starts on a new or closed ${words.item}, a pull request or a failed build.`
                  : 'No runs like that.'}
              </p>
            ) : (
              <table className="card bot-runs">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">What it read</th>
                    <th scope="col">Ran on</th>
                    <th scope="col">What it said</th>
                    <th scope="col" className="num">
                      Tokens
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.key}>
                      <td className="muted small">{dateTime(r.at)}</td>
                      <td className="bot-run-item">
                        {/* Only the title is cut when the cell is narrow: the mark, the bot and the number stay. */}
                        <span className="bot-run-line">
                          <RunMark row={r} />
                          {creatureOf(r.botId) && (
                            <BotAvatar
                              creature={creatureOf(r.botId)!}
                              size={24}
                            />
                          )}
                          {r.open ? (
                            <button
                              type="button"
                              className="link bot-run-open"
                              title={r.title}
                              onClick={() => r.open && go(r.open)}
                            >
                              <ItemId id={r.itemId} repo={r.repo} />
                              <span className="bot-run-title">{r.title}</span>
                            </button>
                          ) : (
                            <span className="bot-run-open" title={r.title}>
                              <ItemId id={r.itemId} repo={r.repo} />
                              <span className="bot-run-title">{r.title}</span>
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="muted">{r.ranOn}</td>
                      <td>
                        <span className="bot-said">
                          {r.said && (
                            <span
                              className={
                                r.failed ? 'text-warn' : r.done ? '' : 'muted'
                              }
                            >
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
                                  api().invoke(
                                    'bot:retry',
                                    project,
                                    r.itemId,
                                    r.botId ?? undefined,
                                    r.repo,
                                  ),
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
