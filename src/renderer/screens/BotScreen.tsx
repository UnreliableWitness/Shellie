import { LooksAtLog } from '../components/bots/cockpit/LooksAtLog';
import { useEffect, useRef, useState } from 'react';
import { botSeen } from '../../shared/bots';
import { botState, STATE_WORDS } from '../../shared/botState';
import type { BotCard, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotStateLine, Refused } from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { doesWords, pauseLines, runsHere } from '../components/bots/botWords';
import { trackerWords } from '../../shared/trackers';
import { asksToBuild } from '../components/bots/buildHere';
import { AllowCard } from '../components/bots/cockpit/AllowCard';
import { AnswersComments } from '../components/bots/cockpit/AnswersComments';
import { OpensItself } from '../components/bots/cockpit/OpensItself';
import { PastTests } from '../components/bots/cockpit/PastTests';
import { Figures } from '../components/bots/cockpit/Figures';
import { HowItWorks } from '../components/bots/cockpit/HowItWorks';
import { JobTab, type JobEdit } from '../components/bots/cockpit/JobTab';
import { MayTab } from '../components/bots/cockpit/MayTab';
import { RunList } from '../components/bots/cockpit/RunList';
import { StateCard } from '../components/bots/cockpit/StateCard';
import { AuditOverview } from '../components/bots/audit/AuditOverview';
import { useAnswers } from '../components/bots/audit/useAnswers';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { WaitingList, waitingItems } from '../components/bots/WaitingList';
import { HelpTip, PageHeader, Pivots } from '../components/ui';
import { useCopied } from '../hooks/useCopied';
import { useStore } from '../store';

type BotTab = 'overview' | 'job' | 'may';
const TABS: { key: BotTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'job', label: 'The job' },
  { key: 'may', label: 'What it may do' },
];

/** One bot, on a page of its own: how it works, how it stands here, what it costs and what it did. */
export function BotScreen({ botId, tab }: { botId: string; tab?: BotTab }) {
  const { view, failed, retry, project } = useBotsState();
  /**
   * The job as it is being edited by hand, with the bot and project it is of. Kept here, not in the bot's parts: when
   * the bot leaves the view (a colleague removed it, its page cannot be read) the person still has their text.
   */
  const at = `${project}:${botId}`;
  const [edit, setEdit] = useState<{ at: string; edit: JobEdit } | null>(null);
  const typed = edit?.at === at ? edit.edit : null;
  const setTyped = (next: JobEdit | null) =>
    setEdit(next && { at, edit: next });
  const card = view?.bots.find((b) => b.bot.id === botId);
  /** The job of the draft on this computer, as the bot was last shown. */
  const drafted = useRef<{ at: string; job: string | null } | null>(null);
  useEffect(() => {
    if (card) drafted.current = { at, job: card.draft?.text?.job ?? null };
  }, [card, at]);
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
  if (!card)
    return (
      <NoBot
        view={view}
        botId={botId}
        back={back}
        kept={
          typed?.text ??
          (drafted.current?.at === at ? drafted.current.job : null)
        }
      />
    );
  return (
    <Cockpit
      key={`${project}:${botId}`}
      project={project}
      view={view}
      card={card}
      back={back}
      first={tab ?? 'overview'}
      typed={typed}
      onType={setTyped}
    />
  );
}

/** The bot is not there, or its page cannot be run by this Shellie: which, and why. */
export function NoBot({
  view,
  botId,
  back,
  kept,
}: {
  view: BotsView;
  botId: string;
  back: React.ReactNode;
  /** What the person wrote of the job here and has not saved. */
  kept: string | null;
}) {
  const broken = view.broken.find((b) => b.id === botId);
  return (
    <div className="page bots">
      <PageHeader inline title={broken ? botId : 'Bot'} before={back} />
      <div className="page-body bots-body">
        {broken ? (
          <section aria-label="How it stands" className="card bot-state">
            <BotStateLine
              line={{
                tone: 'warn',
                text: `${STATE_WORDS.cannot.name}. ${STATE_WORDS.cannot.says}`,
                sub:
                  broken.reason === 'newer-shellie'
                    ? 'It was made with a newer Shellie. Update this one to run it.'
                    : `Its page in the brain, bots/${botId}.md, cannot be read. It runs on no computer until the page is repaired there.`,
              }}
            />
          </section>
        ) : (
          <p>
            {view.brain
              ? 'This bot is not in the project’s brain any more.'
              : view.brainOutdated
                ? 'The project’s brain needs a newer Shellie, so its bots cannot be shown here.'
                : 'The project has no brain any more, so it has no bots.'}
          </p>
        )}
        {kept !== null && <Kept text={kept} />}
      </div>
    </div>
  );
}

/** The job as the person wrote it, for a bot that is gone: nothing keeps it once this page is left. */
function Kept({ text }: { text: string }) {
  const { copied, copy } = useCopied();
  return (
    <section aria-label="What you wrote" className="card bot-job-card">
      <h2 className="home-band-title">What you wrote</h2>
      <p className="muted small">
        It is not saved anywhere. Copy it before you leave this page.
      </p>
      <textarea
        className="field bot-job-field"
        aria-label="Your text"
        rows={12}
        readOnly
        value={text}
      />
      <div className="actions">
        <button
          type="button"
          className="btn"
          aria-live="polite"
          onClick={() => void copy(text)}
        >
          {copied !== null ? 'Copied' : 'Copy'}
        </button>
      </div>
    </section>
  );
}

function Cockpit({
  project,
  view,
  card,
  back,
  first,
  typed,
  onType,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  back: React.ReactNode;
  first: BotTab;
  typed: JobEdit | null;
  onType: (edit: JobEdit | null) => void;
}) {
  const go = useStore((s) => s.go);
  // What was done in the head; every other part says its own refusals.
  const head = useBotActions(project);
  const pause = useBotActions(project);
  const [tab, setTab] = useState<BotTab>(first);
  /** Change was clicked while the job was being edited by hand: the job tab says to finish that first. */
  const [held, setHeld] = useState(false);
  const agent = useRef<HTMLLIElement>(null);
  /** "Choose an agent" was asked for: the focus goes there once the overview shows it. */
  const [toAgent, setToAgent] = useState(false);
  useEffect(() => {
    if (!toAgent || tab !== 'overview') return;
    agent.current?.scrollIntoView?.({ block: 'center' });
    agent.current?.focus({ preventScroll: true });
    setToAgent(false);
  }, [toAgent, tab]);

  const bot = card.bot;
  const state = botState(view, card);
  const asksOk = state === 'needs-ok';
  const isAuditor = bot.kind === 'auditor';
  const answers = useAnswers(project, bot.id);
  /** The person looked at what is new and said not now: the page asks again the next time it is opened. */
  const [later, setLater] = useState(false);
  const canAllow = asksToBuild(view, card);
  const asksBuild = canAllow && !later;
  const asking = view.asking?.botId === bot.id ? view.asking : null;
  const drafted = (card.draft?.text ?? null) !== null;
  // The job tab shows the edit only while there is no draft.
  const editOpen = typed !== null && !drafted;
  // What is under way on this computer is said where a person lands, not only where it is.
  const tabs = TABS.map((t) =>
    t.key === 'job' && (asking || drafted)
      ? { ...t, label: `${t.label} · your ${asking ? 'ask' : 'draft'}` }
      : t,
  );
  const setOff = (off: boolean) =>
    void head.run(() => api().invoke('bot:botOff', project, bot.id, off));
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={bot.name}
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
        commands={
          <>
            {state === 'off-here' ? (
              <button
                type="button"
                className="btn"
                disabled={head.busy}
                onClick={() => setOff(false)}
              >
                Turn on here
              </button>
            ) : (
              ['all-off', 'no-agent', 'practising', 'live'].includes(state) && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={head.busy}
                    onClick={() => setOff(true)}
                  >
                    Turn off here
                  </button>
                  <HelpTip label="Turn off here">
                    <p>
                      It does nothing on this computer until you turn it on
                      again. A run that is going stops too.{' '}
                      {isAuditor
                        ? 'What it found stays, and no other computer runs it.'
                        : 'Your colleagues’ computers carry on.'}
                    </p>
                  </HelpTip>
                </>
              )
            )}
            {bot.kind !== 'keeper' && !isAuditor && (
              <button
                type="button"
                // The OK is the one main thing while the bot waits for it.
                className={asksOk ? 'btn' : 'btn btn-primary'}
                onClick={() => go({ kind: 'bot-try', botId: bot.id })}
              >
                {drafted ? 'Try the team’s bot' : 'Try it now'}
              </button>
            )}
          </>
        }
      />
      {head.error && (
        <div className="bot-head-error">
          <Refused why={head.error} />
        </div>
      )}
      <div className="page-body bots-body">
        <p className="bot-does">{doesWords(bot, trackerWords(view))}</p>
        {pauseLines(view, card).map((l) => (
          <section key={l.text} aria-label="Paused" className="card bots-here">
            <div className="bots-here-lines">
              <BotStateLine
                line={l}
                onAction={pause.act}
                busy={pause.busy}
                button
              />
              <Refused why={pause.error} />
            </div>
          </section>
        ))}
        {asksOk ? (
          <AllowCard
            key={botSeen(bot)}
            project={project}
            view={view}
            card={card}
          />
        ) : (
          <>
            {asksBuild && (
              <AllowCard
                key={botSeen(bot)}
                project={project}
                view={view}
                card={card}
                onLater={() => setLater(true)}
              />
            )}
            <StateCard
              project={project}
              view={view}
              card={card}
              onAllow={canAllow && later ? () => setLater(false) : null}
              onChooseAgent={() => {
                setTab('overview');
                setToAgent(true);
              }}
            />
          </>
        )}
        <Pivots
          label="Parts of this bot"
          items={tabs}
          selected={tab}
          onSelect={setTab}
        />
        <div
          role="tabpanel"
          aria-label={TABS.find((t) => t.key === tab)?.label}
          className="bot-panel"
        >
          {tab === 'overview' ? (
            <>
              <UnderWay
                asking={asking}
                drafted={drafted}
                onOpen={() => setTab('job')}
              />
              <NeedsYou project={project} view={view} card={card} />
              {isAuditor &&
                (state !== 'elsewhere' || answers.answers.length > 0) && (
                  <AuditOverview
                    project={project}
                    view={view}
                    card={card}
                    answers={answers}
                  />
                )}
              <HowItWorks
                project={project}
                view={view}
                card={card}
                asksOk={asksOk || asksBuild}
                agentRef={agent}
                onEditOpen={
                  editOpen
                    ? () => {
                        setHeld(true);
                        setTab('job');
                      }
                    : null
                }
              />
              {bot.kind === 'implementer' && (
                <>
                  <OpensItself project={project} view={view} botId={bot.id} />
                  <AnswersComments
                    project={project}
                    view={view}
                    botId={bot.id}
                  />
                  <LooksAtLog project={project} view={view} botId={bot.id} />
                  <PastTests project={project} view={view} botId={bot.id} />
                </>
              )}
              {/* What an auditor did here before another computer took it over is not what it does now. */}
              {state !== 'elsewhere' && (
                <>
                  <Figures view={view} card={card} />
                  <RunList project={project} view={view} card={card} />
                </>
              )}
            </>
          ) : tab === 'job' ? (
            <JobTab
              project={project}
              view={view}
              card={card}
              typed={typed}
              onType={(edit) => {
                if (edit === null) setHeld(false);
                onType(edit);
              }}
              held={held}
            />
          ) : (
            <MayTab project={project} view={view} card={card} />
          )}
        </div>
      </div>
    </div>
  );
}

/** The ask that is going and the draft on this computer, with the way to them. */
function UnderWay({
  asking,
  drafted,
  onOpen,
}: {
  asking: BotsView['asking'];
  drafted: boolean;
  onOpen: () => void;
}) {
  if (!asking && !drafted) return null;
  const what = asking ? 'Your ask' : 'Your draft';
  return (
    <section aria-label={what} className="card bots-here">
      <div className="bot-line is-warn">
        <span className="bot-dot" aria-hidden="true" />
        <div className="bot-line-words">
          {asking && (
            <span>
              {asking.waits
                ? 'Your ask waits for the run that is going'
                : 'Shellie is working on your ask'}
              : &ldquo;{asking.ask}&rdquo;
            </span>
          )}
          {drafted && (
            <span>
              You have a draft of this bot that is not saved. Only you see it,
              and the team&rsquo;s bot runs without it.
            </span>
          )}
        </div>
        <button type="button" className="btn" onClick={onOpen}>
          {asking ? 'Go to your ask' : 'Go to your draft'}
        </button>
      </div>
    </section>
  );
}

/** What this bot made that waits for a person: its fixes, the Brain keeper's proposals and questions, or the Implementer's questions and builds. */
function NeedsYou({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const keeper = card.bot.kind === 'keeper';
  const items = waitingItems(
    project,
    {
      ...view,
      fixes: view.fixes.filter((f) => f.botId === card.bot.id),
      proposals: keeper ? view.proposals : [],
      questions: keeper ? view.questions : [],
      asks: view.asks.filter((r) => r.botId === card.bot.id),
      builds: view.builds.filter((b) => b.bot === card.bot.id),
      // Its card is on this page.
      records: {},
      audit: undefined,
      keeperUnreadable: keeper && view.keeperUnreadable,
    },
    [],
  );
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs you" className="bots-section">
      <h2 className="home-band-title">Needs you</h2>
      <WaitingList items={items} onAction={() => undefined} busy={false} />
    </section>
  );
}
