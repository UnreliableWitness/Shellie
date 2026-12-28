import { auditKey, isAuditKey, PLAN_PART } from '../../shared/botAudit';
import { insteadWords } from '../../shared/secondModel';
import { FIX_UNTESTED, fixSaid, isBuildKey } from '../../shared/botFix';
import { FixBody, FixCard } from '../components/bots/FixCards';
import { useEffect, useRef, useState } from 'react';
import {
  BOT_SIGNATURE,
  blocksOf,
  botModelLabel,
  removedBotName,
} from '../../shared/bots';
import { itemName } from '../../shared/botPr';
import { riskOf, sizeOf } from '../../shared/botTags';
import type { KeeperReply } from '../../shared/botKeeper';
import type { BotRunLog, BotRunView, BotTeamRun } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import {
  ItemId,
  PrFindings,
  RiskTags,
  WikiChangeCard,
} from '../components/bots/BotBits';
import { BotComment } from '../components/bots/BotComment';
import { BuildPage } from '../components/bots/BuildPage';
import { BotBack, botPage } from '../components/bots/BotsLoading';
import {
  ImplementResult,
  isImplementRun,
} from '../components/bots/ImplementResult';
import {
  KEEPER_SAID,
  ProposalCard,
  QuestionCard,
} from '../components/bots/KeeperCards';
import {
  customSaid,
  keeperAnswerWords,
  outcomeWords,
  computerOf,
} from '../components/bots/botWords';
import { botError } from '../components/bots/useBotActions';
import { useBots, useTrackerWords } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { compact, dateTime, duration, eur, plural } from '../format';
import { activeConnection, useStore } from '../store';

type Loaded<T> =
  | { state: 'loading' }
  | { state: 'failed'; why: string }
  | { state: 'ok'; value: T };

/**
 * Everything this computer kept of the run: what it was started with, every line the agent printed, how it ended
 * and what it wrote. Open by itself when the run gave no comment, since that is when someone comes looking.
 */
function RunLog({
  project,
  runId,
  open,
  stamp,
}: {
  project: string;
  runId: string;
  open: boolean;
  stamp: string;
}) {
  const [log, setLog] = useState<BotRunLog | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    api()
      .invoke('bot:log', project, runId)
      .then(
        (l) => live && setLog(l),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [project, runId, stamp]);
  if (!log) return null;
  return (
    <details className="card bot-log" open={open}>
      <summary>Run log</summary>
      <section aria-label="What the bot wrote" className="bot-log-part">
        <span className="bot-rail-label">What the bot wrote</span>
        {log.output === null ? (
          <p className="muted small">
            {log.log === null
              ? 'Nothing was kept of this run: it ran before Shellie kept run logs.'
              : `The bot finished without a result.${log.outFiles.length > 0 ? ` It left ${log.outFiles.join(', ')}.` : ''}`}
          </p>
        ) : (
          <>
            <pre className="bot-log-text">{log.output}</pre>
            {log.outFiles.length > 1 && (
              <p className="muted small">
                Its out folder holds {log.outFiles.join(', ')}.
              </p>
            )}
          </>
        )}
      </section>
      {log.log !== null && (
        <section aria-label="What the run printed" className="bot-log-part">
          <span className="bot-log-head">
            <span className="bot-rail-label">
              What the run printed
              {log.truncated ? ' (the end of a longer log)' : ''}
            </span>
            <button
              type="button"
              className="link"
              onClick={() => {
                void navigator.clipboard.writeText(log.log ?? '');
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </span>
          <pre className="bot-log-text is-long">{printed(log.log)}</pre>
        </section>
      )}
    </details>
  );
}

/** What the run printed, without the lines that hold only an empty `{}`: they say nothing to a person. */
const printed = (log: string): string =>
  log
    .split('\n')
    .filter((l) => l.trim() !== '{}')
    .join('\n');

function useLoaded<T>(
  load: () => Promise<T>,
  key: string,
): [Loaded<T>, () => void] {
  const [s, setS] = useState<Loaded<T>>({ state: 'loading' });
  const [n, setN] = useState(0);
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    // A reload of the same thing keeps what is shown until the new answer is there.
    if (shownKey.current !== key) setS({ state: 'loading' });
    shownKey.current = key;
    load().then(
      (value) => live && setS({ state: 'ok', value }),
      (e: unknown) => live && setS({ state: 'failed', why: botError(e) }),
    );
    return () => {
      live = false;
    };
    // `load` is made anew on every render; `key` says what it loads.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  return [s, () => setN((x) => x + 1)];
}

const openItem = (url: string | null, tracker: string) =>
  url && (
    <button
      type="button"
      className="btn"
      onClick={() => void api().invoke('shell:openExternal', url)}
    >
      Open in {tracker}
    </button>
  );

/** One triage: the comment as the team sees it, what it rests on, and a way to say it was wrong (board 3). */
export function BotRunScreen({
  runId,
  itemId,
  repo,
}: {
  runId?: string;
  itemId?: number;
  /** The repository the item's number counts in (GitHub). */
  repo?: string;
}) {
  const project = useStore((s) => activeConnection(s)?.id ?? null);
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || (runId === undefined && itemId === undefined))
    return (
      <div className="page">
        <PageHeader inline title="Triage" before={back} />
        <div className="page-body">
          <p className="muted">There is no run to show.</p>
        </div>
      </div>
    );
  return runId !== undefined ? (
    <OwnRun project={project} runId={runId} back={back} />
  ) : (
    <TeamRun
      project={project}
      itemId={itemId!}
      repo={repo ?? null}
      back={back}
    />
  );
}

function Waiting({
  back,
  s,
  retry,
}: {
  back: React.ReactNode;
  s: { state: 'loading' } | { state: 'failed'; why: string };
  retry: () => void;
}) {
  return (
    <div className="page">
      <PageHeader inline title="Triage" before={back} />
      <div className="page-body">
        {s.state === 'loading' ? (
          <p className="muted">Loading&hellip;</p>
        ) : (
          <>
            <p role="alert">{s.why}</p>
            <div className="actions">
              <button type="button" className="btn" onClick={retry}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * What became of a Brain keeper's proposal or question. One that waits is answered here, as on the Bots page; the run
 * is read again once it no longer waits, answered here or by a colleague.
 */
function KeeperOutcome({
  project,
  answer,
  onAnswered,
}: {
  project: string;
  answer: KeeperReply;
  onAnswered: () => void;
}) {
  const view = useBots(project);
  const p = view?.proposals.find((x) => x.id === answer.id);
  const q = view?.questions.find((x) => x.id === answer.id);
  const over = view !== null && !p && !q && answer.state === 'open';
  useEffect(() => {
    if (over) onAnswered();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `onAnswered` is new each time the run is drawn
  }, [over, view]);
  if (answer.state === 'open' && p)
    return <ProposalCard key={p.id} project={project} p={p} />;
  if (answer.state === 'open' && q)
    return <QuestionCard key={q.id} project={project} q={q} />;
  const words = keeperAnswerWords(answer);
  return <p>{`${words.charAt(0).toUpperCase()}${words.slice(1)}`}</p>;
}

/** A run of the Implementer: the build it led to, or what the check came to while there is none. */
function ImplementRun(props: Parameters<typeof ImplementResult>[0]) {
  const { project, view, onChanged } = props;
  const bots = useBots(project);
  // The project's view follows what the build does; the run has one that is too old for that view.
  const b =
    bots?.builds.find((x) => x.runId === view.run.id) ?? view.build ?? null;
  if (!b) return <ImplementResult {...props} />;
  return (
    <BuildPage
      project={project}
      view={view}
      b={b}
      building={bots?.building ?? null}
      back={props.back}
      open={props.open}
      check={
        <>
          {view.run.notes.map((n) => (
            <p key={n} className="muted small">
              {n}
            </p>
          ))}
          {props.log}
          {props.feedback}
        </>
      }
      onActed={onChanged}
    />
  );
}

function OwnRun({
  project,
  runId,
  back,
}: {
  project: string;
  runId: string;
  back: React.ReactNode;
}) {
  const words = useTrackerWords();
  const [retried, setRetried] = useState(false);
  const [posting, setPosting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [s, reload] = useLoaded<BotRunView | null>(
    () => api().invoke('bot:run', project, runId),
    `${project}:${runId}`,
  );
  if (s.state !== 'ok') return <Waiting back={back} s={s} retry={reload} />;
  if (s.value === null)
    return (
      <div className="page">
        <PageHeader inline title="Triage" before={back} />
        <div className="page-body">
          <p>
            This run is not kept any more. Shellie keeps the newest 200 of each
            bot.
          </p>
        </div>
      </div>
    );
  const { run, bot, newer } = s.value;
  const isAudit = isAuditKey(run.itemId);
  const isPlan = run.itemId === auditKey(PLAN_PART);
  // A part of an audit is no item of the tracker's.
  const itemUrl = isAudit ? null : s.value.itemUrl;
  const rep = run.report;
  const custom = run.custom;
  const pr = run.pr;
  const fix = run.fix;
  const wiki = run.wiki;
  const took = run.endedAt ? duration(run.startedAt, run.endedAt) : null;
  // A try or a practice run that would have said something can still be posted, with the try's own step.
  const postable =
    run.outcome === 'tried' &&
    !run.draft &&
    !fix &&
    !run.keeper &&
    (wiki ? wiki.change !== null : run.comment !== null);
  // A practice run is judged whatever it came to: a fix and a change to the wiki have no comment.
  const toJudge =
    run.comment !== null ||
    (run.shadow && (run.outcome === 'tried' || run.outcome === 'posted'));
  if (isImplementRun(s.value))
    return (
      <ImplementRun
        project={project}
        view={s.value}
        back={bot ? <BotBack to={botPage(bot.id)} label={bot.name} /> : back}
        open={openItem(itemUrl, words.tracker)}
        log={
          <RunLog
            project={project}
            runId={run.id}
            open={!run.implement}
            stamp={`${run.outcome}:${run.endedAt ?? ''}`}
          />
        }
        feedback={
          toJudge && (
            <Feedback
              project={project}
              runId={run.id}
              saved={run.feedback}
              onSaved={reload}
            />
          )
        }
        onChanged={reload}
      />
    );
  const postIt = async () => {
    if (posting) return;
    setPosting(true);
    setRefused(null);
    try {
      const r = await api().invoke('bot:postTry', project, run.id);
      if (!r.ok) setRefused(r.reason);
      else reload();
    } catch (e) {
      setRefused(botError(e));
    } finally {
      setPosting(false);
    }
  };
  // A fix made while practising is not on the Bots page's waiting list: it is decided on here.
  const shadowFix =
    run.shadow &&
    fix?.commit &&
    (fix.state === 'waiting' || fix.state === 'stale')
      ? fix
      : null;
  // One verb per kind of bot: what it did with the thing it ran on.
  const did = isAudit
    ? isPlan
      ? 'Made'
      : 'Looked at'
    : fix
      ? 'Read the build'
      : pr
        ? 'Reviewed'
        : wiki
          ? 'Read'
          : custom || run.keeper
            ? 'Checked'
            : 'Triaged';
  const facts = [
    run.outcome === 'posted'
      ? `${did} ${dateTime(run.endedAt ?? run.startedAt)} on this computer`
      : `${outcomeWords({ ...run, triage: !custom && !run.keeper && !isAudit })} · ${dateTime(run.startedAt)} on this computer`,
    botModelLabel(run.model),
    run.tokens ? `${compact(run.tokens)} tokens` : null,
    run.eur !== null ? eur(run.eur) : null,
    took,
  ].filter(Boolean);
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={
          <>
            <ItemId id={run.itemId} repo={run.repo} /> {run.itemTitle}
          </>
        }
        before={
          <>
            {bot ? <BotBack to={botPage(bot.id)} label={bot.name} /> : back}
            {bot && <BotAvatar creature={blocksOf(bot).creature} size={32} />}
          </>
        }
        commands={
          <>
            {run.outcome === 'failed' &&
              (isBuildKey(run.itemId) ? (
                bot && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      useStore.getState().go({ kind: 'bot-try', botId: bot.id })
                    }
                  >
                    Try it on a failed build
                  </button>
                )
              ) : newer ? null : (
                <button
                  type="button"
                  className="btn"
                  disabled={retried}
                  onClick={() => {
                    setRetried(true);
                    setRefused(null);
                    void api()
                      .invoke(
                        'bot:retry',
                        project,
                        run.itemId,
                        run.botId,
                        run.repo ?? null,
                      )
                      .catch((e: unknown) => {
                        setRetried(false);
                        setRefused(botError(e));
                      });
                  }}
                >
                  {retried ? 'Given to the bots again' : 'Try again'}
                </button>
              ))}
            {openItem(itemUrl, words.tracker)}
          </>
        }
      />
      <div className="page-body bots-body">
        {run.outcome === 'failed' && newer && (
          <p className="muted small">{newer}</p>
        )}
        {run.outcome === 'failed' && refused && (
          <p role="alert" className="text-red">
            {refused}
          </p>
        )}
        <p className="muted small bot-where">{facts.join(' · ')}</p>
        {run.instead && (
          <p className="muted small bot-where">
            {insteadWords(run.instead, botModelLabel)}.
          </p>
        )}
        <div className="bot-cols">
          <section
            className="bot-main"
            aria-label={isAudit ? 'What came of it' : 'The comment'}
          >
            {isAudit ? (
              <div className="card bot-failed" role="status">
                <strong>
                  {run.outcome === 'posted'
                    ? isPlan
                      ? 'It made the plan'
                      : 'It looked at this part'
                    : outcomeWords({ ...run, triage: false })}
                </strong>
                <span className="muted">
                  {run.outcome === 'posted'
                    ? 'The parts and everything it found are on the bot’s own page.'
                    : run.outcome === 'running'
                      ? 'What it finds is on the bot’s own page once it is done.'
                      : 'It gave nothing that could be used, so the parts and findings are as they were. It is tried again later.'}
                </span>
                {bot && (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => useStore.getState().go(botPage(bot.id))}
                    >
                      See what it found
                    </button>
                  </div>
                )}
              </div>
            ) : shadowFix ? (
              <>
                <span className="bot-rail-label">
                  The fix it made while practising
                </span>
                <FixCard
                  project={project}
                  fix={{
                    ...shadowFix,
                    diff: run.fixDiff ?? '',
                    runId: run.id,
                    botId: run.botId,
                    at: run.endedAt ?? run.startedAt,
                  }}
                  creature={bot ? blocksOf(bot).creature : 'shrimp'}
                  name={bot?.name ?? removedBotName(run)}
                  onActed={reload}
                />
              </>
            ) : fix && (run.outcome === 'posted' || run.outcome === 'tried') ? (
              <>
                <span className="bot-rail-label">
                  {fix.commit ? 'The fix it made' : 'No fix'}
                </span>
                <div className="card keeper-card">
                  <strong>
                    {fix.commit ? (
                      <>
                        A fix for{' '}
                        <span className="keeper-page">{fix.step}</span>
                      </>
                    ) : (
                      fixSaid(fix)
                    )}
                  </strong>
                  <FixBody fix={fix} diff={run.fixDiff ?? ''} />
                  <span className="muted small">
                    {fix.state === 'waiting'
                      ? `It waits for you on the Bots page: push it, open it as a pull request, or discard it. ${FIX_UNTESTED}`
                      : fix.state === 'stale'
                        ? 'The branch moved since this fix was made. It can only be discarded, on the Bots page.'
                        : fix.state === 'pushed'
                          ? `You pushed it to ${fix.branch}.`
                          : fix.state === 'opened'
                            ? 'You opened it as a pull request.'
                            : fix.state === 'discarded'
                              ? 'You discarded it.'
                              : 'No fix was made, and nothing was changed.'}
                  </span>
                </div>
              </>
            ) : wiki &&
              (run.outcome === 'posted' || run.outcome === 'tried') ? (
              <>
                <span className="bot-rail-label">
                  {wiki.change === null
                    ? 'The wiki'
                    : run.posted
                      ? 'What it changed in the wiki'
                      : 'What it would change in the wiki'}
                </span>
                <WikiChangeCard
                  change={run.wikiChange}
                  wikiName={wiki.wiki.name}
                  saved={
                    run.posted && wiki.change
                      ? {
                          open: wiki.url
                            ? () =>
                                void api().invoke(
                                  'shell:openExternal',
                                  wiki.url as string,
                                )
                            : null,
                        }
                      : null
                  }
                />
                {postable && (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={posting}
                      onClick={() => void postIt()}
                    >
                      Save it in the wiki
                    </button>
                    <span className="muted small">
                      {run.shadow
                        ? 'The bot is practising, so it saved nothing. Save it if it is right.'
                        : 'A try saves nothing until you say so.'}
                    </span>
                  </div>
                )}
                {refused && (
                  <p role="alert" className="text-red small">
                    {refused}
                  </p>
                )}
              </>
            ) : run.comment ? (
              <>
                <span className="bot-rail-label">
                  {run.posted
                    ? 'The comment, as your colleagues see it'
                    : run.keeper
                      ? 'What it would have proposed'
                      : 'What it would have posted'}
                </span>
                <div className="card bot-comment-card">
                  <BotComment text={run.comment} />
                  <div className="bot-comment-foot">
                    <span className="muted small">
                      {run.keeper
                        ? 'While it practises nothing goes to the brain'
                        : pr
                          ? pr.findings.length > 0
                            ? `And ${plural(pr.findings.length, 'comment')} on lines of version ${pr.version}, below`
                            : `No comments on lines · version ${pr.version}`
                          : run.posted
                            ? 'Tags added'
                            : 'Tags it would add'}
                    </span>
                    {pr || run.keeper ? null : custom ? (
                      custom.tags.map((t) => (
                        <span key={t} className="tag tag-muted">
                          {t}
                        </span>
                      ))
                    ) : (
                      <>
                        <span className="tag tag-muted">triaged</span>
                        <RiskTags
                          size={rep?.size ?? null}
                          risk={rep?.risk ?? null}
                        />
                      </>
                    )}
                    {!run.posted && (
                      <span className="tag tag-muted">Nothing was posted</span>
                    )}
                  </div>
                </div>
                {pr && <PrFindings findings={pr.findings} />}
                {postable && (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={posting}
                      onClick={() => void postIt()}
                    >
                      Post it to {itemName(run.itemId, run.itemTitle, run.repo)}
                    </button>
                    <span className="muted small">
                      {run.shadow
                        ? 'The bot is practising, so it posted nothing. Post it if it is right.'
                        : 'A try posts nothing until you say so.'}
                    </span>
                  </div>
                )}
                {refused && (
                  <p role="alert" className="text-red small">
                    {refused}
                  </p>
                )}
              </>
            ) : pr && (run.outcome === 'posted' || run.outcome === 'tried') ? (
              <div className="card bot-failed" role="status">
                <strong>Nothing to say</strong>
                <span className="muted">
                  {run.posted
                    ? `Nothing was written. Version ${pr.version} of the pull request has the bot’s mark and is not read again.`
                    : 'Nothing was posted.'}
                </span>
              </div>
            ) : custom &&
              (run.outcome === 'posted' || run.outcome === 'tried') ? (
              <div className="card bot-failed" role="status">
                <strong>{customSaid(custom)}</strong>
                <span className="muted">
                  {run.posted
                    ? `No comment was written.${custom.tags.length > 0 ? ` The ${words.item} got ${custom.tags.join(', ')}.` : ''} It is not looked at again.`
                    : `Nothing was posted.${custom.tags.length > 0 ? ` It would add ${custom.tags.join(', ')}.` : ''}`}
                </span>
              </div>
            ) : run.keeper && run.outcome === 'posted' ? (
              <>
                <div className="card bot-failed" role="status">
                  <strong>{KEEPER_SAID[run.keeper]}</strong>
                  <span className="muted">
                    {run.keeper === 'proposal' || run.keeper === 'question'
                      ? `Nothing was written to the ${words.item} but a tag, so it is not read twice.${run.keeperAnswer ? '' : ' What became of it cannot be read here.'}`
                      : `Nothing was proposed. The ${words.item} got a tag, so it is not read again.`}
                  </span>
                </div>
                {run.keeperAnswer && (
                  <KeeperOutcome
                    project={project}
                    answer={run.keeperAnswer}
                    onAnswered={reload}
                  />
                )}
              </>
            ) : (
              <div className="card bot-failed" role="status">
                <strong>{outcomeWords(run)}</strong>
                <span className="muted">
                  {run.outcome === 'failed'
                    ? fix || isBuildKey(run.itemId)
                      ? 'No fix was kept. A build is tried once.'
                      : pr
                        ? 'Nothing was posted. A version is tried three times at most, then left alone.'
                        : 'Nothing was posted. The item is tried once more, then left alone.'
                    : 'Nothing was posted.'}
                </span>
              </div>
            )}
            {run.notes.map((n) => (
              <p key={n} className="muted small">
                {n}
              </p>
            ))}
            <RunLog
              project={project}
              runId={run.id}
              open={!run.comment}
              // A run that is still going prints more: read again when it changes.
              stamp={`${run.outcome}:${run.endedAt ?? ''}`}
            />
            {toJudge && (
              <Feedback
                project={project}
                runId={run.id}
                saved={run.feedback}
                onSaved={reload}
              />
            )}
          </section>
          {/* A failed run rests on nothing, and an audit's findings are not on this page: the side shows only what it opened, when it opened anything. */}
          {((run.outcome !== 'failed' && !isAudit) || run.read.length > 0) && (
            <aside className="bot-side">
              {run.outcome !== 'failed' && !isAudit && (
                <section
                  className="card bot-rail"
                  aria-label="What it rests on"
                >
                  <div className="bot-rail-row">
                    <span className="bot-rail-label">What it rests on</span>
                    {rep ? (
                      <span className="small text-green">
                        Every line of the comment points at something Shellie
                        could open.
                        {rep.dropped > 0 &&
                          ` ${plural(rep.dropped, 'claim')} it could not open ${rep.dropped === 1 ? 'was' : 'were'} left out.`}
                      </span>
                    ) : custom ? (
                      <span className="muted small">
                        {fix
                          ? 'The log of the failed step and the code. Shellie did not build or test this fix; the next build will.'
                          : wiki
                            ? wiki.change
                              ? wiki.change.kind === 'new'
                                ? 'The wiki had no page there when the bot read it. Whether the words are right is yours to judge.'
                                : wiki.change.kind === 'append'
                                  ? 'The passage goes at the end of the page; the rest of the page stays. Whether the words are right is yours to judge.'
                                  : 'The passage was on the page, once, when the bot read it and again when it was saved. Whether the new words are right is yours to judge.'
                              : 'It found nothing in the wiki that the pull request made untrue.'
                            : custom.nothing
                              ? 'It had nothing to say.'
                              : pr
                                ? 'Every comment is on a line the change has; Shellie left out the others.'
                                : `What it points at is in the comment: only pages, files and ${words.items} Shellie could open are kept there.`}
                      </span>
                    ) : (
                      <span className="muted small">Nothing was kept.</span>
                    )}
                  </div>
                  {rep?.brain.map((b) => (
                    <div key={`b:${b.page}`} className="bot-rail-row">
                      <span>{b.page}</span>
                      <span className="muted small">Brain page</span>
                    </div>
                  ))}
                  {rep?.code.map((c) => (
                    <div key={`c:${c.repo}/${c.file}`} className="bot-rail-row">
                      <span className="mono small">
                        {c.repo}/{c.file}
                      </span>
                      <span className="muted small">
                        Code
                        {c.lines
                          ? ` · lines ${c.lines[0]} to ${c.lines[1]}`
                          : ''}
                      </span>
                    </div>
                  ))}
                  {rep?.closeTo.map((c) => (
                    <div key={`i:${c.id}`} className="bot-rail-row">
                      <span>
                        <ItemId id={c.id} />
                      </span>
                      <span className="muted small">{words.Item}</span>
                    </div>
                  ))}
                </section>
              )}
              {run.read.length > 0 && (
                <section className="card bot-rail" aria-label="What it opened">
                  <div className="bot-rail-row">
                    <span className="bot-rail-label">
                      What it opened ({run.read.length})
                    </span>
                    {run.read.slice(0, 12).map((r) => (
                      <span key={r} className="mono small bot-read">
                        {r.replace(/^repos\//, '')}
                      </span>
                    ))}
                    {run.read.length > 12 && (
                      <span className="muted small">
                        and {run.read.length - 12} more
                      </span>
                    )}
                  </div>
                </section>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

function Feedback({
  project,
  runId,
  saved,
  onSaved,
}: {
  project: string;
  runId: string;
  saved: { right: boolean; note: string } | null;
  onSaved: () => void;
}) {
  const [right, setRight] = useState<boolean | null>(saved?.right ?? null);
  const [note, setNote] = useState(saved?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const send = async (r: boolean, n: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api().invoke('bot:feedback', project, runId, r, n);
      setDone(true);
      onSaved();
    } catch (e) {
      setError(botError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bot-feedback" aria-label="Was this right?">
      <div className="bot-feedback-head">
        <strong>Was this right?</strong>
        <div className="actions" role="group" aria-label="Was this right?">
          <button
            type="button"
            className="btn"
            aria-pressed={right === true}
            disabled={busy}
            onClick={() => {
              setRight(true);
              void send(true, '');
            }}
          >
            Right
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={right === false}
            disabled={busy}
            onClick={() => {
              setRight(false);
              setDone(false);
            }}
          >
            Off
          </button>
        </div>
      </div>
      {right === false && (
        <>
          <label htmlFor="bot-off" className="muted small">
            If it was off, say how, in your own words.
          </label>
          <textarea
            id="bot-off"
            className="field bot-note"
            rows={2}
            placeholder="The size is wrong: this is two days of work at most"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setDone(false);
            }}
          />
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void send(false, note)}
            >
              Save
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="small text-red">
          {error}
        </p>
      )}
      <span className="muted small" role="status">
        {done ? 'Saved. ' : ''}Kept on this computer.
      </span>
    </section>
  );
}

function TeamRun({
  project,
  itemId,
  repo,
  back,
}: {
  project: string;
  itemId: number;
  repo: string | null;
  back: React.ReactNode;
}) {
  const words = useTrackerWords();
  const [s, reload] = useLoaded<BotTeamRun>(
    () => api().invoke('bot:teamRun', project, itemId, repo),
    `${project}:item:${repo ?? ''}#${itemId}`,
  );
  if (s.state !== 'ok') return <Waiting back={back} s={s} retry={reload} />;
  const t = s.value;
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={
          <>
            <ItemId id={t.itemId} repo={t.repo} /> {t.title}
          </>
        }
        before={back}
        commands={openItem(t.itemUrl, words.tracker)}
      />
      <div className="page-body bots-body">
        <p className="muted small bot-where">
          {t.at
            ? `Triaged ${dateTime(t.at)} on ${computerOf(t.by)}`
            : 'Triaged on a colleague’s computer'}
          {' · '}what {words.tracker} has; the run itself is kept on that
          computer
        </p>
        <div className="bot-cols">
          <section className="bot-main" aria-label="The comment">
            {t.comment ? (
              <>
                <span className="bot-rail-label">
                  The comment, as it is on the {words.item}
                </span>
                <div className="card bot-comment-card">
                  <BotComment text={t.comment} />
                  <div className="bot-comment-foot">
                    <span className="muted small">Tags</span>
                    <span className="tag tag-muted">triaged</span>
                    <RiskTags size={sizeOf(t.tags)} risk={riskOf(t.tags)} />
                  </div>
                </div>
              </>
            ) : (
              <div className="card bot-failed" role="status">
                <strong>No comment that ends with “{BOT_SIGNATURE}”.</strong>
                <span className="muted">
                  The item carries the tag, and the comment was removed or
                  changed by a person.
                </span>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
