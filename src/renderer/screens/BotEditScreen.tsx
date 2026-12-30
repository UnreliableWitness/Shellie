import { useEffect, useRef, useState } from 'react';
import {
  BOT_JOB_MAX,
  sameText,
  savedText,
  type BotText,
} from '../../shared/botAsk';
import { draftProblems } from '../../shared/botMenu';
import {
  blockChanges,
  blocksOf,
  NEW_BOT,
  newBotId,
  SHADOW_PER_DAY,
} from '../../shared/bots';
import type { BotCard, BotsView } from '../../shared/botView';
import { api } from '../api';
import { AskWorking } from '../components/ask';
import { AgentPicker } from '../components/bots/AgentPicker';
import { BotAsk, draftIsStale, JobDiff } from '../components/bots/BotAsk';
import { BotAvatar } from '../components/bots/BotAvatar';
import { Refused } from '../components/bots/BotBits';
import {
  BotForm,
  FacePicker,
  NameField,
  Problem,
  Question,
  useBotForm,
} from '../components/bots/BotForm';
import { BotSentence } from '../components/bots/BotSentence';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { inWords, limitWords } from '../components/bots/botWords';
import { trackerWords } from '../../shared/trackers';
import { useArrival } from '../components/bots/useArrival';
import { botError, useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { HelpTip, PageHeader } from '../components/ui';
import { useStore, type BotQuestion } from '../store';
import { NoBot } from './BotScreen';

/**
 * New bot, and the same page to change a bot made of blocks: five questions (four for a bot that exists, whose agent
 * is on its own page), and beside them its face, its name and the bot in one sentence. What is filled in is a draft
 * on this computer until it is added, or saved for the team.
 */
export function BotEditScreen({
  botId,
  at,
}: {
  botId: string;
  at?: BotQuestion;
}) {
  const { view, failed, retry, project } = useBotsState();
  const making = botId === NEW_BOT;
  const where = `${project}:${botId}`;
  /**
   * The job as this page last had it when it was not the team's, with the bot it is of: when the bot leaves the view
   * (a colleague removed it) the person still has their text.
   */
  const kept = useRef<{ at: string; job: string } | null>(null);
  const card = making
    ? (view?.making ?? undefined)
    : view?.bots.find((b) => b.bot.id === botId);
  const back = making ? (
    <BotBack to={{ kind: 'bots' }} label="Bots" />
  ) : (
    <BotBack to={{ kind: 'bot', botId }} label={card?.bot.name ?? 'Bot'} />
  );
  const title = making ? 'New bot' : 'Change a bot';
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title={title}
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  if (!card && !making)
    return (
      <NoBot
        view={view}
        botId={botId}
        back={<BotBack to={{ kind: 'bots' }} label="Bots" />}
        kept={kept.current?.at === where ? kept.current.job : null}
      />
    );
  if (!card)
    return (
      <div className="page bots">
        <PageHeader inline title="New bot" before={back} />
        <div className="page-body bots-body">
          <p>
            {view.brainOutdated
              ? 'The project’s brain needs a newer Shellie, so no bot can be made here.'
              : 'A bot is a page in the project’s brain, and the project has none.'}
          </p>
        </div>
      </div>
    );
  if (card.bot.kind !== 'custom') return <Fixed card={card} back={back} />;
  return (
    <Editing
      key={where}
      making={making}
      project={project}
      view={view}
      card={card}
      at={at}
      onKept={(job) => {
        kept.current = job === null ? null : { at: where, job };
      }}
    />
  );
}

/** Triage and the Brain keeper: what they are made of is Shellie's, only their job is the team's. */
function Fixed({ card, back }: { card: BotCard; back: React.ReactNode }) {
  const go = useStore((s) => s.go);
  return (
    <div className="page bots">
      <PageHeader inline title={card.bot.name} before={back} />
      <div className="page-body bots-body">
        <p>
          What {card.bot.name} is made of is fixed by Shellie: when it starts,
          what it reads and what it writes. Its job is the team&rsquo;s to
          change.
        </p>
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => go({ kind: 'bot', botId: card.bot.id, tab: 'job' })}
          >
            Change its job
          </button>
        </div>
      </div>
    </div>
  );
}

/** Whether an ask, not a hand on the form, changed the bot and that still stands: the page was filled in. */
const filledIn = (card: BotCard): boolean =>
  (card.draft?.asks ?? []).some(
    (a) => !a.hand && a.outcome === 'changed' && !a.undone,
  );

function Editing({
  making,
  project,
  view,
  card,
  at,
  onKept,
}: {
  /** New bot: the one being made, not one that exists. */
  making: boolean;
  project: string;
  view: BotsView;
  card: BotCard;
  at?: BotQuestion;
  /** The job as the page has it while it is not the team's; null when it is. */
  onKept: (job: string | null) => void;
}) {
  const go = useStore((s) => s.go);
  const words = trackerWords(view);
  const { run, busy, error } = useBotActions(project);
  const form = useBotForm(project, card);
  const jobText = useRef<HTMLDivElement>(null);
  /** A test of question 5's model that is going: Add waits for it, or the model would not move with the bot. */
  const testing = useRef<Promise<void> | null>(null);
  const [added, setAdded] = useArrival(
    view,
    (botId) => go({ kind: 'bot', botId }),
    () => go({ kind: 'bots' }),
  );
  const text = form.text;
  const blocks = text.blocks ?? blocksOf(card.bot);
  const asking = view.asking?.botId === card.bot.id;
  const others = view.bots.filter((b) => b.bot.id !== card.bot.id);
  // The id it would get from its name as typed: its marks are named after it.
  const asId = making
    ? newBotId(text.name.trim() || 'bot', [
        ...view.bots.map((b) => b.bot.id),
        ...view.broken.map((b) => b.id),
      ])
    : card.bot.id;
  const problems = draftProblems(
    text,
    asId,
    others.map((b) => b.bot.name),
  );
  const ready = problems.length === 0;
  const model = card.agent.model;
  // The bot as the team has it: what a draft changes is marked against it.
  const page: BotText = {
    name: card.bot.name,
    job: card.bot.job,
    blocks: blocksOf(card.bot),
  };
  const draft = card.draft?.text ?? null;
  // The page the draft began from; what is typed before there is a draft begins from the page as it is.
  const base = draft !== null ? (card.draft?.base ?? null) : page;
  const changed = draft !== null || !sameText(text, page);
  // Asked of what saving writes, not of the form: a part the draft left alone is the page's as it is now.
  const asksAgain =
    !making &&
    blockChanges(page.blocks!, savedText(base, text, page).blocks!).length > 0;
  useEffect(() => {
    if (!making) onKept(text.job !== page.job ? text.job : null);
  });
  const flushed = (then: () => Promise<unknown> | unknown) =>
    run(async () => {
      await form.flush();
      await then();
    });
  /** Throwing the draft away goes on when what was typed cannot be kept (too long, the bot gone): it is dropped too. */
  const dropped = (botId: string) =>
    run(async () => {
      await form.flush().catch(() => undefined);
      await api().invoke('bot:draftDrop', project, botId);
    });
  const add = async () => {
    let id: string | null = null;
    const ok = await run(async () => {
      await testing.current;
      await form.flush();
      id = await api().invoke('bot:addMade', project);
    });
    if (ok && id) setAdded(id);
  };
  const save = async () => {
    if (
      await flushed(() => api().invoke('bot:draftSave', project, card.bot.id))
    )
      go({ kind: 'bot', botId: card.bot.id });
  };
  // The draft is gone and the bot is not in the view yet: an empty form would say that nothing was added.
  if (added !== null)
    return (
      <div className="page bots">
        <PageHeader
          inline
          title="New bot"
          before={<BotBack to={{ kind: 'bots' }} label="Bots" />}
        />
        <div className="page-body bots-body">
          <p role="status">Adding your bot&hellip;</p>
        </div>
      </div>
    );
  const name = text.name.trim();
  const back = making ? (
    <BotBack to={{ kind: 'bots' }} label="Bots" />
  ) : (
    <BotBack to={{ kind: 'bot', botId: card.bot.id }} label={card.bot.name} />
  );
  const facesTaken = others.map((b) => b.creature);
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={making ? (name === '' ? 'New bot' : name) : card.bot.name}
        before={
          <>
            {back}
            <BotAvatar creature={blocks.creature} size={40} dim={making} />
          </>
        }
        after={
          making ? (
            <span className="tag tag-muted">Not added yet</span>
          ) : (
            changed && <span className="tag tag-muted">Your draft</span>
          )
        }
      />
      <div className="page-body bots-body">
        <p className="bot-does">
          {making
            ? 'Answer five questions. The bot practises first: it posts nothing until someone lets it go live.'
            : 'What you change here is a draft on this computer. The team’s bot stays as it was until you save.'}
        </p>
        {form.error && <Refused why={form.error} />}
        <div className="bot-edit">
          <div className="bot-edit-qs">
            <Question
              n={1}
              title="What should it do?"
              sub={
                making && !filledIn(card)
                  ? 'A few words are enough: the agent can fill in the rest of the page from them. Or write the whole job yourself, and no agent is needed.'
                  : 'What the agent is told to do, the same for the whole team. Change it here, or ask for a change below.'
              }
            >
              <JobBox
                text={text}
                onChange={form.change}
                disabled={asking}
                jobRef={jobText}
              />
              <Problem problems={problems} field={['job']} />
              {making && !filledIn(card) ? (
                <FillIn
                  project={project}
                  view={view}
                  card={card}
                  text={text}
                  flush={form.flush}
                />
              ) : (
                <BotAsk
                  project={project}
                  view={view}
                  card={card}
                  scope={jobText}
                  flush={form.flush}
                />
              )}
            </Question>
            <BotForm
              text={text}
              onChange={form.change}
              problems={problems}
              disabled={asking}
              at={at}
            />
            {making && (
              <Question n={5} title="Which agent runs it on this computer?">
                <AgentPicker
                  project={project}
                  view={view}
                  botId={NEW_BOT}
                  from="new-bot"
                  onTest={(going) => {
                    testing.current = going;
                  }}
                />
                <span className="muted small">
                  Your choice, for this computer only: colleagues choose their
                  own. All bots of {view.project} together have{' '}
                  {view.usage.limit.kind === 'none'
                    ? 'no limit for a day here'
                    : `a limit of ${limitWords(view.usage.limit)} a day here`}
                  .{' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'cost', tab: 'limits' })}
                  >
                    Change the limit
                  </button>
                </span>
              </Question>
            )}
            {!making && draft && (
              <section className="card bot-q" aria-label="What saving changes">
                <h2 className="bot-q-title">What saving changes</h2>
                {draftIsStale(card.draft, page) && (
                  <p className="text-warn small">
                    The team changed this bot since you started: the marks show
                    what saving would change now.
                  </p>
                )}
                <JobDiff page={page} draft={text} base={base} />
              </section>
            )}
          </div>
          <aside className="card bot-edit-side" aria-label="The bot">
            <BotAvatar creature={blocks.creature} size={64} dim={making} />
            <NameField
              text={text}
              onChange={form.change}
              problems={problems}
              disabled={asking}
            />
            <FacePicker
              text={text}
              onChange={form.change}
              facesTaken={facesTaken}
              disabled={asking}
            />
            <BotSentence
              title={
                making ? 'Your bot in one sentence' : 'The bot in one sentence'
              }
              text={text}
              model={model}
              words={words}
            />
            {ready ? (
              <p className="muted small">
                {making ? (
                  <>
                    Only you see this bot. Once added the whole team has it, and
                    it starts by practising: it does the real work and shows the
                    result only here, at most {SHADOW_PER_DAY} times a day on a
                    computer. Every colleague allows it before it runs for them.
                    {model === null && ' It then asks you to choose an agent.'}
                  </>
                ) : changed ? (
                  'Only you see these changes until you save them for the team.'
                ) : (
                  'Nothing changed yet.'
                )}
              </p>
            ) : (
              <div role="status" aria-label="Still to do" className="small">
                <span>
                  {making ? 'Before you can add it:' : 'Before you can save:'}
                </span>
                <ul className="bot-form-todo">
                  {problems.map((p) => (
                    <li key={p.why}>{inWords(p.why, words)}</li>
                  ))}
                </ul>
              </div>
            )}
            {asksAgain && (
              <p className="bot-block-more small">
                Saving asks every colleague, you too, for their OK again.{' '}
                <HelpTip label="Why colleagues are asked again">
                  <p>
                    A colleague allowed the bot to start, read and write as it
                    does now. When that changes, it does not run on their
                    computer until they read the new version and allow it.
                  </p>
                </HelpTip>
              </p>
            )}
            {/* Said where it was asked for: the side's buttons. */}
            <Refused why={error} />
            <div className="bot-edit-actions">
              {making ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || asking || !ready}
                    onClick={() => void add()}
                  >
                    Add it, practising
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || asking || !ready || model === null}
                    title={
                      model === null
                        ? 'A try needs an agent: choose one under question 5'
                        : undefined
                    }
                    onClick={() =>
                      void flushed(() =>
                        go({ kind: 'bot-try', botId: NEW_BOT, draft: true }),
                      )
                    }
                  >
                    Try it on a real item
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={
                      busy ||
                      asking ||
                      (draft === null && !changed && !card.draft?.asks.length)
                    }
                    onClick={() => void dropped(NEW_BOT)}
                  >
                    Start over
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || asking || !ready || !changed}
                    onClick={() => void save()}
                  >
                    Save for the team
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={
                      busy || asking || !ready || !changed || model === null
                    }
                    title={
                      model === null
                        ? 'A try needs an agent: choose one on the bot’s page'
                        : undefined
                    }
                    onClick={() =>
                      void flushed(() =>
                        go({
                          kind: 'bot-try',
                          botId: card.bot.id,
                          draft: true,
                        }),
                      )
                    }
                  >
                    Try the draft
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || asking || !changed}
                    onClick={() => void dropped(card.bot.id)}
                  >
                    Discard
                  </button>
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** Question 1's box: the job, or on a new bot the brief the agent fills in the rest from. */
function JobBox({
  text,
  onChange,
  disabled,
  jobRef,
}: {
  text: BotText;
  onChange: (next: BotText) => void;
  disabled: boolean;
  jobRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div ref={jobRef}>
      <textarea
        className="field bot-job-field bot-form-job"
        aria-label="1. What should it do?"
        rows={8}
        placeholder="Point out work items that have no acceptance criteria."
        value={text.job}
        maxLength={BOT_JOB_MAX}
        disabled={disabled}
        onChange={(e) => onChange({ ...text, job: e.target.value })}
      />
    </div>
  );
}

/**
 * Fill in the rest for me: what is typed in question 1 goes to the agent as a brief, and the agent fills in the whole
 * page. Undo, in the asks that follow, brings back what was typed.
 */
function FillIn({
  project,
  view,
  card,
  text,
  flush,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  text: BotText;
  flush: () => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const going = view.asking?.botId === NEW_BOT ? view.asking : null;
  const ready = card.agent.model !== null;
  const last = (card.draft?.asks ?? []).filter((a) => !a.hand).at(-1);
  const ended =
    !going && last && !last.undone && last.outcome !== 'changed' ? last : null;
  const send = async () => {
    setSending(true);
    setError(null);
    try {
      // The brief is what is typed now, not what was kept a moment ago.
      await flush();
      await api().invoke('bot:ask', project, NEW_BOT, text.job, null, true);
    } catch (e) {
      setError(botError(e));
    } finally {
      setSending(false);
    }
  };
  if (going)
    return going.waits ? (
      <div className="ask-working">
        <p className="muted small" role="status">
          Waits for the run that is going
        </p>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void api().invoke('bot:askStop', project)}
        >
          Stop
        </button>
      </div>
    ) : (
      <AskWorking
        word="Working"
        startedAt={going.startedAt}
        onStop={() => void api().invoke('bot:askStop', project)}
      />
    );
  return (
    <div className="bot-fill">
      <button
        type="button"
        className="btn"
        disabled={!ready || sending || text.job.trim() === ''}
        onClick={() => void send()}
      >
        Fill in the rest for me
      </button>
      {ready && (
        <span className="muted small">
          The agent writes the whole job from it and answers questions 2 to 4.
          Undo brings back what you typed.
        </span>
      )}
      {!ready && (
        <p className="muted small">Choose an agent under question 5 first.</p>
      )}
      {ended && (
        <p className={ended.outcome === 'answer' ? 'small' : 'small text-red'}>
          {ended.outcome === 'stopped'
            ? 'Stopped. Nothing was changed.'
            : ended.outcome === 'failed'
              ? `Could not finish. ${ended.note}`
              : ended.note}
        </p>
      )}
      {error && (
        <p role="alert" className="small text-red">
          {error}
        </p>
      )}
    </div>
  );
}
