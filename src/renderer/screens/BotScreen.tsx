import { fixSaid } from '../../shared/botFix';
import { prSaid } from '../../shared/botPr';
import { wikiSaid } from '../../shared/botWiki';
import { useEffect, useRef, useState } from 'react';
import { blocksOf, botSeen } from '../../shared/bots';
import { BOT_TAGS, customTags, KEEPER_TAGS } from '../../shared/botTags';
import { botState } from '../../shared/botState';
import type { BotCard, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAsk, draftIsStale, JobDiff } from '../components/bots/BotAsk';
import { AgentPicker } from '../components/bots/AgentPicker';
import { BotAvatar } from '../components/bots/BotAvatar';
import { ItemId, RiskTags } from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { KEEPER_SAID, KeeperWaiting } from '../components/bots/KeeperCards';
import {
  botNames,
  chipOf,
  holdWords,
  offHere,
  runsHere,
  startAgain,
  SHADOW_SAYS,
  shadowRunsWords,
  customSaid,
  weekDone,
  outcomeWords,
  tryLabel,
  trackerWords,
} from '../components/bots/botWords';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { compact, dateTime, eur, plural, shortDate } from '../format';
import { useStore } from '../store';

const READS = {
  brain: (v: BotsView) => `The ${v.brain?.name ?? 'project'} brain`,
  repos: () => 'The project’s repositories, as they are on their main branch',
  'work-items': (v: BotsView) => {
    const w = trackerWords(v);
    return `The ${w.item}, its comments and other ${w.items}`;
  },
  'pull-requests': (v: BotsView) =>
    `The merged pull requests linked to the ${trackerWords(v).item}`,
  'build-log': () => 'The log of the steps that failed',
  wiki: (v: BotsView) =>
    `The pages of the project’s wiki in ${trackerWords(v).tracker}`,
} as const;

const MERGED_READS = {
  ...READS,
  repos: () => 'The pull request’s repository, as it is after the merge',
  'work-items': (v: BotsView) =>
    `The ${trackerWords(v).items} the pull request is linked to`,
  'pull-requests': () =>
    'The pull request: its title, description and what it brought',
  wiki: (v: BotsView) =>
    v.provider === 'github'
      ? 'The pages of the wiki of the pull request’s repository'
      : READS.wiki(v),
} as const;

const PR_READS = {
  ...READS,
  repos: () => 'The pull request’s repository, as the pull request has it',
  'work-items': (v: BotsView) =>
    `The ${trackerWords(v).items} the pull request is linked to`,
  'pull-requests': () => 'The pull request: its title, description and change',
} as const;

const Tag = ({ children }: { children: string }) => (
  <span className="tag tag-muted">{children}</span>
);

/** The tag a bot sets so it never reads an item twice: what it is for, and its name, quietly, for whoever looks for it. */
const ReadMark = ({ done }: { done: string }) => (
  <span>
    A tag so it never reads the same item twice{' '}
    <span className="muted small mono">({done})</span>
  </span>
);

/** What a bot may and may not do, in the words the colleague ticks: read from its blocks, whichever bot it is. */
export function BotMay({ view, card }: { view: BotsView; card: BotCard }) {
  const bot = card.bot;
  const blocks = blocksOf(bot);
  const keeper = bot.kind === 'keeper';
  const custom = bot.kind === 'custom';
  const done = custom
    ? customTags(card.asId ?? bot.id).done
    : keeper
      ? KEEPER_TAGS.done
      : BOT_TAGS.done;
  const comments = blocks.writes.includes('comment');
  const words = trackerWords(view);
  if (blocks.starts === 'failed-build')
    return (
      <>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Starts when</span>
          <span>
            A build of a main branch in {view.project}, or of a pull request by
            a member of the project&rsquo;s team, fails, and no newer build of
            it is there.
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May read</span>
          {blocks.reads.map((r) => (
            <span key={r}>
              {r === 'repos'
                ? 'The repository, at the commit the build ran on'
                : READS[r](view)}
            </span>
          ))}
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May write</span>
          <span>
            A fix: a change to the code in a copy of the repository, kept as one
            commit on the computer that ran it
          </span>
          <span>A mark on the build, so no computer fixes it twice</span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Cannot</span>
          <span>
            Push, merge or open a pull request: you do, or you discard
          </span>
          <span>Change the pipeline, hooks or an agent’s settings</span>
          <span>Run commands, tests or the build, or use the web</span>
          <span>Fix a build twice, or a branch more than twice a day</span>
          <span>
            Act on a pull request by someone outside the project&rsquo;s team in{' '}
            {trackerWords(view).tracker}: its author controls the code and the
            log
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">The fix waits</span>
          <span>
            On the computer that made it, for that colleague only. Code never
            goes into the brain.
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Runs where</span>
          <span>
            On a computer that has the build’s repository in Shellie, with a
            token that can read builds and the project&rsquo;s teams (Build:
            Read, Project and Team: Read)
          </span>
        </div>
      </>
    );
  if (blocks.starts === 'merged-pull-request')
    return (
      <>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Starts when</span>
          <span>
            A pull request in {view.project} is completed, and this bot has not
            read it.
          </span>
          <span className="muted small">
            Once per pull request. Abandoned ones are left alone.
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May read</span>
          {blocks.reads.map((r) => (
            <span key={r}>{MERGED_READS[r](view)}</span>
          ))}
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May write</span>
          <span>
            One change to one page of{' '}
            {view.provider === 'github'
              ? 'the wiki of the pull request’s repository'
              : 'the project’s wiki'}
            : a passage replaced, a passage added at the end, or one new page
          </span>
          <span>
            A mark in the pull request&rsquo;s repository, so no computer reads
            it twice
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Cannot</span>
          <span>Change more than one page per pull request</span>
          <span>Delete, move or rename a page</span>
          <span>
            Write over a page someone saved while it worked: nothing is saved
            then
          </span>
          <span>Comment on the pull request, or change code</span>
          <span>Run commands or use the web</span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">In the wiki</span>
          <span>
            The page&rsquo;s history names the bot, the pull request and whose
            computer ran it, under that colleague&rsquo;s name. A change can be
            taken back there.
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Runs where</span>
          <span>
            On a computer that has the pull request&rsquo;s repository in
            Shellie, with a {view.provider === 'github' ? 'sign-in' : 'token'}{' '}
            that can change the wiki and make the mark
            {view.provider === 'github'
              ? ''
              : ' (Wiki: Read & write, Code: Read & write)'}
          </span>
        </div>
      </>
    );
  if (blocks.starts === 'pull-request')
    return (
      <>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Starts when</span>
          <span>
            A pull request in {view.project} is opened or gets new commits, is
            not a draft, and this bot has not read that version.
          </span>
          <span className="muted small">
            It waits until nobody pushed for 10 minutes; after a review, 30
            minutes, then 2 hours.
          </span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May read</span>
          {blocks.reads.map((r) => (
            <span key={r}>{PR_READS[r](view)}</span>
          ))}
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">May write</span>
          <span>One summary on the pull request</span>
          <span>Up to ten comments, each on a line of the change</span>
          <span>
            On a later version, only what is new: up to three comments and a
            short summary, or nothing
          </span>
          <span>A mark on the version, so it never reads it twice</span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Cannot</span>
          <span>Approve, reject or vote on the pull request</span>
          <span>Change code, push, merge or complete it</span>
          <span>Run commands or use the web</span>
          <span>Read a version twice, or say the same thing again</span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Posts as</span>
          <span>Whoever’s computer ran it, and the summary says so</span>
        </div>
        <div className="bot-rail-row">
          <span className="bot-rail-label">Runs where</span>
          <span>
            On a computer that has the pull request’s repository in Shellie
          </span>
        </div>
      </>
    );
  return (
    <>
      <div className="bot-rail-row">
        <span className="bot-rail-label">Starts when</span>
        <span>
          {blocks.starts === 'new-work-item'
            ? `A new ${words.item} in ${view.project} this bot has not read yet.`
            : keeper
              ? `A closed ${words.item} in ${view.project} with a merged pull request or a real discussion, that this bot has not read yet.`
              : `A closed ${words.item} in ${view.project} this bot has not read yet.`}
        </span>
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">May read</span>
        {blocks.reads.map((r) => (
          <span key={r}>{READS[r](view)}</span>
        ))}
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">May write</span>
        {keeper ? (
          <>
            <span>
              One proposal or one question, kept in the brain for a person to
              answer
            </span>
            <ReadMark done={done} />
          </>
        ) : custom ? (
          <>
            {comments && <span>One comment on the {words.item}</span>}
            {blocks.tags.length > 0 && (
              <span className="bot-rail-tags">
                {blocks.tags.length === 1 ? 'Its tag:' : 'Its tags:'}{' '}
                {blocks.tags.map((t) => (
                  <Tag key={t}>{t}</Tag>
                ))}
              </span>
            )}
            <ReadMark done={done} />
          </>
        ) : (
          <>
            <span>One comment on the {words.item}</span>
            <span>
              Three tags: <Tag>{done}</Tag> <Tag>size-…</Tag> <Tag>risk-…</Tag>
            </span>
          </>
        )}
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">Cannot</span>
        <span>
          {keeper
            ? 'Change the brain itself, code, fields, state or comments'
            : 'Change code, fields, state or who it is assigned to'}
        </span>
        <span>Run commands or use the web</span>
        <span>
          {keeper || custom
            ? 'Check an item it has checked before'
            : 'Touch an item it has triaged before'}
        </span>
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">
          {keeper ? 'Proposes as' : comments ? 'Posts as' : 'Tags as'}
        </span>
        <span>
          {keeper
            ? 'Whoever’s computer ran it; the proposal names them, and the tag is set in their name'
            : comments
              ? 'Whoever’s computer ran it, and the comment says so'
              : 'Whoever’s computer ran it: the tags are set in their name'}
        </span>
      </div>
    </>
  );
}

/** A bot: the job as the team wrote it, and what the bot may and may not do (board 2). */
export function BotScreen({ botId }: { botId: string }) {
  const go = useStore((s) => s.go);
  const { view, failed, retry, project } = useBotsState();
  const { run, busy, error, setError } = useBotActions(project);
  const [draft, setDraft] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);
  /** "Go live" asks once more: it makes the bot post for the whole team. */
  const [goingLive, setGoingLive] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const jobText = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draft !== null) field.current?.focus();
    // Only when editing starts.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null]);
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="Bot"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const card = view.bots.find((b) => b.bot.id === botId);
  if (!card)
    return (
      <div className="page">
        <PageHeader inline title="Bot" before={back} />
        <div className="page-body">
          <p>
            {view.brain
              ? 'This bot is not in the project’s brain any more.'
              : view.brainOutdated
                ? 'The project’s brain needs a newer Shellie, so its bots cannot be shown here.'
                : 'The project has no brain any more, so it has no bots.'}
          </p>
        </div>
      </div>
    );
  const b = card.bot;
  const state = botState(view, card);
  const off = offHere(view);
  // Its OK is then also what turns bots on here, with the ones that were allowed earlier.
  const again = off ? startAgain(view) : [];
  const allow = () =>
    run(() =>
      off
        ? api().invoke('bot:switchOn', project, { [b.id]: botSeen(b) })
        : api().invoke('bot:accept', project, b.id, botSeen(b)),
    );
  const runs = view.runs.filter((r) => r.botId === b.id).slice(0, 5);
  const w = card.week;
  const others = view.runners.filter((r) => !r.me).length;
  // What the asks on this computer made of the bot, not saved for the team yet.
  const drafted = card.draft?.text ?? null;
  const asking = view.asking?.botId === b.id;
  const page = {
    name: b.name,
    job: b.job,
    ...(b.kind === 'custom' ? { blocks: blocksOf(b) } : {}),
  };
  const save = async () => {
    if (draft === null) return;
    if (draft.trim() === '') return setError('The job cannot be empty');
    if (await run(() => api().invoke('bot:saveJob', project, b.id, draft)))
      setDraft(null);
  };
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={b.name}
        before={
          <>
            {back}
            <BotAvatar
              creature={card.creature}
              size={40}
              dim={!runsHere(view, card)}
            />
          </>
        }
        after={
          <span className={`tag ${chipOf(view, card).tag}`}>
            {chipOf(view, card).text}
          </span>
        }
        commands={
          <>
            {/* A draft has its own try; the OK is the one main thing while it waits. */}
            {b.kind !== 'keeper' && drafted === null && (
              <button
                type="button"
                className={state === 'needs-ok' ? 'btn' : 'btn btn-primary'}
                onClick={() => go({ kind: 'bot-try', botId: b.id })}
              >
                {tryLabel(b)}
              </button>
            )}
            {/* One way at a time: a draft is changed by asking, saved or discarded. */}
            {draft === null && drafted === null && !asking && (
              <button
                type="button"
                className="btn"
                onClick={() => setDraft(b.job)}
              >
                Edit the job
              </button>
            )}
            {state === 'all-off' ? (
              <button
                type="button"
                className="btn"
                onClick={() => go({ kind: 'bots' })}
              >
                See how to turn bots on
              </button>
            ) : state === 'off-here' ? (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    api().invoke('bot:botOff', project, b.id, false),
                  )
                }
              >
                Switch on here
              </button>
            ) : state !== 'needs-ok' ? (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    api().invoke('bot:botOff', project, b.id, true),
                  )
                }
              >
                Switch off here
              </button>
            ) : null}
          </>
        }
      />
      <div className="page-body bots-body">
        <p className="muted small bot-where">
          <span className="mono">bots/{b.id}.md</span> in the{' '}
          {view.brain?.name ?? 'project’s'} brain
          {card.changed && (
            <>
              {' · '}last changed by {card.changed.by.split(' ')[0]},{' '}
              {shortDate(card.changed.at)}
            </>
          )}
          {' · '}
          {view.runners.length === 0
            ? 'runs on no computer yet'
            : `runs on ${plural(view.runners.length, 'computer')}`}
        </p>
        {card.hold && (runsHere(view, card) || state === 'no-agent') && (
          <p
            className={`${card.hold.why === 'models-unread' ? 'muted' : 'text-warn'} small`}
          >
            {holdWords(card.hold, card)}
          </p>
        )}
        {card.notFor && runsHere(view, card) && (
          <p className="text-warn small">{card.notFor}</p>
        )}
        {card.lookFailed && runsHere(view, card) && (
          <p className="text-warn small">
            It cannot look for work on this computer: {card.lookFailed}. The
            other bots carry on.
          </p>
        )}
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        <div className="bot-cols">
          {/* The tick heads the job's column, so what it may do stays at the top of its own. */}
          <div className="bot-job">
            {state === 'needs-ok' && (
              <section className="card bot-tick" aria-label="Your tick">
                <strong>{b.name} waits for your tick.</strong>
                <span>
                  {others > 0
                    ? `It runs on ${plural(others, 'other computer')} already.`
                    : 'A colleague added it, or it may now write more or reach back to older work.'}{' '}
                  On this computer it runs only after you have read what it may
                  do (May read, May write, Cannot).
                  {b.shadow &&
                    ' It is in shadow: it posts nothing until someone says Go live.'}
                  {view.bots.some(
                    (x) => x.bot.id !== b.id && x.state === 'on',
                  ) &&
                    !off &&
                    ' The other bots keep running meanwhile.'}
                </span>
                {off && (
                  <span>
                    Bots are off on this computer: your OK turns them on here.
                    {again.length > 0 &&
                      ` ${botNames(again)} ${again.length === 1 ? 'starts' : 'start'} again too.`}
                  </span>
                )}
                {off && card.agent.model === null && (
                  <span className="muted small">
                    Choose its agent first, under Agent and model.
                  </span>
                )}
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={ticked}
                    onChange={(e) => setTicked(e.target.checked)}
                  />
                  <span>I have read what this bot may do in my name.</span>
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={
                      !ticked || busy || (off && card.agent.model === null)
                    }
                    onClick={() => void allow()}
                  >
                    Let it run here
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        api().invoke('bot:botOff', project, b.id, true),
                      )
                    }
                  >
                    Not on this computer
                  </button>
                </div>
              </section>
            )}
            <article className="bot-job-body" aria-label="The job">
              <span className="bot-rail-label">
                {drafted
                  ? 'Your draft of the job, on this computer'
                  : 'The job, as the team wrote it'}
              </span>
              {drafted ? (
                <>
                  <div ref={jobText}>
                    <JobDiff page={page} draft={drafted} />
                  </div>
                  <div className="card bot-draft-bar" aria-label="Your draft">
                    <span>
                      Only you see this draft. The team&rsquo;s bot stays as it
                      was until you save.
                      {draftIsStale(card.draft, page) && (
                        <span className="text-warn">
                          {' '}
                          The team changed this bot since you started: the marks
                          show what saving would change now.
                        </span>
                      )}
                    </span>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy || asking}
                        onClick={() =>
                          void run(() =>
                            api().invoke('bot:draftSave', project, b.id),
                          )
                        }
                      >
                        Save for the team
                      </button>
                      {b.kind !== 'keeper' && (
                        <button
                          type="button"
                          className="btn"
                          disabled={asking}
                          onClick={() =>
                            go({ kind: 'bot-try', botId: b.id, draft: true })
                          }
                        >
                          Try the draft on an item
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || asking}
                        onClick={() =>
                          void run(() =>
                            api().invoke('bot:draftDrop', project, b.id),
                          )
                        }
                      >
                        Discard draft
                      </button>
                    </div>
                  </div>
                </>
              ) : draft === null ? (
                // As it is written, blank lines and all: a draft shows over the very same lines.
                <div className="bot-job-text" ref={jobText}>
                  {b.job}
                </div>
              ) : (
                <>
                  <label htmlFor="bot-job" className="muted small">
                    Plain words. Your colleagues&rsquo; computers follow it as
                    soon as their brain has it; nobody needs to tick again.
                  </label>
                  <textarea
                    id="bot-job"
                    ref={field}
                    className="field bot-job-field"
                    rows={16}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || draft.trim() === b.job.trim()}
                      onClick={() => void save()}
                    >
                      Save the job
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setDraft(null);
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              )}
              {draft === null && (
                <BotAsk
                  project={project}
                  view={view}
                  card={card}
                  scope={jobText}
                />
              )}
            </article>
          </div>
          <aside className="card bot-rail" aria-label="What it may do">
            <div className="bot-rail-row">
              <AgentPicker
                key={b.id}
                project={project}
                view={view}
                botId={b.id}
                from="cockpit"
              />
              <span className="muted small">
                Your choice, for this computer only. The rest of this page is
                the same for the whole team.
              </span>
            </div>
            <BotMay view={view} card={card} />
            {/* Shadow or live is the team's, on the bot's page: one place to change it, either way. */}
            <div className="bot-rail-row" aria-label="Shadow">
              <span className="bot-rail-label">
                {b.shadow ? 'In shadow' : 'Live'}
              </span>
              {b.shadow ? (
                <>
                  <span>{SHADOW_SAYS}</span>
                  <span className="muted small">
                    {shadowRunsWords(card.shadowRuns)}
                  </span>
                  {goingLive ? (
                    <span
                      className="bot-confirm"
                      role="group"
                      aria-label="Go live for the whole team"
                    >
                      <span>Go live for the whole team?</span>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            api().invoke('bot:shadow', project, b.id, false),
                          ).then(() => setGoingLive(false))
                        }
                      >
                        Go live
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setGoingLive(false)}
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <span>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setGoingLive(true)}
                      >
                        Go live
                      </button>
                    </span>
                  )}
                  <span className="muted small">
                    For the whole team: it then posts what it finds. Nobody
                    ticks again.
                  </span>
                </>
              ) : (
                <>
                  <span>It posts what it finds.</span>
                  <span>
                    <button
                      type="button"
                      className="link"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          api().invoke('bot:shadow', project, b.id, true),
                        )
                      }
                    >
                      Put it back in shadow
                    </button>
                  </span>
                </>
              )}
            </div>
            <div className="bot-rail-row">
              <span className="bot-rail-label">
                This week, on this computer
              </span>
              {card.keeper ? (
                <span>
                  {plural(card.keeper.checked, 'closed item')} checked
                  {card.keeper.proposed > 0 &&
                    ` · ${card.keeper.proposed} proposed`}
                  {card.keeper.asked > 0 && ` · ${card.keeper.asked} asked`}
                  {card.keeper.covered > 0 &&
                    ` · ${card.keeper.covered} already in the brain`}
                  {w.failed > 0 && ` · ${w.failed} failed`}
                </span>
              ) : (
                <span>
                  {weekDone(b, w.posted)}
                  {w.failed > 0 && ` · ${w.failed} failed`}
                  {w.highRisk > 0 && ` · ${w.highRisk} rated high risk`}
                </span>
              )}
              {w.tokens > 0 && (
                <span className="muted small">
                  {compact(w.tokens)} tokens
                  {w.eur !== null && `, ${eur(w.eur)}`}
                </span>
              )}
            </div>
            {card.keeper && card.keeper.accepted + card.keeper.declined > 0 && (
              <div className="bot-rail-row">
                <span className="bot-rail-label">The team&rsquo;s answers</span>
                <span>
                  {card.keeper.accepted} accepted · {card.keeper.declined}{' '}
                  declined
                </span>
              </div>
            )}
          </aside>
        </div>
        {b.kind === 'keeper' &&
          (view.proposals.length > 0 ||
            view.questions.length > 0 ||
            view.keeperUnreadable) && (
            <section aria-label="Waiting for you" className="bots-section">
              <h2 className="home-band-title">Waiting for you</h2>
              <KeeperWaiting project={project} view={view} />
            </section>
          )}
        <section aria-label="Latest" className="bots-section">
          <h2 className="home-band-title">Latest on this computer</h2>
          {runs.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <div className="card bot-latest">
              {runs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="bot-latest-row"
                  disabled={r.outcome === 'running'}
                  onClick={() => go({ kind: 'bot-run', runId: r.id })}
                >
                  <span className="muted small">{dateTime(r.startedAt)}</span>
                  <span className="bot-latest-title">
                    <ItemId id={r.itemId} repo={r.repo} /> {r.itemTitle}
                  </span>
                  <span className="bot-said">
                    {r.outcome !== 'posted' ? (
                      <span className="muted">
                        {outcomeWords({ ...r, triage: b.kind === 'triage' })}
                      </span>
                    ) : r.keeper ? (
                      <span>{KEEPER_SAID[r.keeper]}</span>
                    ) : (
                      r.custom && (
                        <span>
                          {r.fix
                            ? fixSaid(r.fix)
                            : r.wiki
                              ? wikiSaid(r.wiki.change)
                              : r.pr
                                ? prSaid({
                                    nothing: r.custom.nothing,
                                    findings: r.pr.findings.length,
                                  })
                                : customSaid(r.custom)}
                        </span>
                      )
                    )}
                    <RiskTags size={r.size} risk={r.risk} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
