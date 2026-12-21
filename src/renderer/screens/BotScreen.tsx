import { useEffect, useRef, useState } from 'react';
import { botSeen } from '../../shared/bots';
import { botState, STATE_WORDS } from '../../shared/botState';
import type { BotCard, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotStateLine, Refused } from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import {
  doesWords,
  pauseLines,
  runsHere,
  trackerWords,
} from '../components/bots/botWords';
import { AllowCard } from '../components/bots/cockpit/AllowCard';
import { Figures } from '../components/bots/cockpit/Figures';
import { HowItWorks } from '../components/bots/cockpit/HowItWorks';
import { JobTab, type JobEdit } from '../components/bots/cockpit/JobTab';
import { MayTab } from '../components/bots/cockpit/MayTab';
import { RunList } from '../components/bots/cockpit/RunList';
import { StateCard } from '../components/bots/cockpit/StateCard';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { WaitingList, waitingItems } from '../components/bots/WaitingList';
import { HelpTip, PageHeader, Pivots } from '../components/ui';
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
  if (!card) return <NoBot view={view} botId={botId} back={back} />;
  return (
    <Cockpit
      key={`${project}:${botId}`}
      project={project}
      view={view}
      card={card}
      back={back}
      first={tab ?? 'overview'}
    />
  );
}

/** The bot is not there, or its page cannot be run by this Shellie: which, and why. */
function NoBot({
  view,
  botId,
  back,
}: {
  view: BotsView;
  botId: string;
  back: React.ReactNode;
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
      </div>
    </div>
  );
}

function Cockpit({
  project,
  view,
  card,
  back,
  first,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  back: React.ReactNode;
  first: BotTab;
}) {
  const go = useStore((s) => s.go);
  // What was done in the head; every other part says its own refusals.
  const head = useBotActions(project);
  const pause = useBotActions(project);
  const [tab, setTab] = useState<BotTab>(first);
  const [typed, setTyped] = useState<JobEdit | null>(null);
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
  const asking = view.asking?.botId === bot.id ? view.asking : null;
  const drafted = (card.draft?.text ?? null) !== null;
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
                      again. A run that is going stops too. Your
                      colleagues&rsquo; computers carry on.
                    </p>
                  </HelpTip>
                </>
              )
            )}
            {bot.kind !== 'keeper' && (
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
        {pauseLines(view).map((l) => (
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
          <StateCard
            project={project}
            view={view}
            card={card}
            onChooseAgent={() => {
              setTab('overview');
              setToAgent(true);
            }}
          />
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
              <HowItWorks
                project={project}
                view={view}
                card={card}
                asksOk={asksOk}
                agentRef={agent}
                onAsk={() => setTab('job')}
              />
              <Figures project={project} view={view} card={card} />
              <RunList project={project} view={view} card={card} />
            </>
          ) : tab === 'job' ? (
            <JobTab
              project={project}
              view={view}
              card={card}
              typed={typed}
              onType={setTyped}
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

/** What this bot made that waits for a person: its fixes, or the Brain keeper's proposals and questions. */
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
